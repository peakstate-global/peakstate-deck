"""Spend ledger for illustrated mode (SPEC S3). Standard library only.

One ledger per deck, art/tasks.jsonl, shared with gen-image's --task-log. A paid call is
wrapped like this, so parallel workers can never pass the cap together:

    rid = reserve(ledger, cap, images=1, worst_usd=0.15)   # raises CapExceeded
    ... call gen-image with --task-log <ledger> ...
    reconcile(ledger, rid, cost)                            # cost: billed USD, or None if unknown

Rows this module writes:
    {"event": "reserve",   "reserve_id": ..., "images": n, "worst_usd": x}
    {"event": "reconcile", "reserve_id": ..., "cost": x | null}
gen-image's own rows (submit, done) carry a task_id. A task that starts while a reservation
has an unused image slot is covered by it and not counted again. Any other task (bin/deck
layers logs straight to the same file) counts at its billed cost, else UNRESERVED_WORST_USD.
"""
from __future__ import annotations

import fcntl
import json
import math
import time
import uuid
from pathlib import Path


UNRESERVED_WORST_USD = 0.15   # a task with no reservation and no billed cost yet; matches bin/deck


class LedgerError(Exception):
    """The ledger cannot be trusted. The message names the line."""


class CapExceeded(Exception):
    pass


def _money(value, where: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise LedgerError(f"{where}: cost must be a finite number of 0 or more")
    return float(value)


def read_spend(ledger: Path) -> float:
    """US dollars spent or reserved. Fails closed: any bad line stops the read."""
    reserved: dict[str, float] = {}
    billed: dict[str, float] = {}
    slots: dict[str, int] = {}                 # open reservation -> image slots not yet used
    tasks: dict[str, float | None] = {}        # uncovered task -> last billed cost
    covered: set[str] = set()
    ledger = Path(ledger)
    if not ledger.is_file():
        return 0.0
    for n, line in enumerate(ledger.read_text().splitlines(), 1):
        if not line.strip():
            continue
        where = f"{ledger.name} line {n}"
        try:
            row = json.loads(line)
        except ValueError:
            raise LedgerError(f"{where}: not valid JSON") from None
        if not isinstance(row, dict):
            raise LedgerError(f"{where}: not a JSON object")
        event = row.get("event")
        if event == "reserve":
            rid = row.get("reserve_id")
            if not isinstance(rid, str) or not rid:
                raise LedgerError(f"{where}: reserve row has no reserve_id")
            reserved[rid] = _money(row.get("worst_usd"), where)
            images = row.get("images")
            slots[rid] = images if isinstance(images, int) and images > 0 else 1
        elif event == "reconcile":
            rid = row.get("reserve_id")
            if not isinstance(rid, str) or rid not in reserved:
                raise LedgerError(f"{where}: reconcile row names no earlier reservation")
            slots.pop(rid, None)
            if row.get("cost") is not None:       # null means the host billed nothing we can read
                billed[rid] = _money(row["cost"], where)
        else:                                     # a gen-image row
            cost = row.get("cost")
            if cost is not None:
                cost = _money(cost, where)
            tid = row.get("task_id")
            if not tid or tid in covered:
                continue
            if tid not in tasks:
                open_rid = next((r for r, k in slots.items() if k > 0), None)
                if open_rid:
                    slots[open_rid] -= 1
                    covered.add(tid)
                    continue
            tasks[tid] = cost if cost is not None else tasks.get(tid)
    # ponytail: slot matching is by order; a layers run overlapping an open reservation can be
    # taken as covered. It never over-spends by more than that reservation's own worst case.
    return (sum(billed.get(rid, worst) for rid, worst in reserved.items())
            + sum(c if c is not None else UNRESERVED_WORST_USD for c in tasks.values()))


def reserve(ledger: Path, cap: float, images: int, worst_usd: float) -> str:
    """Under an exclusive lock, add a reserve row if worst_usd fits under cap. Returns its id."""
    ledger = Path(ledger)
    worst_usd = _money(worst_usd, "worst_usd")
    if not math.isfinite(cap) or cap < 0:
        raise LedgerError("the cap must be a finite number of 0 or more")
    ledger.parent.mkdir(parents=True, exist_ok=True)
    with open(ledger.with_name(ledger.name + ".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        spent = read_spend(ledger)
        if spent + worst_usd > cap + 1e-9:
            raise CapExceeded(f"US${spent:.2f} spent or reserved, this call needs up to "
                              f"US${worst_usd:.2f}, the deck cap is US${cap:.2f}")
        rid = uuid.uuid4().hex[:12]
        with open(ledger, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"event": "reserve", "reserve_id": rid, "images": images,
                                 "worst_usd": worst_usd,
                                 "time": time.strftime("%Y-%m-%dT%H:%M:%S%z")}) + "\n")
        return rid


def reconcile(ledger: Path, reserve_id: str, cost: float | None) -> None:
    """Record what the call billed. None keeps the reservation at its worst case."""
    if cost is not None:
        cost = _money(cost, "reconcile")
    ledger = Path(ledger)
    with open(ledger.with_name(ledger.name + ".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        rows = [json.loads(ln) for ln in ledger.read_text().splitlines() if ln.strip()] if ledger.is_file() else []
        mine = [r.get("event") for r in rows
                if isinstance(r, dict) and r.get("reserve_id") == reserve_id]
        if "reserve" not in mine or "reconcile" in mine:
            raise LedgerError(f"reserve_id {reserve_id!r} is unknown or already reconciled")
        with open(ledger, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"event": "reconcile", "reserve_id": reserve_id, "cost": cost,
                                 "time": time.strftime("%Y-%m-%dT%H:%M:%S%z")}) + "\n")


def load_manifest(deck: Path) -> dict | None:
    """The deck's deck.json, or None when it has none (a drawn-mode deck)."""
    f = Path(deck) / "deck.json"
    return json.loads(f.read_text()) if f.is_file() else None


def require_illustrated(deck: Path) -> dict:
    """The manifest of an illustrated deck, else exit with the flag to use."""
    m = load_manifest(deck)
    if not m or m.get("mode") != "illustrated":
        raise SystemExit(f"{deck} is not an illustrated deck. Make one with: "
                         "bin/deck init <folder> --illustrated")
    return m
