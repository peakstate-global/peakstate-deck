#!/usr/bin/env python3
"""build.py's `current` map uses the same keys check-layers writes to `expected`.

Runs the real `bin/deck check-layers` on the T02 fixture art, builds the deck, and reads the
inlined maps. Needs Pillow: <exporter venv python> tests/test_audit_maps.py."""
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
REPO = HERE.parent
failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)
        print("FAIL:", msg)


def maps(deck):
    subprocess.run([sys.executable, "build.py"], cwd=deck, check=True, capture_output=True)
    m = re.search(r'<script type="application/json" id="deck-audit">(.*?)</script>',
                  (deck / "index.html").read_text(), re.S)
    return json.loads(m.group(1)) if m else None


tmp = Path(tempfile.mkdtemp())
try:
    deck = tmp / "d"
    subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "init", str(deck), "--theme", "none"],
                   check=True, capture_output=True)
    shutil.copytree(HERE / "fixtures" / "layers-deck" / "art", deck / "art")
    subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "check-layers", str(deck)], capture_output=True)
    data = maps(deck)
    check(data is not None, "no deck-audit block in index.html")
    lay = data["layers"]
    check(sorted(lay["current"]) == ["01-clean", "02-fleck", "03-overrun", "04-moved"], f"current ids {sorted(lay['current'])}")
    for sid, files in lay["current"].items():
        check(files == lay["expected"][sid]["files"], f"{sid}: current keys/hashes differ from check-layers")
    check(lay["expected"]["01-clean"]["ok"] and not lay["expected"]["02-fleck"]["ok"], "ok flags not carried")

    (deck / "art" / "01-clean" / "sign.png").write_bytes(b"x")
    check(maps(deck)["layers"]["current"]["01-clean"]["art/01-clean/sign.png"]
          != lay["expected"]["01-clean"]["files"]["art/01-clean/sign.png"], "an edit did not change current")

    # Deleting the last manifest, then rerunning check-layers, clears the record: no STALE slide is left.
    for m in (deck / "art").glob("*/cutouts.json"):
        m.unlink()
    r = subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "check-layers", str(deck)], capture_output=True, text=True)
    check(r.returncode == 0 and "cleared" in r.stderr, f"check-layers with no manifests: {r.returncode} {r.stderr}")
    check(not (deck / "art" / "layers-audit.json").exists(), "the audit record was not cleared")
    after = maps(deck)
    check(after is None or after.get("layers", {}).get("expected", {}) == {}, "expected map not empty after clearing")
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f"{len(failures)} failure(s)" if failures else "all checks passed")
sys.exit(1 if failures else 0)
