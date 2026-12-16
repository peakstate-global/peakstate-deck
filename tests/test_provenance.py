#!/usr/bin/env python3
"""Self-check for `bin/deck provenance`: <exporter venv python> tests/test_provenance.py.
The committed fixture deck-refs-prov.html must carry exactly the block the command prints for
tests/fixtures/provenance/author.json, so the fixture cannot drift from the wording."""
import json, shutil, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).parent
REPO = HERE.parent
F = HERE / "fixtures" / "provenance"
fails = []
def check(c, m):
    if not c:
        fails.append(m); print("FAIL:", m)

tmp = Path(tempfile.mkdtemp(prefix="t-prov-"))
def run(deck, a):
    return subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "provenance", str(deck), *a],
                          capture_output=True, text=True)
args = json.loads((F / "args.json").read_text())
argv = [x for k, v in args.items() for x in (f"--{k}", v)]

# no author.json: refused, exit 1, names the file
(tmp / "bare" / "Working").mkdir(parents=True)
r = run(tmp / "bare", argv)
check(r.returncode == 1 and "author.json" in r.stderr, f"missing author.json refused: {r.returncode} {r.stderr}")

# a missing flag is a usage error
(tmp / "d" / "Working").mkdir(parents=True)
shutil.copy(F / "author.json", tmp / "d" / "Working" / "author.json")
r = run(tmp / "d", argv[:-2])
check(r.returncode == 2, f"missing flag is usage: {r.returncode}")

# the block, word for word
r = run(tmp / "d", argv)
check(r.returncode == 0, f"block built: {r.stderr}")
out = r.stdout.strip()
check("Concepts, arc, and stories written by A. Writer. Elaborated in draft by Claude (Model X) with the "
      "peakstate-deck skill from the fixture build spec and A. Writer's approved slide concepts (1 January 2026)." in out,
      "attribution wording")
check("<dt>Accountable</dt><dd>A. Writer</dd>" in out, "accountable is the author and nothing else")
check(out in (HERE / "fixtures" / "deck-refs-prov.html").read_text(), "fixture carries the printed block")

# a blank author is refused
(tmp / "d" / "Working" / "author.json").write_text('{"author": " ", "attribution_lead": "x"}')
r = run(tmp / "d", argv)
check(r.returncode == 1, "blank author refused")
shutil.rmtree(tmp)
print("ok", len(fails)); sys.exit(1 if fails else 0)
