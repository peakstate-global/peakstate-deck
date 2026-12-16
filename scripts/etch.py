"""`bin/deck etch <deck> <id>`: a plate and its prompts become a clean plate and deep-etched cut-outs (SPEC S7).

Needs Pillow only, so it runs in the exporter venv. The models (SAM 2.1, BiRefNet) run in a worker
under the etch venv: `model_backend` starts it. Tests pass a fake backend and a fake editor.
Mask edits go through the deck's spend ledger (scripts/spend_ledger.py) and gen-image.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from array import array
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_layers  # noqa: E402
import etch_models  # noqa: E402

CANVAS = (1920, 1080)
PAD = 4            # transparent px round each cut-out (SPEC S7)
MARGIN = 6         # a layer hint's opaque box grows this much to become the box prompt (spike)
MASK_GROW = 6      # the mask sent to the edit model; the paste still uses the exact alpha
PAPER_REACH = 84   # px of paper looked at round a hole (colour then grows inward over a large hole)
DOWN = 4           # the paper fill is computed at 1/4 size
MODELS = ("sam2", "birefnet")
DEFAULT_MODEL = {"box": "sam2", "point": "sam2", "layer": "birefnet"}
EDIT_WORST_USD = 0.15   # per mask edit; billed was US$0.054 in the spike
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
CAUTION = ("Look at {clean} before you use it: a generated background can carry made-up text, and a "
           "paper fill can leave a smear. check-layers cannot see ink left on the clean plate.")


class EtchError(Exception):
    """A refusal the author can act on. The message says what to change."""


# -- etch.json ---------------------------------------------------------------

def _box(v, what) -> list[int]:
    ok = (isinstance(v, list) and len(v) == 4 and all(isinstance(n, int) and not isinstance(n, bool) for n in v))
    if not ok:
        raise EtchError(f"{what}: a box is four whole numbers [x0, y0, x1, y1] in plate pixels")
    x0, y0, x1, y1 = v
    if not (0 <= x0 < x1 <= CANVAS[0] and 0 <= y0 < y1 <= CANVAS[1]):
        raise EtchError(f"{what}: the box {v} is not inside the {CANVAS[0]}x{CANVAS[1]} plate")
    return v


def _inside(art: Path, name, what) -> Path:
    if not isinstance(name, str) or not name or Path(name).is_absolute() or ".." in Path(name).parts:
        raise EtchError(f"{what}: a file name inside art/<id>/ is needed")
    f = art / name
    if not f.is_file():
        raise EtchError(f"{what}: no file {name} in {art}")
    return f


def opaque_box(img: Image.Image):
    return img.getchannel("A").point(lambda v: 255 if v >= check_layers.ALPHA_THR else 0).getbbox()


def load_spec(art: Path) -> dict:
    f = art / "etch.json"
    if not f.is_file():
        raise EtchError(f"no {f}. Write it first: SPEC S7 / slides/README.md, 'etch.json'.")
    try:
        raw = json.loads(f.read_text())
    except ValueError:
        raise EtchError(f"{f.name} is not valid JSON") from None
    if not isinstance(raw, dict) or not isinstance(raw.get("cutouts"), list) or not raw["cutouts"]:
        raise EtchError("etch.json needs a non-empty \"cutouts\" list")
    plate = raw.get("plate", "plate.png")
    plate_file = _inside(art, plate, "plate")
    cuts, seen = [], set()
    for i, c in enumerate(raw["cutouts"]):
        what = f"cutouts[{i}]"
        if not isinstance(c, dict):
            raise EtchError(f"{what}: an object is needed")
        name = c.get("name")
        if not isinstance(name, str) or not NAME_RE.match(name) or name.lower() in ("clean", "cutouts") \
                or name == Path(plate).stem or name.lower() in seen:
            raise EtchError(f"{what}: \"name\" must be a unique file-safe name (letters, digits, - and _), "
                            "not clean, cutouts or the plate's own name")
        seen.add(name.lower())
        what = f"cut-out {name}"
        p = c.get("prompt")
        if not isinstance(p, dict) or len(p) != 1 or next(iter(p)) not in DEFAULT_MODEL:
            raise EtchError(f"{what}: \"prompt\" is exactly one of {{\"box\": [...]}}, {{\"point\": [x, y]}}, "
                            "{\"layer\": \"file.png\"}")
        kind = next(iter(p))
        model = c.get("model", DEFAULT_MODEL[kind])
        if model not in MODELS:
            raise EtchError(f"{what}: \"model\" is one of {', '.join(MODELS)}")
        cut = {"name": name, "kind": kind, "model": model}
        if kind == "box":
            cut["box"] = cut["prompt_box"] = _box(p["box"], what)
        elif kind == "point":
            pt = p["point"]
            if model != "sam2":
                raise EtchError(f"{what}: a point prompt works with sam2 only")
            if not (isinstance(pt, list) and len(pt) == 2 and all(isinstance(n, int) for n in pt)
                    and 0 <= pt[0] < CANVAS[0] and 0 <= pt[1] < CANVAS[1]):
                raise EtchError(f"{what}: a point is two whole numbers [x, y] inside the plate")
            cut["point"] = pt
        else:
            lf = _inside(art, p["layer"], what)
            with Image.open(lf) as im:
                im = im.convert("RGBA")
            b = opaque_box(im) if im.size == CANVAS else None
            if b is None:
                raise EtchError(f"{what}: the split layer must be {CANVAS[0]}x{CANVAS[1]} with an opaque part")
            cut["box"] = list(b)   # the hint: its opaque box, never its pixels
            cut["prompt_box"] = [max(b[0] - MARGIN, 0), max(b[1] - MARGIN, 0),
                                 min(b[2] + MARGIN, CANVAS[0]), min(b[3] + MARGIN, CANVAS[1])]
            if model == "sam2":
                cut["box"] = cut["prompt_box"]
        cuts.append(cut)
    fills = {}
    inputs = {Path(plate).stem.lower()}
    for c, raw_c in zip(cuts, raw["cutouts"]):
        if c["kind"] == "layer":
            inputs.add(Path(raw_c["prompt"]["layer"]).stem.lower())
    for f_ in raw.get("fill", []):
        w_ = f_.get("with") if isinstance(f_, dict) else None
        if isinstance(w_, dict) and isinstance(w_.get("layer"), str):
            inputs.add(Path(w_["layer"]).stem.lower())
    outs = {"clean.png", "cutouts.json"} | {c["name"].lower() + ".png" for c in cuts}
    srcs = [plate] + [r_["prompt"]["layer"] for r_ in raw["cutouts"] if r_["prompt"].get("layer")]
    srcs += [f_["with"]["layer"] for f_ in raw.get("fill", [])
             if isinstance(f_, dict) and isinstance(f_.get("with"), dict) and isinstance(f_["with"].get("layer"), str)]
    for src in srcs:
        if os.path.normpath(src).lower() in outs:
            raise EtchError(f"the input file {src} has the name of an output the etch would overwrite "
                            "(clean.png, cutouts.json or a cut-out). Rename the source.")
    for c in cuts:
        if c["name"].lower() in inputs:
            raise EtchError(f"cut-out {c['name']}: its output file would overwrite an input of the same name "
                            "(the plate, a prompt layer or a fill layer). Rename the cut-out.")
    for f_ in raw.get("fill", []):
        if not isinstance(f_, dict) or f_.get("region") not in {c["name"] for c in cuts}:
            raise EtchError(f"fill entry {f_!r}: \"region\" must name a cut-out")
        w = f_.get("with")
        ok = w == "paper" or (isinstance(w, dict) and len(w) == 1 and isinstance(next(iter(w.values())), str)
                              and next(iter(w)) in ("layer", "mask_edit"))
        if not ok:
            raise EtchError(f"fill for {f_['region']}: \"with\" is \"paper\", {{\"layer\": file}} or "
                            "{\"mask_edit\": prompt}")
        if f_["region"] in fills:
            raise EtchError(f"fill for {f_['region']} is given twice")
        if isinstance(w, dict) and "layer" in w:
            _inside(art, w["layer"], f"fill for {f_['region']}")
        fills[f_["region"]] = w
    for c in cuts:
        if c["name"] not in fills:
            raise EtchError(f"cut-out {c['name']} has no entry in \"fill\". Say how to fill its hole: "
                            "\"paper\", {\"layer\": ...} or {\"mask_edit\": ...}. The tool never guesses.")
    return {"plate": plate, "plate_file": plate_file, "cutouts": cuts, "fill": fills}


# -- masks -------------------------------------------------------------------

def hard(mask: Image.Image) -> Image.Image:
    return mask.convert("L").point(lambda v: 255 if v >= check_layers.ALPHA_THR else 0)


def drop_flecks(mask: Image.Image) -> Image.Image:
    """Merge parts closer than 14 px, drop any cluster under 0.5% of the largest (the S9 fleck rule)."""
    clusters = check_layers.find_clusters(mask)
    if not clusters:
        return mask
    big = max(n for n, _, _ in clusters)
    px = bytearray(mask.tobytes())
    for n, _bb, pix in clusters:
        if n < check_layers.ISLAND_REL * big:
            for i in pix:
                px[i] = 0
    return Image.frombytes("L", mask.size, bytes(px))


# -- the clean plate -----------------------------------------------------------

def _paper_like(rgb: Image.Image) -> Image.Image:
    """255 where a pixel looks like paper: bright and nearly grey (the spike's rule)."""
    r, g, b = rgb.split()
    lum = Image.merge("RGB", (r, g, b)).convert("L")
    hi = ImageChops.lighter(ImageChops.lighter(r, g), b)
    lo = ImageChops.darker(ImageChops.darker(r, g), b)
    bright = lum.point(lambda v: 255 if v > 200 else 0)
    grey = ImageChops.subtract(hi, lo).point(lambda v: 255 if v < 40 else 0)
    return ImageChops.multiply(bright, grey)


def paper_fill(clean: Image.Image, plate: Image.Image, cut: Image.Image, others: Image.Image) -> None:
    """Paint `cut` on `clean` with the plate's own paper: colour grows inward from the paper round the hole
    (outside every cut-out) at 1/4 size, then the plate's own grain is added back from clear paper
    elsewhere in the same window."""
    box = cut.getbbox()
    if box is None:
        return
    r = PAPER_REACH
    win = (max(box[0] - r, 0), max(box[1] - r, 0), min(box[2] + r, plate.width), min(box[3] + r, plate.height))
    src, cutw, oth = plate.crop(win), cut.crop(win), others.crop(win)
    paper = ImageChops.multiply(_paper_like(src), ImageChops.invert(oth))
    w, h = src.size
    sw, sh = max(w // DOWN, 1), max(h // DOWN, 1)
    sig = ImageFilter.GaussianBlur(3)
    frac = paper.resize((sw, sh), Image.BOX).tobytes()   # share of each small pixel that is paper
    black = Image.new("L", (w, h), 0)
    nums = [Image.composite(c, black, paper).resize((sw, sh), Image.BOX).tobytes() for c in src.split()]
    wt = Image.frombytes("L", (sw, sh), bytes(255 if f >= 128 else 0 for f in frac))   # 255 where a pixel holds paper
    chans = [Image.frombytes("L", (sw, sh), bytes(min(255, (n[i] * 255 + frac[i] // 2) // frac[i]) if frac[i] >= 128 else 0
                                                    for i in range(sw * sh))) for n in nums]
    need = cutw.resize((sw, sh), Image.BOX).point(lambda v: 255 if v else 0).tobytes()
    wb = bytearray(wt.tobytes())
    vals = [bytearray(c.tobytes()) for c in chans]
    while any(need[i] and not wb[i] for i in range(sw * sh)):
        den = Image.frombytes("L", (sw, sh), bytes(wb)).filter(sig).tobytes()
        nums = [Image.frombytes("L", (sw, sh), bytes(v)).filter(sig).tobytes() for v in vals]
        grown = [i for i in range(sw * sh) if not wb[i] and den[i] >= 96]
        if not grown:
            raise EtchError("there is no clear paper near one cut-out, so a paper fill has nothing to sample. "
                            "Fill it with a split layer or a mask edit.")
        for i in grown:
            for v, n in zip(vals, nums):
                v[i] = min(255, (n[i] * 255 + den[i] // 2) // den[i])
            wb[i] = 255
    chans = [Image.frombytes("L", (sw, sh), bytes(v)) for v in vals]
    fill = Image.merge("RGB", [c.resize((w, h), Image.BILINEAR) for c in chans])
    # The plate's own grain: high-pass of the window, moved to another spot, kept only where it came from paper.
    hp = ImageChops.subtract(src, src.filter(ImageFilter.GaussianBlur(3)), 1.0, 128)
    dx, dy = w // 3 + 7, h // 3 + 5
    hp = ImageChops.offset(hp, dx, dy)
    gate = ImageChops.offset(paper, dx, dy).filter(ImageFilter.GaussianBlur(2))
    hp = Image.composite(hp, Image.new("RGB", hp.size, (128, 128, 128)), gate)
    fill = ImageChops.add(fill, hp, 1.0, -128)
    clean.paste(fill, win[:2], cutw)


def layer_fill(art: Path, how: dict, name: str, m: Image.Image, size) -> Image.Image:
    """The split background for one cut-out, refused when its size or alpha coverage is wrong."""
    with Image.open(art / how["layer"]) as im:
        bg = im.convert("RGBA")
    if bg.size != size:
        raise EtchError(f"fill for {name}: the split background is {bg.width}x{bg.height}, "
                        f"not {size[0]}x{size[1]}")
    covered = ImageChops.multiply(m, bg.getchannel("A").point(lambda v: 0 if v >= check_layers.ALPHA_THR else 255))
    if covered.getbbox():
        raise EtchError(f"fill for {name}: the split background has a hole where {name} was cut")
    return bg.convert("RGB")


def clean_plate(plate, masks, cuts, fills, art, editor) -> Image.Image:
    """The plate with every mask painted out, each filled as etch.json says."""
    clean = plate.copy().convert("RGB")
    union = Image.new("L", plate.size, 0)
    for m in masks.values():
        union = ImageChops.lighter(union, m)
    for c in cuts:
        m, how = masks[c["name"]], fills[c["name"]]
        if how == "paper":
            paper_fill(clean, plate, m, union)
        elif "layer" in how:
            clean.paste(layer_fill(art, how, c["name"], m, plate.size), (0, 0), m)
        else:
            grown = m.filter(ImageFilter.MaxFilter(2 * MASK_GROW + 1))
            edited = editor(clean, grown, how["mask_edit"])
            if edited.size != plate.size and edited.width * plate.height == edited.height * plate.width:
                edited = edited.resize(plate.size, Image.LANCZOS)   # same 16:9 aspect: a fill source, not a cut
            if edited.size != plate.size:
                raise EtchError(f"the mask edit for {c['name']} came back {edited.width}x{edited.height}, "
                                f"not {plate.width}x{plate.height}")
            clean.paste(edited.convert("RGB"), (0, 0), m)   # exactly inside the alpha, never a grown margin
    return clean


# -- the paid mask edit ----------------------------------------------------------

def gen_editor(deck: Path, gen: Path, ledger: Path, cap: float, quality: str = "2K"):
    """editor(image, mask, prompt) -> Image: one gen-image --mask call, reserved on the ledger first."""
    import spend_ledger

    def edit(image: Image.Image, mask: Image.Image, prompt: str) -> Image.Image:
        if not gen.is_file():
            raise EtchError(f"The gen-image companion skill is not installed (no {gen}). Install it as "
                            "reference/setup.md says, or set DECK_GEN_IMAGE to its folder.")
        try:
            rid = spend_ledger.reserve(ledger, cap, 1, EDIT_WORST_USD)
        except spend_ledger.CapExceeded as e:
            raise EtchError(f"the mask edit could cost up to US${EDIT_WORST_USD:.2f} and would pass the "
                            f"US${cap:.2f} cap, so it was not called ({e})") from None
        except spend_ledger.LedgerError as e:
            raise EtchError(f"the spend ledger cannot be trusted: {e}") from None
        task, cost, result = None, None, None
        stage = Path(tempfile.mkdtemp(prefix=".etch-", dir=deck))
        try:
            image.save(stage / "in.png")
            mask.save(stage / "mask.png")
            cmd = [sys.executable, str(gen), "--model", "nb3", "--quality", quality, "--size", "16:9",
                   "--ref", str(stage / "in.png"), "--mask", str(stage / "mask.png"), "--prompt", prompt,
                   "--out", str(stage / "edit.png"), "--task-log", str(ledger)]
            print("Asking Nano Banana 3 to fill the hole (one mask edit, about US$0.05)...", file=sys.stderr)
            r = subprocess.run(cmd, capture_output=True, text=True)
            sys.stderr.write(r.stderr)
            task, cost = gen_cost(r.stderr)
            if r.returncode:
                tail = (r.stderr.strip().splitlines() or [""])[-1][:300]
                raise EtchError(f"gen-image failed (exit {r.returncode}): {tail}")
            with Image.open(stage / "edit.png") as im:   # decode by content: the file can hold JPEG bytes
                result = im.convert("RGB")
            return result
        finally:
            spend_ledger.reconcile(ledger, rid, cost, task_ids=[task] if task else [])
            shutil.rmtree(stage, ignore_errors=True)
    return edit


def gen_cost(stderr: str):
    task = re.search(r"task (\S+) submitted", stderr)
    usage = re.search(r"^usage: (.*)$", stderr, re.M)
    try:
        cost = json.loads(usage[1])["cost"]["usd"] if usage else None
    except (ValueError, KeyError, TypeError):
        cost = None
    return (task[1] if task else None), cost


# -- the model worker -------------------------------------------------------------

def model_backend(data: Path):
    """backend(plate_path, jobs) -> [mask]: runs scripts/etch_worker.py under the etch venv, offline."""
    def run(plate_path: Path, jobs: list[dict]) -> list[Image.Image]:
        py = etch_models.etch_python(data)
        if not py.exists() or etch_models.missing_models(data / "models"):
            raise EtchError("the etch models are not set up. Run: bin/deck etch --setup")
        out = Path(tempfile.mkdtemp(prefix="etch-masks-"))
        try:
            job = out / "jobs.json"
            job.write_text(json.dumps({"plate": str(plate_path), "jobs": jobs, "models": str(data / "models"),
                                       "out": str(out)}))
            env = dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", PYTORCH_ENABLE_MPS_FALLBACK="1")
            r = subprocess.run([str(py), str(Path(__file__).with_name("etch_worker.py")), str(job)], env=env,
                               capture_output=True, text=True)
            if r.returncode:
                raise EtchError(f"the model worker failed (exit {r.returncode}):\n{r.stderr[-1500:]}")
            sys.stderr.write("".join(l + "\n" for l in r.stdout.splitlines() if l.startswith("etch:")))
            return [Image.open(out / f"mask-{i}.png").convert("L") for i in range(len(jobs))]
        finally:
            shutil.rmtree(out, ignore_errors=True)
    return run


# -- the run -----------------------------------------------------------------------

def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def etch(deck: Path, slide: str, backend, editor=None) -> dict:
    """Etch art/<slide>/. Writes clean.png, <name>.png and cutouts.json; returns the manifest."""
    art = deck / "art" / slide
    spec = load_spec(art)
    with Image.open(spec["plate_file"]) as im:
        plate = im.convert("RGB")
    if plate.size != CANVAS:
        raise EtchError(f"the plate is {plate.width}x{plate.height}, not {CANVAS[0]}x{CANVAS[1]}. Make it with "
                        "`bin/deck final`, which draws at 1920x1080. The etch never resizes a plate.")
    if any("mask_edit" in w for w in spec["fill"].values() if isinstance(w, dict)) and editor is None:
        raise EtchError("a mask_edit fill needs an illustrated deck with a spend cap (deck.json)")
    jobs = [{k: c[k] for k in ("kind", "model", "box", "point") if k in c} for c in spec["cutouts"]]
    raw = backend(spec["plate_file"], jobs)
    if len(raw) != len(jobs):
        raise EtchError("the model backend returned the wrong number of masks")
    masks, cuts, crops = {}, spec["cutouts"], {}
    for c, m in zip(cuts, raw):
        m = hard(m)
        if m.size != CANVAS:
            raise EtchError(f"the model mask for {c['name']} is {m.width}x{m.height}, not the plate's size")
        m = drop_flecks(m)
        b = m.getbbox()
        if b is None:
            raise EtchError(f"the model found nothing to cut for {c['name']}. Check its prompt.")
        masks[c["name"]] = m
        crops[c["name"]] = (max(b[0] - PAD, 0), max(b[1] - PAD, 0), min(b[2] + PAD, CANVAS[0]), min(b[3] + PAD, CANVAS[1]))
    union = Image.new("L", plate.size, 0)
    for m in masks.values():
        union = ImageChops.lighter(union, m)
    for c in cuts:   # every free local check first, so a refusal never follows a paid mask edit
        how = spec["fill"][c["name"]]
        if isinstance(how, dict) and "layer" in how:
            layer_fill(art, how, c["name"], masks[c["name"]], plate.size)
        elif how == "paper":
            paper_fill(plate.copy(), plate, masks[c["name"]], union)   # a dry run on a copy
    clean = clean_plate(plate, masks, cuts, spec["fill"], art, editor)
    stage = Path(tempfile.mkdtemp(prefix=".etch-", dir=art))
    try:
        entries = []
        for c in cuts:
            rgba = plate.convert("RGBA")
            rgba.putalpha(masks[c["name"]])
            x0, y0, x1, y1 = crops[c["name"]]
            rgba.crop(crops[c["name"]]).save(stage / f"{c['name']}.png")
            e = {"name": c["name"], "x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0, "file": f"{c['name']}.png",
                 "sha256": sha(stage / f"{c['name']}.png")}
            if "prompt_box" in c:
                e["prompt_box"] = c["prompt_box"]
            entries.append(e)
        clean.save(stage / "clean.png")
        manifest = {"plate": {"file": spec["plate"], "sha256": sha(spec["plate_file"]), "w": CANVAS[0], "h": CANVAS[1]},
                    "clean": {"file": "clean.png", "sha256": sha(stage / "clean.png")}, "cutouts": entries}
        (stage / "cutouts.json").write_text(json.dumps(manifest, indent=2) + "\n")
        for f in stage.iterdir():
            os.replace(f, art / f.name)
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    return manifest


def markup(slide: str, manifest: dict) -> str:
    lines = ['<div class="mx-develop mx-scene" data-ambient>',
             f'  <img class="mx-plate" src="art/{slide}/clean.png" alt="">']
    for c in manifest["cutouts"]:
        lines.append(f'  <img class="mx-cut" src="art/{slide}/{c["file"]}" alt="" '
                     f'style="left:{c["x"]}px; top:{c["y"]}px; width:{c["w"]}px; height:{c["h"]}px">')
    lines.append("</div>")
    return "\n".join(lines)
