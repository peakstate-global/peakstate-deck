"""The layer audit behind `bin/deck check-layers` (SPEC S9 i, ii). Needs Pillow only.

Reads <deck>/art/<id>/cutouts.json for every slide, runs the composite check and the
island check, and writes <deck>/art/layers-audit.json with the sha256 of every file checked.
A pass says the layers rebuild the plate and hold no fleck or overrun. It does not say a cut is complete.
"""
from __future__ import annotations

import hashlib
import json
from array import array
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

# Tuned once on the masterclass deck (spike, ticket 01).
ALPHA_THR = 128      # the island check binarises alpha here
ISLAND_REL = 0.005   # a cluster under this share of the largest is a fleck
ISLAND_GAP = 14      # px: parts closer than this merge before the size test
EDGE_PX = 2          # opaque px this close to (or past) a box prompt's edge fail
BLOCK = 16
BLOCK_MEAN = 3.0     # levels of 255
ART_WARN_BYTES = 60 * 1024 * 1024   # estimate: where a webinar laptop struggles
MAX_BLOCKS_LISTED = 12


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _bbox(b: Image.Image):
    return b.getbbox()


def find_clusters(b: Image.Image) -> list:
    """Opaque parts of a binary mask (mode L, 0 or 255), 8-connected after parts closer than ISLAND_GAP
    merge. Returns [(opaque px, bbox, flat canvas indexes)]. Empty when nothing is opaque."""
    W, H = b.size
    if _bbox(b) is None:
        return []
    # ponytail: dilate with a square window (8-neighbour growth), then flood fill in pure Python on the
    # dilated bytes. Fine for a few hundred thousand px per cut-out; use numpy/scipy if one takes over 5 s.
    gap = ISLAND_GAP // 2
    d = b.filter(ImageFilter.MaxFilter(2 * gap + 1))
    x0, y0, x1, y1 = d.getbbox()
    x0, y0, x1, y1 = max(x0 - 1, 0), max(y0 - 1, 0), min(x1 + 1, W), min(y1 + 1, H)
    w, h = x1 - x0, y1 - y0
    dm = bytearray(d.crop((x0, y0, x1, y1)).tobytes())
    bm = b.crop((x0, y0, x1, y1)).tobytes()
    clusters = []   # (opaque px, bbox, flat canvas indexes of those px)
    for start in range(w * h):
        if not dm[start]:
            continue
        dm[start] = 0
        stack, n = [start], 0
        pix = array("I")
        minx = miny = 1 << 30
        maxx = maxy = -1
        while stack:
            p = stack.pop()
            y, x = divmod(p, w)
            if bm[p]:
                n += 1
                pix.append((y0 + y) * W + x0 + x)
                if x < minx: minx = x
                if x > maxx: maxx = x
                if y < miny: miny = y
                if y > maxy: maxy = y
            for dy in (-1, 0, 1):
                yy = y + dy
                if 0 <= yy < h:
                    base = yy * w
                    for dx in (-1, 0, 1):
                        xx = x + dx
                        if 0 <= xx < w and dm[base + xx]:
                            dm[base + xx] = 0
                            stack.append(base + xx)
        if n:
            clusters.append((n, (x0 + minx, y0 + miny, x0 + maxx + 1, y0 + maxy + 1), pix))
    return clusters


def island_check(alpha: Image.Image, box=None) -> list[dict]:
    """alpha: the cut-out's alpha on the FULL canvas (mode L). Returns failure records (empty is a pass)."""
    W, H = alpha.size
    b = alpha.point(lambda v: 255 if v >= ALPHA_THR else 0)
    if _bbox(b) is None:
        return [{"check": "island", "reason": "empty cut: no opaque pixel", "box": None}]
    clusters = [(n, bb) for n, bb, _ in find_clusters(b)]
    big = max(n for n, _ in clusters)
    out = []
    for n, bb in clusters:
        if n < ISLAND_REL * big:
            out.append({"check": "island",
                        "reason": f"stray part of {n} px, under {ISLAND_REL * 100:g}% of the largest ({big} px)",
                        "box": list(bb)})
    if box is not None:
        bx0, by0, bx1, by1 = box
        inner = Image.new("L", (W, H), 0)
        inner.paste(255, (bx0 + EDGE_PX if bx0 > 0 else 0, by0 + EDGE_PX if by0 > 0 else 0,
                          bx1 - EDGE_PX if bx1 < W else W, by1 - EDGE_PX if by1 < H else H))
        over = ImageChops.subtract(b, inner)   # opaque pixels outside the inner box; a canvas-border side is exempt
        bb = over.getbbox()
        if bb:
            px = over.histogram()[255]
            out.append({"check": "island",
                        "reason": f"{px} opaque px within {EDGE_PX} px of the prompt box edge or past it: "
                                  "the object runs past the box",
                        "box": list(bb)})
    return out


