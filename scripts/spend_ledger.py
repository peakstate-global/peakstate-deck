"""Spend ledger for illustrated mode (SPEC S3). Standard library only.

One ledger per deck, art/tasks.jsonl, shared with gen-image's --task-log. A paid call is
wrapped like this, so parallel workers can never pass the cap together:

    rid = reserve(ledger, cap, images=1, worst_usd=0.15)   # raises CapExceeded
    ... call gen-image with --task-log <ledger> ...
    reconcile(ledger, rid, cost, task_ids=[...])            # cost: billed USD or None; task ids it owns

Rows this module writes:
    {"event": "reserve",   "reserve_id": ..., "images": n, "worst_usd": x}
    {"event": "reconcile", "reserve_id": ..., "cost": x | null, "task_ids": [...]}
gen-image's own rows (submit, done) carry a task_id. A task a reconciled reservation owns is not
counted again. Any other task (bin/deck layers logs straight to the same file) counts at its
billed cost, else UNRESERVED_WORST_USD times its submit row's images, else times LAYER_IMAGES.
"""
from __future__ import annotations

import fcntl
import json
import math
import time
import uuid
from pathlib import Path


# Mirror bin/deck (WORST_CASE_USD, len(ROLES)); tests/test_spend_ledger.py checks they match.
UNRESERVED_WORST_USD = 0.15   # per image, for a task with no billed cost yet
LAYER_IMAGES = 4              # a layers split asks for four images


class LedgerError(Exception):
    """The ledger cannot be trusted. The message names the line."""


class CapExceeded(Exception):
    pass


def _money(value, where: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise LedgerError(f"{where}: cost must be a finite number of 0 or more")
    return float(value)


def _rows(ledger: Path):
    """Yield (where, row) for each non-blank line. Fails closed on bad JSON or a non-object."""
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
        yield where, row


def read_spend(ledger: Path) -> float:
    """US dollars spent or reserved. Fails closed: any bad line stops the read.
    Counts (a) each open reservation at worst_usd, (b) each reconciled one at its billed cost,
    (c) each task no reconciled reservation owns at its billed cost, else its worst case."""
    reserved: dict[str, float] = {}
    billed: dict[str, float] = {}
    reconciled: set[str] = set()
    owned: set[str] = set()
    tasks: dict[str, float | None] = {}        # task_id -> last billed cost
    images: dict[str, int] = {}                # task_id -> image count on its submit row
    ledger = Path(ledger)
    if not ledger.is_file():
        return 0.0
    for where, row in _rows(ledger):
        event = row.get("event")
        if event == "reserve":
            rid = row.get("reserve_id")
            if not isinstance(rid, str) or not rid:
                raise LedgerError(f"{where}: reserve row has no reserve_id")
            reserved[rid] = _money(row.get("worst_usd"), where)
        elif event == "reconcile":
            rid = row.get("reserve_id")
            if not isinstance(rid, str) or rid not in reserved:
                raise LedgerError(f"{where}: reconcile row names no earlier reservation")
            ids = row.get("task_ids", [])
            if not isinstance(ids, list) or not all(isinstance(t, str) and t for t in ids):
                raise LedgerError(f"{where}: task_ids must be a list of task id strings")
            reconciled.add(rid)
            owned.update(ids)
            if row.get("cost") is not None:       # null means the host billed nothing we can read
                billed[rid] = _money(row["cost"], where)
        else:                                     # a gen-image row
            cost = row.get("cost")
            if cost is not None:
                cost = _money(cost, where)
            tid = row.get("task_id")
            if not tid:
                continue
            tasks[tid] = cost if cost is not None else tasks.get(tid)
            n = row.get("images")
            if event == "submit" and isinstance(n, int) and not isinstance(n, bool) and n > 0:
                images[tid] = n
    # Deliberate over-count: an in-flight reserved call is counted twice for a moment (its
    # reservation plus its not-yet-owned task rows). Safe for a hard cap.
    total = sum(billed.get(rid, worst) if rid in reconciled else worst for rid, worst in reserved.items())
    for tid, c in tasks.items():
        if tid not in owned:
            total += c if c is not None else UNRESERVED_WORST_USD * images.get(tid, LAYER_IMAGES)
    return total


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


def reconcile(ledger: Path, reserve_id: str, cost: float | None, task_ids: list[str] | None = None) -> None:
    """Record what the call billed and which gen-image task ids the reservation owns, so those
    task rows are not counted again. None keeps the reservation at its worst case."""
    if cost is not None:
        cost = _money(cost, "reconcile")
    task_ids = list(task_ids or [])
    if not all(isinstance(t, str) and t for t in task_ids):
        raise LedgerError("task_ids must be a list of task id strings")
    ledger = Path(ledger)
    with open(ledger.with_name(ledger.name + ".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        read_spend(ledger)                        # fail closed on a bad ledger before writing
        mine = [r.get("event") for _, r in _rows(ledger) if r.get("reserve_id") == reserve_id] if ledger.is_file() else []
        if "reserve" not in mine or "reconcile" in mine:
            raise LedgerError(f"reserve_id {reserve_id!r} is unknown or already reconciled")
        with open(ledger, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"event": "reconcile", "reserve_id": reserve_id, "cost": cost,
                                 "task_ids": task_ids,
                                 "time": time.strftime("%Y-%m-%dT%H:%M:%S%z")}) + "\n")


def load_manifest(deck: Path) -> dict | None:
    """The deck's deck.json, or None when it has none (a drawn-mode deck)."""
    f = Path(deck) / "deck.json"
    if not f.is_file():
        return None
    try:
        m = json.loads(f.read_text())
    except ValueError:
        raise SystemExit(f"{f} is not valid JSON") from None
    if not isinstance(m, dict):
        raise SystemExit(f"{f} must hold a JSON object")
    return m


def require_illustrated(deck: Path) -> dict:
    """The manifest of an illustrated deck, else exit with the flag to use."""
    m = load_manifest(deck)
    if not m or m.get("mode") != "illustrated":
        raise SystemExit(f"{deck} is not an illustrated deck. Make one with: "
                         "bin/deck init <folder> --illustrated")
    return m
