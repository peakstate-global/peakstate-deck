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
sl.reconcile(ledger, ok[0], 0.04, task_ids=["t1"])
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

# P1: a gen-image task outside any reservation (bin/deck layers) counts: billed cost, else worst case
led2 = tmp / "layers" / "tasks.jsonl"
led2.parent.mkdir()
led2.write_text(json.dumps({"event": "submit", "task_id": "L1"}) + "\n"
                + json.dumps({"event": "done", "task_id": "L1", "cost": 0.05}) + "\n"
                + json.dumps({"event": "submit", "task_id": "L2"}) + "\n")
check(abs(sl.read_spend(led2) - 0.20) < 1e-9, f"unreserved tasks count: {sl.read_spend(led2)}")
try:
    sl.reserve(led2, 0.30, 1, 0.15)
    check(False, "reserve passed the cap with unreserved spend in the log")
except sl.CapExceeded:
    pass
# a task inside its own reservation is not counted twice
led3 = tmp / "cov" / "tasks.jsonl"
r3 = sl.reserve(led3, 1.0, 1, 0.15)
with open(led3, "a") as f:
    f.write(json.dumps({"event": "submit", "task_id": "C1"}) + "\n"
            + json.dumps({"event": "done", "task_id": "C1", "cost": 0.04}) + "\n")
sl.reconcile(led3, r3, 0.04, task_ids=["C1"])
check(abs(sl.read_spend(led3) - 0.04) < 1e-9, f"covered task not double counted: {sl.read_spend(led3)}")

# P1: an unreserved task overlapping a reservation is still billed (ownership is explicit)
led4 = tmp / "own" / "tasks.jsonl"
r4 = sl.reserve(led4, 5.0, 1, 0.15)
with open(led4, "a") as f:
    f.write(json.dumps({"event": "submit", "task_id": "X"}) + "\n"
            + json.dumps({"event": "submit", "task_id": "O"}) + "\n"
            + json.dumps({"event": "done", "task_id": "O", "cost": 0.04}) + "\n")
sl.reconcile(led4, r4, 0.04, task_ids=["O"])
check(abs(sl.read_spend(led4) - (0.04 + 0.60)) < 1e-9, f"overlapping layers task counted: {sl.read_spend(led4)}")
# an unbilled task counts per image: submit row images, else four
led5 = tmp / "img" / "tasks.jsonl"
led5.parent.mkdir()
led5.write_text(json.dumps({"event": "submit", "task_id": "A", "images": 2}) + "\n"
                + json.dumps({"event": "submit", "task_id": "B"}) + "\n")
check(abs(sl.read_spend(led5) - 0.90) < 1e-9, f"unbilled task per image: {sl.read_spend(led5)}")
# constants match bin/deck
import re  # noqa: E402
src = (Path(__file__).parent.parent / "bin" / "deck").read_text()
check(float(re.search(r"^WORST_CASE_USD = ([\d.]+)", src, re.M).group(1)) == sl.UNRESERVED_WORST_USD, "worst case matches bin/deck")
check(len(eval(re.search(r"^ROLES = (\(.*?\))", src, re.M).group(1))) == sl.LAYER_IMAGES, "layer count matches bin/deck")
# reconcile reuses the fail-closed reader
led6 = tmp / "rc" / "tasks.jsonl"
r6 = sl.reserve(led6, 5.0, 1, 0.15)
with open(led6, "a") as f:
    f.write('{"event": "done", "cost": -1}\n')
try:
    sl.reconcile(led6, r6, 0.01)
    check(False, "reconcile accepted a bad ledger")
except sl.LedgerError as e:
    check("line 2" in str(e), f"reconcile names the bad line: {e}")
# a non-object or malformed deck.json exits with a controlled error naming the file
for body in ("[{}]", "{oops"):
    d = tmp / ("deck" + str(len(body)))
    d.mkdir()
    (d / "deck.json").write_text(body)
    try:
        sl.require_illustrated(d)
        check(False, f"deck.json {body} accepted")
    except SystemExit as e:
        check("deck.json" in str(e), f"controlled error names the file: {e}")

# P2: reconcile of an unknown or already reconciled id raises and writes nothing
before = led3.read_text()
for rid in ("nope", r3):
    try:
        sl.reconcile(led3, rid, 0.01)
        check(False, f"reconcile accepted {rid}")
    except sl.LedgerError:
        pass
check(led3.read_text() == before, "failed reconcile left the ledger unchanged")
sl.read_spend(led3)

sys.exit(1 if failures else 0)