def composite_check(plate: Image.Image, clean: Image.Image, layers) -> list[dict]:
    """layers: [(RGBA crop, x, y)] in manifest order. Paste over clean, diff against plate in 16x16 blocks."""
    comp = clean.convert("RGB")
    for rgba, x, y in layers:
        comp.paste(rgba.convert("RGB"), (x, y), rgba.getchannel("A"))
    W, H = plate.size
    wb, hb = -(-W // BLOCK), -(-H // BLOCK)   # ceil: partial edge blocks count too
    diff = ImageChops.difference(comp, plate.convert("RGB"))
    padded = Image.new("RGB", (wb * BLOCK, hb * BLOCK))   # zero diff outside the image; rescale partial blocks to their own mean
    padded.paste(diff)
    chans = []
    for c in padded.split():
        a = array("f", c.convert("F").resize((wb, hb), Image.BOX).tobytes())
        fx, fy = (W - (wb - 1) * BLOCK) / BLOCK, (H - (hb - 1) * BLOCK) / BLOCK
        for i in range(wb * hb):
            r, cc = divmod(i, wb)
            a[i] /= (fx if cc == wb - 1 else 1) * (fy if r == hb - 1 else 1)
        chans.append(a)
    bad = []
    for i in range(wb * hb):
        m = sum(c[i] for c in chans) / 3
        if m > BLOCK_MEAN:
            r, c = divmod(i, wb)
            bad.append((m, [c * BLOCK, r * BLOCK, c * BLOCK + BLOCK, r * BLOCK + BLOCK]))
    if not bad:
        return []
    out = [{"check": "composite",
            "reason": f"layers differ from the plate by {m:.1f} levels here (limit {BLOCK_MEAN:g}) in a {BLOCK}x{BLOCK} block",
            "box": bx} for m, bx in bad[:MAX_BLOCKS_LISTED]]
    if len(bad) > MAX_BLOCKS_LISTED:
        out.append({"check": "composite", "reason": f"{len(bad) - MAX_BLOCKS_LISTED} more blocks differ", "box": None})
    return out


def check_slide(deck: Path, mpath: Path) -> dict:
    """One slide: returns {"ok", "files": {rel path: sha256}, "reasons": [records]}."""
    art = mpath.parent
    rel = lambda p: p.relative_to(deck).as_posix()
    files, reasons = {rel(mpath): sha256(mpath)}, []

    def fail(reason, cutout=None, check="manifest", box=None):
        reasons.append({"cutout": cutout, "check": check, "reason": reason, "box": box})

    try:
        m = json.loads(mpath.read_text())
        plate_f, clean_f = m["plate"], m["clean"]
        cuts = m["cutouts"]
        if not isinstance(cuts, list):
            raise TypeError("cutouts is not a list")
    except (ValueError, KeyError, TypeError) as e:
        fail(f"cutouts.json is not the SPEC S7 shape ({type(e).__name__}: {e})")
        return {"ok": False, "files": files, "reasons": reasons}

    def load(entry, cutout=None):
        """Open one manifest file; check its hash. Returns the image or None."""
        try:
            p = art / entry["file"]
            if not p.resolve().is_relative_to(art.resolve()):
                fail(f"{entry['file']} is outside the slide folder", cutout)
                return None
            files[rel(p)] = sha256(p)
            if files[rel(p)] != entry.get("sha256"):
                fail(f"{entry['file']} no longer matches the sha256 in cutouts.json", cutout)
                return None
            return Image.open(p).convert("RGBA")
        except (OSError, KeyError, TypeError) as e:
            fail(f"cannot read {entry.get('file') if isinstance(entry, dict) else entry!r} ({type(e).__name__})", cutout)
            return None

    plate, clean = load(plate_f), load(clean_f)
    if plate is not None:
        want = (plate_f.get("w"), plate_f.get("h"))
        if plate.size != want or plate.size != (1920, 1080):
            fail(f"plate is {plate.size[0]}x{plate.size[1]}, cutouts.json says {want[0]}x{want[1]} (the scene is 1920x1080)")
            return {"ok": False, "files": files, "reasons": reasons}
    if plate is not None and clean is not None and plate.size != clean.size:
        fail(f"clean plate is {clean.size[0]}x{clean.size[1]} and the plate is {plate.size[0]}x{plate.size[1]}")
        clean = None
    layers = []
    if plate is not None:
        for c in cuts:
            name = c.get("name") if isinstance(c, dict) else None
            img = load(c, name) if isinstance(c, dict) else None
            if img is None:
                if not isinstance(c, dict):
                    fail("a cutouts entry is not an object")
                continue
            try:
                x, y = int(c["x"]), int(c["y"])
                box = c.get("prompt_box")
                if box is not None:
                    box = [int(v) for v in box]
                    if len(box) != 4:
                        raise ValueError("prompt_box needs four numbers")
            except (KeyError, TypeError, ValueError) as e:
                fail(f"bad x, y or prompt_box ({e})", name)
                continue
            if (c.get("w"), c.get("h")) != img.size:
                fail(f"w and h in cutouts.json are {c.get('w')}x{c.get('h')}, the file is {img.size[0]}x{img.size[1]}", name)
            layers.append((img, x, y))
            full = Image.new("L", plate.size, 0)
            full.paste(img.getchannel("A"), (x, y))   # the island check needs the uncropped mask
            for r in island_check(full, box):
                fail(r["reason"], name, r["check"], r["box"])
    if plate is not None and clean is not None and len(layers) == len(cuts):
        for r in composite_check(plate, clean, layers):
            fail(r["reason"], None, r["check"], r["box"])
    return {"ok": not reasons, "files": files, "reasons": reasons}


def art_bytes(art: Path) -> int:
    return sum(p.stat().st_size for p in art.rglob("*") if p.is_file())


def check_deck(deck: Path, warn_bytes: int = ART_WARN_BYTES) -> dict:
    """Audit every art/<id>/cutouts.json, write art/layers-audit.json, return the audit."""
    art = deck / "art"
    slides = {p.parent.name: check_slide(deck, p) for p in sorted(art.glob("*/cutouts.json"))}
    total = art_bytes(art) if art.is_dir() else 0
    audit = {"version": 1, "ok": all(s["ok"] for s in slides.values()), "art_bytes": total,
             "art_over_warn": total > warn_bytes, "slides": slides}
    if slides:
        (art / "layers-audit.json").write_text(json.dumps(audit, indent=2) + "\n")
    return audit


def report(audit: dict, warn_bytes: int = ART_WARN_BYTES) -> str:
    lines = []
    for sid, s in audit["slides"].items():
        lines.append(f"slide {sid}: {'PASS' if s['ok'] else 'FAIL'}")
        for r in s["reasons"]:
            where = f" at x{r['box'][0]},y{r['box'][1]} to x{r['box'][2]},y{r['box'][3]}" if r["box"] else ""
            who = f" [{r['cutout']}]" if r["cutout"] else ""
            lines.append(f"  - {r['check']}{who}{where}: {r['reason']}")
    n_bad = sum(not s["ok"] for s in audit["slides"].values())
    lines.append(f"{len(audit['slides']) - n_bad} of {len(audit['slides'])} slides pass. "
                 "These checks cover placement, scale, pixel source, strays and overrun; they do not prove a cut is complete.")
    if audit["art_over_warn"]:
        lines.append(f"warning: art/ totals {audit['art_bytes'] / 1048576:.0f} MB, over {warn_bytes / 1048576:.0f} MB "
                     "(estimate): a webinar laptop may struggle.")
    return "\n".join(lines)
