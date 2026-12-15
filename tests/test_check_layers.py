#!/usr/bin/env python3
"""Self-check for `bin/deck check-layers`: <exporter venv python> tests/test_check_layers.py."""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
REPO = HERE.parent
FIXTURE = HERE / "fixtures" / "layers-deck"
sys.path.insert(0, str(REPO / "scripts")); sys.path.insert(0, str(HERE))
import check_layers  # noqa: E402
import make_layers_fixture  # noqa: E402

failures = []
def check(cond, msg):
    if not cond:
        failures.append(msg); print("FAIL:", msg)

def run(deck):
    return subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "check-layers", str(deck)], capture_output=True, text=True)

tmp = Path(tempfile.mkdtemp())
try:
    # the committed fixture is what the script draws
    make_layers_fixture.make(tmp / "fresh")
    for p in sorted((FIXTURE / "art").rglob("*.*")):
        q = tmp / "fresh" / p.relative_to(FIXTURE)
        check(q.is_file() and q.read_bytes() == p.read_bytes(), f"fixture {p.name} differs from make_layers_fixture.py")

    deck = tmp / "deck"; shutil.copytree(FIXTURE, deck)
    r = run(deck)
    check(r.returncode == 3, f"exit code 3 on any fail, got {r.returncode}: {r.stderr}")
    audit = json.loads((deck / "art" / "layers-audit.json").read_text())
    S = audit["slides"]
    check(S["01-clean"]["ok"] and not S["01-clean"]["reasons"], "clean slide passes")
    check("slide 01-clean: PASS" in r.stdout and "slide 02-fleck: FAIL" in r.stdout, "output names each slide")
    fl = S["02-fleck"]["reasons"]
    check(len(fl) == 1 and fl[0]["check"] == "island" and fl[0]["box"] == [1500, 800, 1504, 804] and fl[0]["cutout"] == "sign",
          f"fleck fails with its region: {fl}")
    ov = S["03-overrun"]["reasons"]
    check(len(ov) == 1 and ov[0]["check"] == "island" and "past the box" in ov[0]["reason"] and ov[0]["box"][2] == 941, f"overrun: {ov}")
    mv = S["04-moved"]["reasons"]
    check(mv and all(x["check"] == "composite" for x in mv) and all(x["box"][2] - x["box"][0] == 16 for x in mv if x["box"]),
          f"moved cut-out fails the composite check with 16 px blocks: {mv[:2]}")
    for sid, s in S.items():
        for rel, h in s["files"].items():
            check(hashlib.sha256((deck / rel).read_bytes()).hexdigest() == h, f"{sid}: sha256 of {rel}")
        check(len(s["files"]) == 4, f"{sid}: manifest, plate, clean and cut-out are hashed")

    # only the clean slide: pass, exit 0
    ok = tmp / "ok"; shutil.copytree(FIXTURE / "art" / "01-clean", ok / "art" / "01-clean")
    r = run(ok)
    check(r.returncode == 0 and "1 of 1 slides pass" in r.stdout, f"clean deck exits 0: {r.returncode} {r.stdout}")

    # a changed file is named, not silently re-read
    shutil.copytree(FIXTURE / "art" / "01-clean", ok / "art" / "05-edit")
    with open(ok / "art" / "05-edit" / "sign.png", "ab") as f: f.write(b"x")
    r = run(ok)
    check(r.returncode == 3 and "no longer matches the sha256" in r.stdout, "a file edited after the manifest fails")
    # malformed manifest fails that slide and keeps going
    (ok / "art" / "05-edit" / "cutouts.json").write_text("{not json")
    r = run(ok)
    check(r.returncode == 3 and "slide 01-clean: PASS" in r.stdout, "bad JSON fails its slide only")

    # no manifests: refuse, write nothing
    empty = tmp / "empty"; (empty / "art").mkdir(parents=True)
    r = run(empty)
    check(r.returncode == 1 and not (empty / "art" / "layers-audit.json").exists(), "no cutouts.json exits 1")

    # art-size warning
    a = check_layers.check_deck(ok, warn_bytes=1000)
    check(a["art_over_warn"] and "warning: art/ totals" in check_layers.report(a, 1000), "art-size warning prints over the limit")
    check(not check_layers.check_deck(ok)["art_over_warn"], "no warning under 60 MB")
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print("FAILED" if failures else "ok")
sys.exit(1 if failures else 0)
