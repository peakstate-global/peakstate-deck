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
check('"attribution_lead"' in r.stderr and "Working" in r.stderr, f"refusal names the file and its shape: {r.stderr}")

# a missing flag is a usage error
(tmp / "d" / "Working").mkdir(parents=True)
shutil.copy(F / "author.json", tmp / "d" / "Working" / "author.json")
(tmp / "d" / "deck.json").write_text('{"mode": "illustrated"}')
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

check('<a href="https://example.com/skill">image skill</a>' in out and
      '<a href="deck.html.sourced">deck.html.sourced</a>' in out, "https and relative links render as anchors")
check("<dt>References</dt>" not in out, "no References row: the references page is that line")
for bad in ("javascript:alert(1)", "/abs/deck.sourced", "../up.sourced"):
    bargv = [a if not a.startswith("Illustrations") else f"[x]({bad})" for a in argv]
    r = run(tmp / "d", bargv)
    check(r.returncode == 1 and "not allowed" in r.stderr, f"bad link target refused: {bad}")
xargv = [a if not a.startswith("Illustrations") else '<b>"x"</b>' for a in argv]
check("&lt;b&gt;" in run(tmp / "d", xargv).stdout, "plain text is escaped")

# a drawn deck (no deck.json) does not claim approved slide concepts
(tmp / "drawn").mkdir()
shutil.copytree(tmp / "d" / "Working", tmp / "drawn" / "Working")
out = run(tmp / "drawn", argv).stdout
check("approved slide concepts" not in out and "from the fixture build spec (1 January 2026)." in out, f"drawn wording: {out}")

# balanced parentheses in a link target survive
wargv = [a if not a.startswith("Illustrations") else "[W](https://en.wikipedia.org/wiki/Foo_(bar)) done" for a in argv]
out = run(tmp / "d", wargv).stdout
check('<a href="https://en.wikipedia.org/wiki/Foo_(bar)">W</a> done' in out, f"balanced parens: {out}")

# a blank author is refused
(tmp / "d" / "Working" / "author.json").write_text('{"author": " ", "attribution_lead": "x"}')
r = run(tmp / "d", argv)
check(r.returncode == 1, "blank author refused")
shutil.rmtree(tmp)
print("ok", len(fails)); sys.exit(1 if fails else 0)
