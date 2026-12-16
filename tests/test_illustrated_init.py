#!/usr/bin/env python3
"""Self-check for `bin/deck init --illustrated`: python3 tests/test_illustrated_init.py.
Every case runs against a temporary HOME and XDG_CONFIG_HOME, never the real config folder."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
REPO = HERE.parent
KIT = HERE / "fixtures" / "kit"
failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)
        print("FAIL:", msg)


def init(root, *args):
    env = {k: v for k, v in os.environ.items() if k != "XDG_CONFIG_HOME"}
    env.update(HOME=str(root / "home"), XDG_CONFIG_HOME=str(root / "xdg"))
    return subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "init", str(root / "deck"), *args],
                          env=env, capture_output=True, text=True)


def listing(d):
    return sorted(str(p.relative_to(d)) for p in d.rglob("*"))


def fresh(with_kit_files=True):
    root = Path(tempfile.mkdtemp())
    kit = root / "xdg" / "peakstate-deck" / "themes" / "tidewell"
    shutil.copytree(KIT, kit)
    if with_kit_files:
        (kit / "prompts.json").write_text('{"style": "neutral", "characters": {}, "strip": ""}')
        (kit / "author.json").write_text('{"author": "A. Writer", "attribution_lead": "x"}')
    return root


# flag: deck.json, snapshot, default cap
root = fresh()
r = init(root, "--theme", "tidewell", "--illustrated")
d = root / "deck"
check(r.returncode == 0, "init --illustrated exits 0: " + r.stderr)
m = json.loads((d / "deck.json").read_text())
check(m == {"mode": "illustrated", "image_cap_usd": 15.0, "kit": "tidewell"}, f"deck.json shape: {m}")
check((d / "Working" / "prompts.json").is_file() and (d / "Working" / "author.json").is_file(), "snapshot copied")
check(json.loads((d / "theme.json").read_text())["name"] == "tidewell", "kit theme.json still copied")
shutil.rmtree(root)

# given cap
root = fresh()
init(root, "--theme", "tidewell", "--illustrated", "--cap", "7.5")
check(json.loads((root / "deck" / "deck.json").read_text())["image_cap_usd"] == 7.5, "--cap is kept")
shutil.rmtree(root)

# a kit with no prompts.json still inits; no snapshot files, never theme.json for a built-in deck
root = fresh(with_kit_files=False)
r = init(root, "--theme", "tidewell", "--illustrated")
check(r.returncode == 0 and not (root / "deck" / "Working" / "prompts.json").exists(), "no-prompts kit inits without a snapshot")
shutil.rmtree(root)
root = fresh()
init(root, "--theme", "none", "--illustrated")
check(json.loads((root / "deck" / "deck.json").read_text())["kit"] is None, "built-in deck has kit null")
check(not (root / "deck" / "theme.json").exists(), "built-in illustrated deck has no theme.json")
shutil.rmtree(root)

# no flag: exactly as before (no deck.json, no Working/)
root = fresh()
init(root, "--theme", "tidewell")
before = listing(root / "deck")
check("deck.json" not in before and "Working/prompts.json" not in before
      and "Working/author.json" in before, f"no flag adds only the author snapshot: {before}")
shutil.rmtree(root / "deck")
init(root, "--theme", "tidewell", "--illustrated")
check(sorted(set(listing(root / "deck")) - set(before)) == ["Working/prompts.json", "deck.json"],
      "the flag adds only deck.json and prompts.json")
shutil.rmtree(root)

# bad cap
for args in (["--cap", "abc"], ["--cap", "nan"], ["--cap", "-1"], ["--cap", "5"]):
    root = fresh()
    r = init(root, "--illustrated" if args[1] != "5" else "--theme", *(args if args[1] != "5" else ["none"] + args))
    check(r.returncode == 2 and not (root / "deck").exists(), f"bad cap {args} refused before writing")
    shutil.rmtree(root)

sys.exit(1 if failures else 0)
