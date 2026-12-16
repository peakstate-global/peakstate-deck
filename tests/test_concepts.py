#!/usr/bin/env python3
"""Self-check for `bin/deck concepts|contact|final`: <exporter venv python> tests/test_concepts.py.
gen-image is a stub script (DECK_GEN_IMAGE) that writes a known image and a task-log row. No network."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

HERE = Path(__file__).parent
REPO = HERE.parent
sys.path.insert(0, str(REPO / "scripts"))
import spend_ledger  # noqa: E402

failures = []
def check(cond, msg):
    if not cond:
        failures.append(msg); print("FAIL:", msg)

STUB = '''import json, os, sys, time
from PIL import Image
a = sys.argv[1:]
def opt(n): return a[a.index(n) + 1] if n in a else None
q, out, log = opt("--quality"), opt("--out"), opt("--task-log")
with open(os.environ["STUB_CALLS"], "a") as f:
    f.write(json.dumps({"quality": q, "ref": opt("--ref"), "prompt": opt("--prompt")}) + "\\n")
if os.environ.get("STUB_SLEEP"):
    time.sleep(float(os.environ["STUB_SLEEP"]))
if os.environ.get("STUB_FAIL"):
    print("boom", file=sys.stderr); sys.exit(1)
size = (2720, 1530) if q == "2K" else (1344, 756)
Image.new("RGB", size, (30, 90, 160)).save(out)
tid = "t%d" % time.monotonic_ns()
if log and os.environ.get("STUB_SLEEP_AFTER"):   # a submitted task with no billed cost yet, in flight
    with open(log, "a") as f:
        f.write(json.dumps({"event": "submit", "task_id": tid, "cost": None}) + "\\n")
    print("task %s submitted" % tid, file=sys.stderr, flush=True)
    time.sleep(float(os.environ["STUB_SLEEP_AFTER"]) * (1 + int(a[a.index("--prompt") + 1][-1]) % 3))  # staggered finishes
if log:
    with open(log, "a") as f:
        f.write(json.dumps({"task_id": tid, "cost": 0.05}) + "\\n")
print("task %s submitted" % tid, file=sys.stderr)
print('usage: {"cost": {"usd": 0.05}}', file=sys.stderr)
'''

tmp = Path(tempfile.mkdtemp(prefix="t-concepts-"))
(tmp / "gen").mkdir()
(tmp / "gen" / "generate.py").write_text(STUB)
calls = tmp / "calls.jsonl"
env = dict(os.environ, DECK_GEN_IMAGE=str(tmp / "gen"), STUB_CALLS=str(calls))
env.pop("STUB_FAIL", None)

def deck_cmd(*args, extra_env=None):
    return subprocess.run([sys.executable, str(REPO / "bin" / "deck"), *map(str, args)],
                          capture_output=True, text=True, env=dict(env, **(extra_env or {})))

def n_calls():
    return len(calls.read_text().splitlines()) if calls.exists() else 0

def spec(name, rows):
    p = tmp / name; p.write_text(json.dumps(rows)); return p

PROMPTS = {"style": "HOUSE-STYLE.", "characters": {"guide": "THE-GUIDE"}, "strip": "HOUSE-STRIP."}
deck = tmp / "deck"
r = deck_cmd("init", deck, "--illustrated", "--theme", "none")
check(r.returncode == 0, f"init illustrated: {r.stderr[-200:]}")
(deck / "Working").mkdir(exist_ok=True)
(deck / "Working" / "prompts.json").write_text(json.dumps(PROMPTS))
ledger = deck / "art" / "tasks.jsonl"

# drawn deck refused, flag named, nothing called
plain = tmp / "plain"
deck_cmd("init", plain, "--theme", "none")
s1 = spec("c.json", [{"id": "one", "prompt": "a {CHARACTER:guide} waves"}, {"id": "two", "prompt": "plain"}])
r = deck_cmd("concepts", plain, s1)
check(r.returncode != 0 and "--illustrated" in r.stderr and n_calls() == 0, "drawn deck refused naming --illustrated")

# bad ids, duplicate, missing prompt: refused before any call
for bad in ("../x", "a/b", "UP", "-x", "x" * 42, ""):
    r = deck_cmd("concepts", deck, spec("b.json", [{"id": bad, "prompt": "p"}]))
    check(r.returncode == 1 and n_calls() == 0, f"bad id {bad!r} refused")
r = deck_cmd("concepts", deck, spec("d.json", [{"id": "a", "prompt": "p"}, {"id": "a", "prompt": "q"}]))
check(r.returncode == 1 and "twice" in r.stderr and n_calls() == 0, "duplicate refused")
r = deck_cmd("final", deck, spec("f.json", [{"id": "a", "fresh": True}]))
check(r.returncode == 1 and "fresh" in r.stderr and n_calls() == 0, "fresh without prompt refused")

# no prompts snapshot: refused, names the file, no prompt text
(deck / "Working" / "prompts.json").rename(deck / "Working" / "p.off")
r = deck_cmd("concepts", deck, s1)
check(r.returncode == 1 and "Working/prompts.json" in r.stderr and n_calls() == 0, "missing snapshot refused")
(deck / "Working" / "p.off").rename(deck / "Working" / "prompts.json")

# cap refusal before any call: cap 0.20 holds one worst case (0.15), not two
m = json.loads((deck / "deck.json").read_text()); m["image_cap_usd"] = 0.20
(deck / "deck.json").write_text(json.dumps(m))
r = deck_cmd("concepts", deck, s1)
check(r.returncode == 1 and "cap" in r.stderr and n_calls() == 0, "cap refusal before any call")
m["image_cap_usd"] = 15.0; (deck / "deck.json").write_text(json.dumps(m))

# first run draws both, with the house prompts expanded; the prompt text never reaches stdout/stderr
r = deck_cmd("concepts", deck, s1)
check(r.returncode == 0 and "drawn 2, cached 0" in r.stdout, f"first run: {r.stdout}{r.stderr[-200:]}")
rows = [json.loads(l) for l in calls.read_text().splitlines()]
check(all(x["quality"] == "1K" for x in rows) and n_calls() == 2, "two 1K calls")
check(any("HOUSE-STYLE." in x["prompt"] and "THE-GUIDE" in x["prompt"] for x in rows), "style and character in prompt")
check("HOUSE" not in r.stdout + r.stderr, "house prompt not printed")
check(Image.open(deck / "Working/concepts/one.png").size == (1344, 756), "concept written")
check(spend_ledger.read_spend(ledger) > 0, "ledger records spend")

# cache hit: no calls
r = deck_cmd("concepts", deck, s1)
check("drawn 0, cached 2" in r.stdout and n_calls() == 2, "cache hit makes no call")
# changed prompt redraws that one only
s2 = spec("c2.json", [{"id": "one", "prompt": "a {CHARACTER:guide} waves"}, {"id": "two", "prompt": "changed"}])
r = deck_cmd("concepts", deck, s2)
check("drawn 1, cached 1" in r.stdout and n_calls() == 3, "changed prompt redraws")
# changed style redraws both (the key holds the whole prompt)
(deck / "Working" / "prompts.json").write_text(json.dumps(dict(PROMPTS, style="OTHER-STYLE.")))
r = deck_cmd("concepts", deck, s2)
check("drawn 2" in r.stdout, "changed style redraws")
# partial file redraws (sidecar matches, image does not decode)
p = deck / "Working/concepts/one.png"; p.write_bytes(p.read_bytes()[:50])
r = deck_cmd("concepts", deck, s2)
check("drawn 1, cached 1" in r.stdout, "partial file redraws")
# missing sidecar redraws
(deck / "Working/concepts/two.json").unlink()
r = deck_cmd("concepts", deck, s2)
check("drawn 1, cached 1" in r.stdout, "missing sidecar redraws")
# failed call: reported, exit 4, no image, ledger still readable
(deck / "Working/concepts/two.png").unlink()
r = deck_cmd("concepts", deck, s2, extra_env={"STUB_FAIL": "1"})
check(r.returncode == 4 and "FAILED two" in r.stderr and not (deck / "Working/concepts/two.png").exists(), "failed call reported")
spend_ledger.read_spend(ledger)
deck_cmd("concepts", deck, s2)

# contact: 3 columns of 640x360 + id strip; 16 ids make a second sheet
ids = [f"c{i:02d}" for i in range(16)]
cdir = tmp / "imgs"; cdir.mkdir()
for i in ids:
    Image.new("RGB", (1344, 756), (200, 100, 50)).save(cdir / f"{i}.png")
r = deck_cmd("contact", deck, cdir, *ids[:15])
s = Image.open(deck / "Working/contact-1.png")
check(r.returncode == 0 and s.size == (1920, 5 * 384) and not (deck / "Working/contact-2.png").exists(), f"15 ids one sheet {s.size}")
r = deck_cmd("contact", deck, cdir, *ids)
s1_, s2_ = Image.open(deck / "Working/contact-1.png"), Image.open(deck / "Working/contact-2.png")
check(s1_.size == (1920, 1920) and s2_.size == (1920, 384), "sixteenth id starts a second sheet")
check(deck_cmd("contact", deck, cdir, "nope").returncode == 1, "contact refuses a missing id")

# final: redraw from a concept at 2K, one resize, plate and webp
fs = spec("fin.json", [{"id": "one", "extra": "keep the sign"}, {"id": "fr", "fresh": True, "prompt": "new {CHARACTER:guide}"}])
before = n_calls()
r = deck_cmd("final", deck, fs)
check(r.returncode == 0 and "drawn 2" in r.stdout, f"final: {r.stdout}{r.stderr[-300:]}")
new = [json.loads(l) for l in calls.read_text().splitlines()][before:]
redraw = next(x for x in new if x["ref"])
check(redraw["quality"] == "2K" and "HOUSE-STRIP." in redraw["prompt"] and "keep the sign" in redraw["prompt"], "redraw uses strip + extra + ref")
check(any(not x["ref"] and "THE-GUIDE" in x["prompt"] for x in new), "fresh row has no ref")
check(Image.open(deck / "art/one/plate.png").size == (1920, 1080), "plate 1920x1080")
w = Image.open(deck / "art/one.webp")
check(w.format == "WEBP" and w.size == (1920, 1080), "webp written")
check(Image.open(deck / "Working/final/one.png").size == (2720, 1530), "final kept at 2K")
r = deck_cmd("final", deck, fs)
check("drawn 0, cached 2" in r.stdout, "final cache hit")
# the concept changes: the reference hash moves, so the redraw is redone
Image.new("RGB", (1344, 756), (1, 2, 3)).save(deck / "Working/concepts/one.png")
r = deck_cmd("final", deck, fs)
check("drawn 1, cached 1" in r.stdout, "new reference redraws final")
# a redraw with no concept is refused before any call
before = n_calls()
r = deck_cmd("final", deck, spec("g.json", [{"id": "ghost"}]))
check(r.returncode == 1 and n_calls() == before, "redraw without concept refused")

# review fixes: contact-N inputs survive a re-run, a timeout leaks no prompt, ids are fully matched
wk = deck / "Working"
for n in (1, 2):
    Image.new("RGB", (640, 360), (9, n, 3)).save(wk / f"contact-{n}.png")
r = deck_cmd("contact", deck, wk, "contact-1", "contact-2")
check(r.returncode == 0 and (wk / "contact-1.png").exists(), f"contact over contact-N inputs: {r.stderr[-200:]}")
r = deck_cmd("concepts", deck, spec("nl.json", [{"id": "bad\n", "prompt": "x"}]))
check(r.returncode == 1 and "Traceback" not in r.stderr, "newline id refused")
before = n_calls()
r = deck_cmd("concepts", deck, spec("to.json", [{"id": "slow", "prompt": "SECRET-SLOW"}]),
             extra_env={"STUB_SLEEP": "5", "DECK_GEN_TIMEOUT": "1"})
check("Traceback" not in r.stderr and "HOUSE-STYLE" not in r.stderr + r.stdout and "SECRET-SLOW" not in r.stderr + r.stdout
      and "slow" in r.stdout + r.stderr, f"timeout is a clean failure: {r.stderr[-300:]}")

# round 2: every reservation is taken before any call. A cap that fits exactly 6 worst cases draws 6
# (in-flight task rows must not starve a later reserve); a cap that fits 5 spends nothing.
rows6 = [{"id": f"r{i}", "prompt": f"p{i}"} for i in range(6)]
d6 = tmp / "deck6"
deck_cmd("init", d6, "--illustrated", "--theme", "none")
(d6 / "Working").mkdir(exist_ok=True)
(d6 / "Working" / "prompts.json").write_text(json.dumps(PROMPTS))
def set_cap(d, v):
    mm = json.loads((d / "deck.json").read_text()); mm["image_cap_usd"] = v; (d / "deck.json").write_text(json.dumps(mm))
set_cap(d6, 0.75)
before = n_calls()
r = deck_cmd("concepts", d6, spec("six.json", rows6), extra_env={"STUB_SLEEP_AFTER": "0.5"})
check(r.returncode == 1 and n_calls() == before and not (d6 / "art" / "tasks.jsonl").exists(), "cap fitting 5 of 6 spends nothing")
set_cap(d6, 0.90)
r = deck_cmd("concepts", d6, spec("six.json", rows6), extra_env={"STUB_SLEEP_AFTER": "0.5"})
check(r.returncode == 0 and "drawn 6" in r.stdout and n_calls() == before + 6, f"cap fitting exactly 6 draws 6: {r.stdout}{r.stderr[-300:]}")

# A timeout after gen-image submitted: the task id is parsed from the captured stderr, so the
# reservation owns the task and the call counts once, at one image's worst case.
dt = tmp / "deckt"
deck_cmd("init", dt, "--illustrated", "--theme", "none")
(dt / "Working").mkdir(exist_ok=True)
(dt / "Working" / "prompts.json").write_text(json.dumps(PROMPTS))
r = deck_cmd("concepts", dt, spec("one.json", [{"id": "t0", "prompt": "p0"}]),
             extra_env={"STUB_SLEEP_AFTER": "30", "DECK_GEN_TIMEOUT": "2"})
spent = spend_ledger.read_spend(dt / "art" / "tasks.jsonl")
check("timed out" in (r.stdout + r.stderr) and abs(spent - 0.15) < 1e-9, f"timed-out call counts once at worst case, got {spent}: {r.stdout}{r.stderr[-300:]}")

print("FAILED" if failures else "ok", len(failures))
sys.exit(1 if failures else 0)
