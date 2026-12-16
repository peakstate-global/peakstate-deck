#!/usr/bin/env python3
"""Self-check for `bin/deck etch` and `--setup`: <exporter venv python> tests/test_etch.py.
The model seam is a fake backend that returns known masks; gen-image is a fake script; the
checkpoint download is a stub. No PyTorch, no network, no weights."""
import hashlib
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).parent
REPO = HERE.parent
sys.path.insert(0, str(REPO / "scripts"))
import check_layers  # noqa: E402
import etch  # noqa: E402
import etch_models  # noqa: E402
import spend_ledger  # noqa: E402

failures = []
def check(cond, msg):
    if not cond:
        failures.append(msg); print("FAIL:", msg)

PAPER = (238, 233, 222)
RECT = (400, 300, 640, 560)
DISC = (1200, 500, 1400, 700)   # bounding box of the disc

def make_plate(path, size=(1920, 1080)):
    rnd = random.Random(7)
    im = Image.new("RGB", size, PAPER)
    px = im.load()
    for y in range(0, size[1], 1):          # a little grain, +-2 levels
        for x in range(0, size[0], 1):
            if rnd.random() < 0.3:
                d = rnd.choice((-2, -1, 1, 2)); r, g, b = PAPER
                px[x, y] = (r + d, g + d, b + d)
    d = ImageDraw.Draw(im)
    d.rectangle(RECT, fill=(200, 40, 40), outline=(20, 20, 20), width=3)
    d.ellipse(DISC, fill=(40, 60, 190), outline=(20, 20, 20), width=3)
    im.save(path)

def mask(shape, extra=None):
    m = Image.new("L", (1920, 1080), 0)
    d = ImageDraw.Draw(m)
    (d.rectangle if shape == "rect" else d.ellipse)(RECT if shape == "rect" else DISC, fill=255)
    for box in extra or []:
        d.rectangle(box, fill=255)
    return m

class Fake:
    """backend(plate, jobs) -> masks; remembers the jobs it was given."""
    def __init__(self, masks): self.masks, self.jobs = masks, None
    def __call__(self, plate, jobs): self.jobs = jobs; return self.masks

def deck_with(tmp, spec, make=make_plate, name="s1", plate="plate.png", extra=None):
    deck = Path(tmp) / "deck"; art = deck / "art" / name; art.mkdir(parents=True)
    make(art / plate)
    (art / "etch.json").write_text(json.dumps(spec))
    for fname, fn in (extra or {}).items():
        fn(art / fname)
    return deck, art

SPEC = {"plate": "plate.png",
        "cutouts": [{"name": "sign", "prompt": {"box": [394, 294, 646, 566]}}],
        "fill": [{"region": "sign", "with": "paper"}]}
