#!/usr/bin/env python3
"""Self-check for `bin/deck select-brief`: <exporter venv python> tests/test_select_brief.py.
No network. The render-and-lint half runs only when the peakstate-brief companion skill and node
are installed (DECK_PEAKSTATE_BRIEF or ~/.claude/skills/peakstate-brief); otherwise it says so."""
import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

HERE = Path(__file__).parent
REPO = HERE.parent
sys.path.insert(0, str(REPO / "scripts"))
import select_brief  # noqa: E402

failures = []
def check(cond, msg):
    if not cond:
        failures.append(msg); print("FAIL:", msg)

tmp = Path(tempfile.mkdtemp(prefix="t-select-brief-"))
(tmp / "nobrief").mkdir()
env = dict(os.environ, DECK_PEAKSTATE_BRIEF=str(tmp / "nobrief"))

def deck_cmd(*args, extra_env=None):
    return subprocess.run([sys.executable, str(REPO / "bin" / "deck"), *map(str, args)],
                          capture_output=True, text=True, env=dict(env, **(extra_env or {})))

deck = tmp / "deck"
r = deck_cmd("init", deck, "--illustrated", "--theme", "none")
check(r.returncode == 0, f"init illustrated: {r.stderr[-200:]}")
cdir = deck / "Working" / "concepts"
cdir.mkdir(parents=True)
for i, cid in enumerate(["hook-a", "hook-b", "stat-a", "stat-b", "close-a", "close-b"]):
    Image.new("RGB", (1344, 756), (20 * i, 90, 160)).save(cdir / f"{cid}.png")

OUTLINE = [
    {"step": "Open", "kind": "sequence", "question": "Which opening runs?",
     "options": [{"label": "Two-beat hook", "ids": ["hook-a", "hook-b"]}, {"label": "Single hook", "ids": ["hook-a"]}]},
    {"step": "The number", "kind": "one", "question": "Which stat slide?",
     "options": [{"label": "Bar", "ids": ["stat-a"]}, {"label": "Dial", "ids": ["stat-b"]}]},
    {"step": "Close", "kind": "set", "question": "Which closers to keep?",
     "options": [{"label": "Door", "ids": ["close-a"]}, {"label": "Road", "ids": ["close-b"]}, {"label": "Both hooks", "ids": ["hook-b"]}]},
]
outline = tmp / "outline.json"
outline.write_text(json.dumps(OUTLINE))

# drawn deck refused, flag named
plain = tmp / "plain"
deck_cmd("init", plain, "--theme", "none")
r = deck_cmd("select-brief", plain, outline)
check(r.returncode == 1 and "--illustrated" in r.stderr, "drawn deck refused naming --illustrated")

# bad outlines refused before anything is written
def bad(rows, word, why):
    p = tmp / "bad.json"; p.write_text(json.dumps(rows))
    r = deck_cmd("select-brief", deck, p)
    check(r.returncode == 1 and word in r.stderr and not (deck / "Working/select-brief.md").exists(),
          f"{why}: rc={r.returncode} {r.stderr[-200:]}")
bad([dict(OUTLINE[0], kind="pair")], "kind", "unknown kind refused")
bad([dict(OUTLINE[1], options=[{"label": "x", "ids": ["nope"]}])], "nope", "missing concept image refused")
bad([dict(OUTLINE[1], options=[{"label": "x", "ids": ["../x"]}])], "id", "bad id refused")
bad([dict(OUTLINE[1], options=[])], "option", "no options refused")
bad([], "step", "empty outline refused")

# no peakstate-brief: the markdown, a clear message, not ready
r = deck_cmd("select-brief", deck, outline)
md_path = deck / "Working" / "select-brief.md"
check(md_path.is_file(), f"markdown written: {r.stdout}{r.stderr}")
check(r.returncode == 6 and "peakstate-brief" in r.stdout + r.stderr and "not installed" in r.stdout + r.stderr,
      f"no companion skill said plainly: rc={r.returncode} {r.stdout}{r.stderr}")
