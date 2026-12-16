"""Concept images, contact sheets and final plates for an illustrated deck (SPEC S2, S4, S5).

Pillow plus the standard library. The house prompts are read from the deck's
Working/prompts.json snapshot and are never printed. Every gen-image call is reserved
on the spend ledger first (scripts/spend_ledger.py) and reconciled with its task id."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw

import spend_ledger

GEN_TIMEOUT = int(os.environ.get("DECK_GEN_TIMEOUT", "900"))
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
MODEL = "nb3"
WORST_USD = 0.15                 # per image, same constant bin/deck layers uses
PLATE = (1920, 1080)
FINAL_SIZE = (2720, 1530)        # what nb3 returns at 2K
COLS, CELL_W, CELL_H, LABEL_H, PER_SHEET = 3, 640, 360, 24, 15
PARALLEL = 4


class ConceptError(Exception):
    pass


def load_prompts(deck: Path) -> dict:
    p = deck / "Working" / "prompts.json"
    if not p.is_file():
        raise ConceptError("this deck has no Working/prompts.json. Add a prompts.json to the kit "
                           "(reference/prompts.example.json shows the shape) and run init again, "
                           "or copy one into the deck's Working folder.")
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except ValueError:
        raise ConceptError("Working/prompts.json is not valid JSON") from None
    if not isinstance(data, dict) or not isinstance(data.get("style"), str) or not data["style"].strip():
        raise ConceptError('Working/prompts.json needs a non-empty "style" string')
    chars = data.get("characters", {})
    if not isinstance(chars, dict) or not all(isinstance(v, str) for v in chars.values()):
        raise ConceptError('"characters" in Working/prompts.json must map names to strings')
    if "strip" in data and not isinstance(data["strip"], str):
        raise ConceptError('"strip" in Working/prompts.json must be a string')
    return data


def load_spec(path: Path, kind: str) -> list[dict]:
    """kind is 'concepts' or 'final'. Validates every row before any call."""
    try:
        rows = json.loads(Path(path).read_text(encoding="utf-8"))
    except OSError:
        raise ConceptError(f"cannot read the spec {path}") from None
    except ValueError:
        raise ConceptError(f"the spec {path} is not valid JSON") from None
    if not isinstance(rows, list) or not rows:
        raise ConceptError("the spec must be a JSON list with at least one row")
    seen = set()
    for i, r in enumerate(rows, 1):
        if not isinstance(r, dict):
            raise ConceptError(f"row {i} is not an object")
        rid = r.get("id")
        if not isinstance(rid, str) or not ID_RE.fullmatch(rid):
            raise ConceptError(f"row {i}: the id must match {ID_RE.pattern}")
        if rid in seen:
            raise ConceptError(f"the id {rid} appears twice")
        seen.add(rid)
        if kind == "concepts":
            if not isinstance(r.get("prompt"), str) or not r["prompt"].strip():
                raise ConceptError(f"{rid}: a concept needs a prompt")
        else:
            if r.get("fresh") is not None and not isinstance(r["fresh"], bool):
                raise ConceptError(f"{rid}: fresh must be true or false")
            if r.get("fresh"):
                if not isinstance(r.get("prompt"), str) or not r["prompt"].strip():
                    raise ConceptError(f"{rid}: a fresh row needs a prompt")
            elif "extra" in r and not isinstance(r["extra"], str):
                raise ConceptError(f"{rid}: extra must be a string")
    return rows


def expand(text: str, characters: dict, rid: str) -> str:
    def sub(m):
        if m[1] not in characters:
            raise ConceptError(f"{rid}: no character named {m[1]} in Working/prompts.json")
        return characters[m[1]]
    return re.sub(r"\{CHARACTER:([^}]*)\}", sub, text)


def cache_key(prompt: str, model: str, quality: str, ref_sha: str) -> str:
    """sha256 over prompt, model, quality and reference image: skip only on a match."""
    blob = json.dumps([prompt, model, quality, ref_sha], ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def file_sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest() if path else ""


def decodes(path: Path, size: tuple | None = None) -> bool:
    try:
        with Image.open(path) as im:
            im.load()
            return size is None or im.size == size
    except Exception:
        return False


def is_cached(out: Path, key: str, size=None) -> bool:
    side = out.with_suffix(".json")
    try:
        ok = json.loads(side.read_text())["key"] == key
    except (OSError, ValueError, KeyError, TypeError):
        return False
    return ok and decodes(out, size)


def gen_cost(stderr: str):
    task = re.search(r"task (\S+) submitted", stderr)
    usage = re.search(r"^usage: (.*)$", stderr, re.M)
    try:
        cost = json.loads(usage[1])["cost"]["usd"] if usage else None
    except (ValueError, KeyError, TypeError):
        cost = None
    return (task[1] if task else None), cost


def plan(deck: Path, rows: list[dict], kind: str, prompts: dict) -> list[dict]:
    """One job per row: expanded prompt, reference, output path, cache key. Refuses before any call."""
    jobs = []
    for r in rows:
        rid = r["id"]
        chars = prompts.get("characters", {})
        if kind == "concepts":
            prompt, ref, quality = prompts["style"] + " " + expand(r["prompt"], chars, rid), None, "1K"
            out = deck / "Working" / "concepts" / f"{rid}.png"
        else:
            quality, out = "2K", deck / "Working" / "final" / f"{rid}.png"
            if r.get("fresh"):
                prompt, ref = prompts["style"] + " " + expand(r["prompt"], chars, rid), None
            else:
                if not prompts.get("strip"):
                    raise ConceptError('Working/prompts.json has no "strip" prompt, which a redraw needs')
                ref = deck / "Working" / "concepts" / f"{rid}.png"
                if not decodes(ref):
                    raise ConceptError(f"{rid}: no concept image at Working/concepts/{rid}.png to redraw "
                                       "(draw it with concepts, or mark the row fresh with a prompt)")
                prompt = prompts["strip"] + " " + expand(r.get("extra", ""), chars, rid)
        jobs.append({"id": rid, "prompt": prompt, "ref": ref, "quality": quality, "out": out,
                     "key": cache_key(prompt, MODEL, quality, file_sha(ref) if ref else "")})
    return jobs


def draw_one(job: dict, gen: Path, ledger: Path, rid: str, stage_root: Path) -> str:
    """Call gen-image (reservation rid already taken) to a temp name, decode, then move into place.
    Returns '' or an error."""
    task, cost = None, None
    stage = Path(tempfile.mkdtemp(prefix=".concepts-", dir=stage_root))
    try:
        tmp = stage / "raw.png"
        cmd = [sys.executable, str(gen), "--model", MODEL, "--quality", job["quality"], "--size", "16:9",
               "--task-log", str(ledger), "--out", str(tmp)]
        if job["ref"]:
            cmd += ["--ref", str(job["ref"])]
        try:
            r = subprocess.run(cmd + ["--prompt", job["prompt"]], capture_output=True, text=True, timeout=GEN_TIMEOUT)
        except subprocess.TimeoutExpired as e:  # its repr carries the command, which holds the private prompt
            err = e.stderr.decode("utf-8", "replace") if isinstance(e.stderr, bytes) else (e.stderr or "")
            task = gen_cost(err)[0]            # billing is unknown, so cost stays None: the worst case holds
            return f"gen-image timed out after {GEN_TIMEOUT}s"
        task, cost = gen_cost(r.stderr)
        if r.returncode:
            return f"gen-image failed (exit {r.returncode}): " + (r.stderr.strip().splitlines() or [""])[-1][:200]
        try:
            with Image.open(tmp) as im:        # nb3 can return JPEG bytes under a .png name
                im = im.convert("RGB")
        except Exception:
            return "gen-image returned a file that does not decode"
        if job["quality"] == "2K" and im.size != FINAL_SIZE:
            return f"gen-image returned {im.width}x{im.height}, not {FINAL_SIZE[0]}x{FINAL_SIZE[1]}"
        fixed = stage / "ok.png"
        im.save(fixed)
        job["out"].parent.mkdir(parents=True, exist_ok=True)
        side = job["out"].with_suffix(".json")
        side.unlink(missing_ok=True)            # no stale sidecar beside a new image
        os.replace(fixed, job["out"])
        meta = stage / "meta.json"
        meta.write_text(json.dumps({"key": job["key"], "model": MODEL, "quality": job["quality"]}))
        os.replace(meta, side)
        return ""
    finally:
        spend_ledger.reconcile(ledger, rid, cost, task_ids=[task] if task else [])
        shutil.rmtree(stage, ignore_errors=True)


def run(deck: Path, spec: Path, kind: str, gen: Path) -> tuple[list[str], list[str], list[str]]:
    """Returns (drawn, cached, failed 'id: why'). Raises ConceptError / LedgerError before any call."""
    manifest = spend_ledger.require_illustrated(deck)
    cap = float(manifest["image_cap_usd"])
    prompts = load_prompts(deck)
    rows = load_spec(spec, kind)
    jobs = plan(deck, rows, kind, prompts)
    todo = [j for j in jobs if not is_cached(j["out"], j["key"], FINAL_SIZE if kind == "final" else None)]
    cached = [j["id"] for j in jobs if j not in todo]
    ledger = deck / "art" / "tasks.jsonl"
    if todo:
        if not gen.is_file():
            raise ConceptError(f"The gen-image companion skill is not installed (no {gen}). Install it as "
                               "reference/setup.md says, or set DECK_GEN_IMAGE to its folder.")
        try:
            spent = spend_ledger.read_spend(ledger)
        except spend_ledger.LedgerError as e:
            raise ConceptError(f"the spend ledger cannot be trusted: {e}") from None
        if spent + WORST_USD * len(todo) > cap + 1e-9:
            raise ConceptError(f"{len(todo)} image(s) could cost up to US${WORST_USD * len(todo):.2f} on top of "
                               f"US${spent:.2f} spent, which passes the US${cap:.2f} cap. Nothing was called.")
        (deck / "art").mkdir(exist_ok=True)
        (deck / "Working").mkdir(exist_ok=True)
        # Reserve every job up front, one at a time: in-flight task rows of earlier calls are counted
        # beside their reservations, so reserving inside the parallel loop can refuse a paid-for run.
        rids: list[str] = []
        try:
            for _ in todo:
                rids.append(spend_ledger.reserve(ledger, cap, 1, WORST_USD))
        except (spend_ledger.CapExceeded, spend_ledger.LedgerError) as e:
            for rid in rids:                      # the ledger has no release: reconcile at 0, spend nothing
                spend_ledger.reconcile(ledger, rid, 0.0)
            raise ConceptError(f"the run would pass the US${cap:.2f} cap or the ledger cannot be trusted; "
                               f"nothing was called ({e})") from None
        with ThreadPoolExecutor(PARALLEL) as ex:
            errs = list(ex.map(lambda jr: draw_one(jr[0], gen, ledger, jr[1], deck / "Working"),
                               zip(todo, rids)))
    else:
        errs = []
    failed = [f"{j['id']}: {e}" for j, e in zip(todo, errs) if e]
    if kind == "final":      # plates come from every good final, cached or new
        for j in jobs:
            if not any(f.startswith(j["id"] + ":") for f in failed):
                make_plate(deck, j["id"])
    return [j["id"] for j, e in zip(todo, errs) if not e], cached, failed


def make_plate(deck: Path, rid: str) -> None:
    """The one resize: 2720x1530 to 1920x1080, then the WebP. Skipped when both are newer than the final."""
    src = deck / "Working" / "final" / f"{rid}.png"
    plate, webp = deck / "art" / rid / "plate.png", deck / "art" / f"{rid}.webp"
    if plate.is_file() and webp.is_file() and min(plate.stat().st_mtime, webp.stat().st_mtime) >= src.stat().st_mtime \
            and decodes(plate, PLATE) and decodes(webp, PLATE):
        return
    plate.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as im:
        small = im.convert("RGB").resize(PLATE, Image.LANCZOS)
    stage = Path(tempfile.mkdtemp(prefix=".plate-", dir=deck / "Working"))
    try:
        small.save(stage / "plate.png")
        small.save(stage / "a.webp", "WEBP", quality=90)
        os.replace(stage / "plate.png", plate)
        os.replace(stage / "a.webp", webp)
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def contact(deck: Path, folder: Path, ids: list[str] | None) -> list[Path]:
    """Contact sheets, 3 columns of 640x360 under a 24 px id strip, at most 15 per sheet."""
    folder = folder if folder.is_absolute() else deck / folder
    if not folder.is_dir():
        raise ConceptError(f"no folder {folder}")
    if ids is None:
        ids = sorted(p.stem for p in folder.glob("*.png"))
    for i in ids:
        if not ID_RE.fullmatch(i):
            raise ConceptError(f"bad id {i}")
        if not decodes(folder / f"{i}.png"):
            raise ConceptError(f"{i}: no image that decodes at {i}.png in the folder")
    if not ids:
        raise ConceptError("no images to put on a sheet")
    work = deck / "Working"
    work.mkdir(exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix=".contact-", dir=work))   # render first: inputs may be old contact-N sheets
    staged = []
    for n, start in enumerate(range(0, len(ids), PER_SHEET), 1):
        chunk = ids[start:start + PER_SHEET]
        rows = (len(chunk) + COLS - 1) // COLS
        sheet = Image.new("RGB", (CELL_W * COLS, (CELL_H + LABEL_H) * rows), "white")
        d = ImageDraw.Draw(sheet)
        for k, i in enumerate(chunk):
            x, y = (k % COLS) * CELL_W, (k // COLS) * (CELL_H + LABEL_H)
            with Image.open(folder / f"{i}.png") as im:
                sheet.paste(im.convert("RGB").resize((CELL_W, CELL_H), Image.LANCZOS), (x, y + LABEL_H))
            d.text((x + 6, y + 6), i, fill="black")
        sheet.save(stage / f"contact-{n}.png")
        staged.append(stage / f"contact-{n}.png")
    for old in work.glob("contact-*.png"):
        old.unlink()
    out = []
    for p in staged:
        out.append(work / p.name)
        os.replace(p, out[-1])
    shutil.rmtree(stage, ignore_errors=True)
    return out
