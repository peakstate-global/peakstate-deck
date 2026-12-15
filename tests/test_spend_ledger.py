#!/usr/bin/env python3
"""Self-check for scripts/spend_ledger.py: python3 tests/test_spend_ledger.py."""
import json
import sys
import tempfile
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
import spend_ledger as sl  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)
        print("FAIL:", msg)


tmp = Path(tempfile.mkdtemp())

# four threads, a cap that fits two: exactly two reservations
ledger = tmp / "art" / "tasks.jsonl"
ok, refused = [], []


def worker():
    try:
        ok.append(sl.reserve(ledger, 0.30, 1, 0.15))
    except sl.CapExceeded:
        refused.append(1)


ts = [threading.Thread(target=worker) for _ in range(4)]
[t.start() for t in ts]
[t.join() for t in ts]
check(len(ok) == 2 and len(refused) == 2, f"two reservations of four: {len(ok)} ok, {len(refused)} refused")
check(abs(sl.read_spend(ledger) - 0.30) < 1e-9, "unreconciled reservations count at worst_usd")

# reconciling lowers the spend; a null cost keeps the worst case; gen-image rows are not double counted
sl.reconcile(ledger, ok[0], 0.04)
with open(ledger, "a") as f:
    f.write(json.dumps({"event": "done", "task_id": "t1", "cost": 0.04}) + "\n")
sl.reconcile(ledger, ok[1], None)
check(abs(sl.read_spend(ledger) - 0.19) < 1e-9, f"reconciled spend: {sl.read_spend(ledger)}")
check(sl.reserve(ledger, 0.30, 1, 0.11), "freed budget can be reserved again")


def bad(lines, want):
    p = tmp / "bad.jsonl"
    p.write_text("\n".join(lines) + "\n")
    try:
        sl.read_spend(p)
    except sl.LedgerError as e:
        check(f"line {want}" in str(e), f"error names line {want}: {e}")
    else:
        check(False, f"bad ledger accepted: {lines}")


good = json.dumps({"event": "reserve", "reserve_id": "a", "images": 1, "worst_usd": 0.1})
bad([good, "{not json"], 2)
bad([good, '{"event": "done", "cost": NaN}'], 2)
bad([good, '{"event": "done", "cost": -0.5}'], 2)
bad([good, '{"event": "reserve", "reserve_id": "b", "worst_usd": -1}'], 2)
bad(['{"event": "reconcile", "reserve_id": "zz", "cost": 0.1}'], 1)
try:
    sl.reconcile(ledger, ok[0], float("nan"))
    check(False, "NaN reconcile accepted")
except sl.LedgerError:
    pass

sys.exit(1 if failures else 0)