check(not (deck / "Working/select-brief.html").exists(), "no HTML without the renderer")
md = md_path.read_text()
qs = re.split(r"^## Q\d+ ", md, flags=re.M)[1:]
check(len(qs) == 3, f"three questions, got {len(qs)}")
if len(qs) == 3:
    for q, kind in zip(qs, ("Sequence", "One slide", "Set")):
        check(q.startswith(kind + ":"), f"question carries its kind {kind}: {q[:40]!r}")
        check("TODO(crux)" in q, f"{kind}: crux placeholder")
        check(":::gallery" in q, f"{kind}: gallery")
    check(re.search(r"^a\) .*\n^b\) .*\n^c\) ", qs[2], re.M) is not None, "letter options a) b) c)")
    caps = re.findall(r"^!\[([^\]]*)\]\(data:image/jpeg;base64,", qs[0], re.M)
    check(caps == ["hook-a", "hook-b"], f"gallery captions are the concept ids, once each: {caps}")
    check(not re.search(r"^!\[\s*(\w\)|\d+)\s*\]", md, re.M), "no letter or digit captions")
check("## Answers" in md and md.count("TODO(crux)") >= 7, "answers block, verdict and cruxes are placeholders")
check("—" not in md, "no em dash in the generated markdown")
ans = md.split("## Answers", 1)[1].split("# The questions", 1)[0]
check(re.search(r"^Q1 .*\n: TODO\(crux\) The recommended option", ans, re.M) is not None, f"pick step answer asks for one option: {ans[:300]}")
check(re.search(r"^Q3 .*\n: TODO\(crux\) Every option kept", ans, re.M) is not None, f"set step answer asks for every option kept: {ans[-300:]}")
if len(qs) == 3:
    check(all("DECIDE" in q for q in qs), "every selection question is marked DECIDE for the crux lint")
uri = re.search(r"data:image/jpeg;base64,([A-Za-z0-9+/=]+)", md).group(1)
im = Image.open(io.BytesIO(base64.b64decode(uri)))
check(im.format == "JPEG" and im.width <= 1376 and im.height <= 800, f"thumbnail JPEG within 1376x800: {im.size}")

# an existing markdown is the author's work: kept unless --force
md_path.write_text(md + "\nAUTHOR EDIT\n")
r = deck_cmd("select-brief", deck, outline)
check(r.returncode == 1 and "--force" in r.stderr and "AUTHOR EDIT" in md_path.read_text(), "existing markdown kept")
r = deck_cmd("select-brief", deck, outline, "--force")
check(r.returncode == 6 and "AUTHOR EDIT" not in md_path.read_text(), f"--force regenerates: {r.stderr[-200:]}")

# --force with no renderer: stale HTML from an earlier render is removed, and the run says so
stale = deck / "Working" / "select-brief.html"
stale.write_text("<html>old</html>")
r = deck_cmd("select-brief", deck, outline, "--force")
check(r.returncode == 6 and not stale.exists() and "removed" in r.stdout,
      f"stale HTML removed when it cannot be rendered: {r.stdout}{r.stderr[-200:]}")

# render-only needs no Pillow: run under a python without it, with the venv re-exec off
nopil = next((p for p in ("/usr/bin/python3", shutil.which("python3")) if p and subprocess.run(
    [p, "-c", "import PIL"], capture_output=True).returncode != 0), None)
if nopil:
    r = subprocess.run([nopil, str(REPO / "bin" / "deck"), "select-brief", str(deck)], capture_output=True,
                       text=True, env=dict(env, PEAKSTATE_DECK_REEXEC="1"))
    check(r.returncode == 6 and "Pillow" not in r.stderr, f"render-only without Pillow: rc={r.returncode} {r.stderr[-300:]}")
else:
    print("skip: no python without Pillow, render-only Pillow check not run")

# each concept image is encoded once per run (hook-a and hook-b appear in two steps)
seen = []
real = select_brief.encode
select_brief.encode = lambda p: (seen.append(p.name), real(p))[1]
select_brief.build(deck, select_brief.load_outline(outline))
select_brief.encode = real
check(sorted(seen) == sorted(set(seen)) and len(seen) == 6, f"each image encoded once: {seen}")

# the 25 MB warning names the largest questions
w = select_brief.size_warning(30 * 2**20, {"Q1": 5, "Q2": 900, "Q3": 40})
check(w and "Q2" in w and w.index("Q2") < w.index("Q3"), f"warning names largest first: {w}")
check(select_brief.size_warning(1000, {"Q1": 5}) is None, "no warning under the limit")

# readiness reads the author's markdown: each current crux needs a number outside concept ids,
# and the verdict's first sentence carries the call and its price
check("first sentence" in md and "price" in md.split("# The call", 1)[1].split("## Answers", 1)[0],
      "verdict placeholder asks for the call and its price in the first sentence")
def filled(verdict, crux):
    t = re.sub(r"TODO\(crux\) The verdict[^\n]*", verdict, md)
    t = re.sub(r"TODO\(crux\) The crux[^\n]*", crux, t)
    return re.sub(r"TODO\(crux\)[^\n]*", "Pick a.", t)