tmp = tempfile.mkdtemp()
try:
    # 1. exact manifest, crops, padding, clean plate; the result passes check-layers; fleck dropped
    deck, art = deck_with(tmp, SPEC)
    plate = Image.open(art / "plate.png").convert("RGB")
    fake = Fake([mask("rect", extra=[(520, 640, 524, 644)])])   # a 4x4 fleck below the rect
    res = etch.etch(deck, "s1", fake)
    c = res["cutouts"][0]
    check((c["x"], c["y"], c["w"], c["h"]) == (396, 296, 249, 269), f"crop is alpha box plus 4 px: {c}")
    check(c["prompt_box"] == [394, 294, 646, 566], "prompt_box is kept in the manifest")
    check(fake.jobs == [{"kind": "box", "model": "sam2", "box": [394, 294, 646, 566]}], f"box job to sam2: {fake.jobs}")
    cut = Image.open(art / "sign.png")
    check(cut.mode == "RGBA" and cut.size == (249, 269), "cut-out is RGBA at the manifest size")
    a = cut.getchannel("A")
    check(sum(a.histogram()[1:255]) == 0, "alpha is hard")
    check(a.getbbox() == (4, 4, 245, 265), f"4 px of transparent padding: {a.getbbox()}")
    check(a.getpixel((100, 268)) == 0 and cut.getpixel((50, 50))[:3] == plate.getpixel((446, 346)),
          "the cut-out takes the plate's own pixels")
    clean = Image.open(art / "clean.png")
    check(clean.size == (1920, 1080), "clean plate is 1920x1080")
    check(Image.composite(plate, clean, mask("rect")).tobytes() == plate.tobytes(), "clean equals plate outside the hole")
    mid = clean.getpixel((520, 430))
    check(all(abs(m - p) <= 4 for m, p in zip(mid, PAPER)), f"the paper fill matches the paper: {mid}")
    man = json.loads((art / "cutouts.json").read_text())
    check(man["plate"] == {"file": "plate.png", "sha256": hashlib.sha256((art / "plate.png").read_bytes()).hexdigest(), "w": 1920, "h": 1080}, "plate entry")
    check(man["clean"]["sha256"] == hashlib.sha256((art / "clean.png").read_bytes()).hexdigest(), "clean sha")
    check(man["cutouts"][0]["sha256"] == hashlib.sha256((art / "sign.png").read_bytes()).hexdigest(), "cut-out sha")
    audit = check_layers.check_deck(deck)
    check(audit["ok"], f"the result passes check-layers: {audit['slides']}")
    mk = etch.markup("s1", man)
    check('src="art/s1/clean.png"' in mk and "left:396px; top:296px; width:249px; height:269px" in mk, "markup places the cut-out")

    # 2. a 2720 plate is refused, naming final; nothing is written
    deck2, art2 = deck_with(tmp + "/b", SPEC, make=lambda p: Image.new("RGB", (2720, 1530), PAPER).save(p))
    try:
        etch.etch(deck2, "s1", Fake([mask("rect")])); check(False, "a 2720 plate must be refused")
    except etch.EtchError as e:
        check("2720x1530" in str(e) and "final" in str(e), f"refusal names final: {e}")
    check(not (art2 / "cutouts.json").exists(), "a refused plate writes nothing")

    # 3. the fill is never guessed
    deck3, _ = deck_with(tmp + "/c", {**SPEC, "fill": []})
    try:
        etch.etch(deck3, "s1", Fake([mask("rect")])); check(False, "missing fill must be refused")
    except etch.EtchError as e:
        check("sign" in str(e) and "fill" in str(e), "a cut-out with no fill entry is refused")

    # 4. a layer hint: its opaque box (+6) is the prompt box, birefnet by default, the pixels stay the plate's
    def layer_png(p):
        im = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
        ImageDraw.Draw(im).rectangle((1200, 500, 1399, 699), fill=(255, 0, 255, 255))   # magenta: must never reach the cut-out
        im.save(p)
    spec4 = {"cutouts": [{"name": "disc", "prompt": {"layer": "disc-hint.png"}}], "fill": [{"region": "disc", "with": "paper"}]}
    deck4, art4 = deck_with(tmp + "/d", spec4, extra={"disc-hint.png": layer_png})
    fake4 = Fake([mask("disc")])
    res4 = etch.etch(deck4, "s1", fake4)
    check(fake4.jobs[0]["model"] == "birefnet" and fake4.jobs[0]["kind"] == "layer" and fake4.jobs[0]["box"] == [1200, 500, 1400, 700], f"layer job: {fake4.jobs}")
    check(res4["cutouts"][0]["prompt_box"] == [1194, 494, 1406, 706], "layer hint box plus 6 px margin")
    px = Image.open(art4 / "disc.png").convert("RGBA").getpixel((100, 100))
    check(px[:3] != (255, 0, 255), "a split layer is a hint, never the pixels")

    # 5. a split background fills the hole; a mask edit pastes exactly inside the alpha
    def bg_png(p): Image.new("RGB", (1920, 1080), (10, 200, 10)).save(p)
    spec5 = {"cutouts": [{"name": "sign", "prompt": {"box": [394, 294, 646, 566]}}, {"name": "disc", "prompt": {"point": [1300, 600]}}],
             "fill": [{"region": "sign", "with": {"layer": "bg.png"}}, {"region": "disc", "with": {"mask_edit": "fill the hole"}}]}
    deck5, art5 = deck_with(tmp + "/e", spec5, extra={"bg.png": bg_png})
    seen = {}
    def editor(img, m, prompt):
        seen.update(prompt=prompt, mask_box=m.getbbox(), size=img.size)
        out = Image.new("RGB", (1920, 1080), (250, 0, 0)); return out   # changes everything, outside the mask too
    fake5 = Fake([mask("rect"), mask("disc")])
    etch.etch(deck5, "s1", fake5, editor)
    cl = Image.open(art5 / "clean.png").convert("RGB"); pl = Image.open(art5 / "plate.png").convert("RGB")
    check(cl.getpixel((520, 430)) == (10, 200, 10), "split background pasted in the sign's hole")
    check(cl.getpixel((1300, 600)) == (250, 0, 0), "mask edit pasted inside the alpha")
    check(cl.getpixel((1200 - 3, 600)) == pl.getpixel((1200 - 3, 600)), "nothing pasted outside the alpha")
    check(seen["mask_box"] == (1194, 494, 1407, 707) and seen["prompt"] == "fill the hole", f"the edit saw a mask grown 6 px: {seen}")
    check(fake5.jobs[1] == {"kind": "point", "model": "sam2", "point": [1300, 600]}, "point job")
    check(check_layers.check_deck(deck5)["ok"], "mask-edit result passes check-layers")

    # 6. gen_editor: reserve, call, reconcile with the task id; a cap that cannot hold refuses without calling
    gen = Path(tmp) / "generate.py"
    gen.write_text('import sys, io\nfrom PIL import Image\n'
                   'a = sys.argv\nout = a[a.index("--out") + 1]\nassert "--mask" in a and "--task-log" in a\n'
                   'print("task tk1 submitted", file=sys.stderr)\n'
                   'print(\'usage: {"cost": {"usd": 0.054}}\', file=sys.stderr)\n'
                   'Image.new("RGB", (1920, 1080), (1, 2, 3)).save(out, "JPEG")\n')   # JPEG bytes under a .png name
    ledger = deck5 / "art" / "tasks.jsonl"
    ed = etch.gen_editor(deck5, gen, ledger, 1.0)
    got = ed(Image.new("RGB", (1920, 1080)), Image.new("L", (1920, 1080), 255), "p")
    check(got.size == (1920, 1080), "a JPEG under .png is decoded by content")
    rows = [json.loads(l) for l in ledger.read_text().splitlines()]
    rec = [r for r in rows if r.get("event") == "reconcile"]
    check(rec and rec[0]["cost"] == 0.054 and rec[0]["task_ids"] == ["tk1"], f"reconciled with the task id: {rows}")
    check(abs(spend_ledger.read_spend(ledger) - 0.054) < 1e-9, "ledger spend is the billed cost")
    low = etch.gen_editor(deck5, gen, ledger, 0.10)
    before = ledger.read_text()
    try:
        low(Image.new("RGB", (1920, 1080)), Image.new("L", (1920, 1080), 255), "p"); check(False, "cap must refuse")
    except etch.EtchError as e:
        check("cap" in str(e), "an edit that could pass the cap is refused")
    check(ledger.read_text() == before, "a refused edit writes nothing")

    # 7. --setup: idempotent, verifies each sha256, removes a bad download
    data = Path(tmp) / "data"
    files = {"a.bin": b"alpha", "b.bin": b"beta"}
    pins = [("r/x", "rev1", "m", n, hashlib.sha256(b).hexdigest()) for n, b in files.items()]
    calls = []
    def dl(repo, rev, name, dest):
        calls.append(name); Path(dest).mkdir(parents=True, exist_ok=True); (Path(dest) / name).write_bytes(files[name])
    check(etch_models.setup(data, dl, pins=pins, venv_ok=True) == ["m/a.bin", "m/b.bin"], "first run downloads both")
    check(etch_models.setup(data, dl, pins=pins, venv_ok=True) == [] and calls == ["a.bin", "b.bin"], "second run downloads nothing")
    (data / "models" / "m" / "b.bin").write_bytes(b"tampered")
    check(etch_models.missing_models(data / "models", pins) == ["m/b.bin"], "a wrong sha256 counts as missing")
    check(etch_models.setup(data, dl, pins=pins, venv_ok=True) == ["m/b.bin"], "a wrong file is fetched again")
    try:
        etch_models.setup(Path(tmp) / "data2", lambda r, v, n, d: (Path(d).mkdir(parents=True, exist_ok=True), (Path(d) / n).write_bytes(b"junk")), pins=pins, venv_ok=True)
        check(False, "a bad download must stop")
    except SystemExit as e:
        check("sha256" in str(e) and not (Path(tmp) / "data2" / "models" / "m" / "a.bin").exists(), "a bad download is removed and named")
    check(len({p[3] + p[2] for p in etch_models.PINS}) == 9 and all(len(p[4]) == 64 for p in etch_models.PINS), "nine pinned files with sha256")

    # 7b. a clean install downloads under the etch interpreter, never the calling one
    ran = []
    class _R: returncode = 0
    try:
        etch_models.setup(Path(tmp) / "data3", None, run=lambda c, **k: (ran.append(c), _R())[1], pins=pins[:1], venv_ok=True)
    except SystemExit:
        pass   # the stub writes no file, so the sha256 check stops it after the call under test
    check(ran and ran[0][0] == str(etch_models.etch_python(Path(tmp) / "data3")), f"download runs under the etch python: {ran}")

    class _R2:
        def __init__(self, rc): self.returncode = rc

    # 7c. a cut-out name that matches an input filename stem is refused, case-insensitively
    for nm, extra_spec in (("Plate2", {"plate": "plate2.png"}), ("Hint", None), ("FILL1", None)):
        sp = {"cutouts": [{"name": nm, "prompt": {"layer": "hint.png"}}],
              "fill": [{"region": nm, "with": {"layer": "fill1.png"}}]}
        if extra_spec: sp.update(extra_spec)
        mk = lambda p: make_plate(p)
        d2, a2 = deck_with(tmp, sp, extra={"hint.png": mk, "fill1.png": mk}, name="clash" + nm, plate=sp.get("plate", "plate.png"))
        try:
            etch.etch(d2, "clash" + nm, Fake([])); check(False, f"{nm} must be refused")
        except etch.EtchError as e:
            check("input" in str(e), f"{nm} refused with a clear error: {e}")
        check((a2 / "hint.png").is_file() and (a2 / "fill1.png").is_file(), "inputs untouched")

    # 7d. output names collide case-insensitively with reserved outputs and each other
    for i, names in enumerate((["Clean"], ["Sign", "sign"], ["CUTOUTS"])):
        sp = {"cutouts": [{"name": n, "prompt": {"box": [394, 294, 646, 566]}} for n in names],
              "fill": [{"region": n, "with": "paper"} for n in names]}
        d7, a7 = deck_with(tmp, sp, name=f"case{i}")
        try:
            etch.etch(d7, f"case{i}", Fake([])); check(False, f"{names} must be refused")
        except etch.EtchError as e:
            check("name" in str(e), f"{names} refused: {e}")
        check(not (a7 / "cutouts.json").exists(), "a refused name writes nothing")

    # 7e. a bad layer fill is refused before any paid mask edit
    sp = {"cutouts": [{"name": "sign", "prompt": {"box": [394, 294, 646, 566]}},
                      {"name": "disc", "prompt": {"box": [1194, 494, 1406, 706]}}],
          "fill": [{"region": "sign", "with": {"mask_edit": "paper"}}, {"region": "disc", "with": {"layer": "bg.png"}}]}
    d7, a7 = deck_with(tmp, sp, name="prepaid", extra={"bg.png": lambda p: Image.new("RGBA", (100, 100)).save(p)})
    paid = []
    try:
        etch.etch(d7, "prepaid", Fake([mask("rect"), mask("disc")]), editor=lambda *a: paid.append(a))
        check(False, "a bad layer fill must be refused")
    except etch.EtchError as e:
        check("100x100" in str(e), f"bad layer refused: {e}")
    check(not paid, "no paid edit ran before the refusal")

    # 7g. round 3: an edit at the same 16:9 aspect is resized to the plate; any other size is refused
    sp = {"cutouts": [{"name": "sign", "prompt": {"box": [394, 294, 646, 566]}}],
          "fill": [{"region": "sign", "with": {"mask_edit": "fill"}}]}
    d9, a9 = deck_with(tmp, sp, name="resize")
    big = lambda img, m, pr: Image.new("RGB", (2720, 1530), (10, 200, 10))
    res9 = etch.etch(d9, "resize", Fake([mask("rect")]), editor=big)
    c9 = Image.open(a9 / "clean.png")
    check(c9.size == (1920, 1080) and c9.getpixel((520, 430))[1] > 150, "a 2720x1530 edit is resized into the plate")
    check(c9.getpixel((100, 100))[:3] == Image.open(a9 / "plate.png").convert("RGB").getpixel((100, 100)), "plate pixels outside the alpha stay")
    for bad in ((1000, 1000), (2720, 1531)):
        try:
            etch.etch(d9, "resize", Fake([mask("rect")]), editor=lambda i, m, pr, b=bad: Image.new("RGB", b))
            check(False, f"edit size {bad} must be refused")
        except etch.EtchError as e:
            check(f"{bad[0]}x{bad[1]}" in str(e), f"edit size {bad} refused: {e}")

    # 7h. round 3: a source that is a fixed or cut-out output is refused before inference, any case
    for i, (plate_name, extra_fill) in enumerate((("clean.png", "bg.png"), ("CLEAN.png", "bg.png"), ("plate.png", "SIGN.png"),
                                                  ("plate.png", "Clean.PNG"), ("plate.png", "cutouts.json"))):
        spx = {"plate": plate_name, "cutouts": [{"name": "sign", "prompt": {"box": [394, 294, 646, 566]}}],
               "fill": [{"region": "sign", "with": {"layer": extra_fill}}]}
        dx, ax = deck_with(tmp, spx, name=f"coll{i}", plate=plate_name,
                           extra={extra_fill: lambda p: Image.new("RGBA", (1920, 1080), (1, 2, 3, 255)).save(p, "PNG")})
        ran = []
        try:
            etch.etch(dx, f"coll{i}", lambda pl, jobs: ran.append(1) or [mask("rect")])
            check(False, f"{plate_name}/{extra_fill} must be refused")
        except etch.EtchError as e:
            check("overwrite" in str(e), f"{plate_name}/{extra_fill} refused: {e}")
        check(not ran, "refused before inference")

    # 7i. round 3: a paper fill that cannot work is refused before a paid edit
    sp = {"cutouts": [{"name": "sign", "prompt": {"box": [394, 294, 646, 566]}},
                      {"name": "disc", "prompt": {"box": [1194, 494, 1406, 706]}}],
          "fill": [{"region": "sign", "with": {"mask_edit": "x"}}, {"region": "disc", "with": "paper"}]}
    di, ai = deck_with(tmp, sp, name="nopaper", make=lambda p: Image.new("RGB", (1920, 1080), (30, 30, 30)).save(p))
    paid = []
    try:
        etch.etch(di, "nopaper", Fake([mask("rect"), mask("disc")]), editor=lambda *a: paid.append(a))
        check(False, "a paper fill with no paper must be refused")
    except etch.EtchError as e:
        check("paper" in str(e), f"no-paper refused: {e}")
    check(not paid, "no paid edit ran before the paper refusal")

    # 7f. an interrupted venv (bin/python, imports fail) is not complete
    d8 = Path(tmp) / "data4"; (d8 / "etch-venv" / "bin").mkdir(parents=True); etch_models.etch_python(d8).write_text("")
    check(not etch_models.venv_complete(d8, lambda c, **k: _R2(1)), "a venv that fails its imports is rebuilt")
    check(etch_models.venv_complete(d8, lambda c, **k: _R2(0)), "a venv that imports is complete")

    # 8. a normal run with no models refuses and names --setup; it never touches the network
    env = dict(os.environ, XDG_DATA_HOME=str(Path(tmp) / "nodata"))
    r = subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "etch", str(deck), "s1"], capture_output=True, text=True, env=env)
    check(r.returncode == 1 and "--setup" in r.stderr, f"missing weights refuse and name --setup: {r.returncode} {r.stderr[-200:]}")
    r = subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "etch"], capture_output=True, text=True, env=env)
    check(r.returncode == 2, "no arguments is a usage error")
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print("FAILED" if failures else "ok")
sys.exit(1 if failures else 0)