GOOD_V, GOOD_C = "Keep 3 concepts for about US$0.45 in redraws.", "Keep 3 concepts at about US$0.15 each."
check(select_brief.readiness(filled(GOOD_V, GOOD_C)) == [], f"filled brief passes: {select_brief.readiness(filled(GOOD_V, GOOD_C))}")
p = select_brief.readiness(filled(GOOD_V, "Keep the s02a concepts, the clearest."))
check(len(p) == 3 and all("crux" in x for x in p), f"a crux whose only digit is a concept id is not ready: {p}")
p = select_brief.readiness(filled("Keep the three clearest concepts. The redraw costs US$0.45.", GOOD_C))
check(len(p) == 1 and "verdict" in p[0], f"a price only in the second verdict sentence is not ready: {p}")

# with the real companion skill: render, lint, refuse ready while a placeholder is left
skill = Path(os.environ.get("DECK_PEAKSTATE_BRIEF_REAL") or Path.home() / ".claude/skills/peakstate-brief")
if (skill / "assets/build-brief.mjs").is_file() and shutil.which("node"):
    real_env = {"DECK_PEAKSTATE_BRIEF": str(skill)}
    html = deck / "Working" / "select-brief.html"
    side = deck / "Working" / "select-brief.html.rounds.json"
    r = deck_cmd("select-brief", deck, outline, "--force", extra_env=real_env)
    # a rounds file left by an earlier placeholder build is removed, and none is written now
    side.write_text(json.dumps({"brief-id": "select-brief-deck", "rounds": [], "note": "TODO(crux)"}))
    r = deck_cmd("select-brief", deck, extra_env=real_env)
    check(not side.exists(), "placeholder draft keeps no round history")
    check(html.is_file(), f"HTML rendered: {r.stdout}{r.stderr[-300:]}")
    check(r.returncode == 6 and "TODO(crux)" in r.stdout + r.stderr and "ready" in r.stdout + r.stderr,
          f"placeholders block ready: rc={r.returncode} {r.stdout}{r.stderr[-300:]}")
    # a qualitative crux (no number) is not ready, and records no round
    vague = re.sub(r"TODO\(crux\)[^\n]*", "Keep the clearest concepts for the redraw.", md_path.read_text())
    md_path.write_text(vague)
    r = deck_cmd("select-brief", deck, extra_env=real_env)
    check(r.returncode == 6 and "decision-crux" in r.stdout, f"qualitative crux is not ready: rc={r.returncode} {r.stdout}{r.stderr[-300:]}")
    check(not side.exists(), "a draft that fails lint keeps no round history")
    md_path.write_text(vague.replace("Keep the clearest concepts for the redraw.",
                                     "Keep 3 concepts at about US$0.15 each for the 2K redraw."))
    r = deck_cmd("select-brief", deck, extra_env=real_env)
    check(r.returncode == 0 and "ready" in r.stdout, f"filled brief renders and lints clean: {r.stdout}{r.stderr[-400:]}")
    rounds = json.loads(side.read_text())["rounds"] if side.exists() else []
    check(len(rounds) == 1 and "TODO(crux)" not in side.read_text(), f"filled brief is round 1: {len(rounds)} rounds")
    check("TODO(crux)" not in html.read_text(), "no struck-through placeholder in the ready HTML")
    lint = subprocess.run([sys.executable, str(skill / "assets/brief-lint.py"), str(html)], capture_output=True, text=True)
    check(lint.returncode == 0, f"brief-lint clean: {lint.stdout}")
    # a later draft that fails lint leaves round history exactly as it was. (A qualitative crux
    # would not do here: the round diff keeps the old numbered text, which the linter counts.)
    before = side.read_text() if side.exists() else None
    md_path.write_text(md_path.read_text() + "\n# Loose end\n")
    r = deck_cmd("select-brief", deck, extra_env=real_env)
    check(r.returncode == 6 and (side.read_text() if side.exists() else None) == before,
          f"a lint-failing draft does not change round history: rc={r.returncode} {r.stdout[-300:]}")
else:
    print("skip: peakstate-brief or node not installed, render-and-lint half not run")

# render-only with no markdown yet: refused
r = deck_cmd("select-brief", plain)
check(r.returncode == 1, "render-only refused on a drawn deck")

shutil.rmtree(tmp)
print("ok", len(failures))
sys.exit(1 if failures else 0)
