#!/usr/bin/env python3
"""Self-check for `bin/deck sheet`: <exporter venv python> tests/test_click_sheet.py.

Builds a deck on the check-layers fixture art (tests/fixtures/layers-deck), runs the sheet,
and reads the PNG back: one row per built slide, one cell per click state, and no cell taken
mid-transition. Needs Pillow, and playwright under tests/node_modules (cd tests && npm ci).
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

HERE = Path(__file__).parent
REPO = HERE.parent
ART = HERE / "fixtures" / "layers-deck" / "art"
INK, PAPER = (30, 60, 120), (245, 240, 228)          # make_layers_fixture.py: the cut-out, the clean plate
# The sheet's layout (bin/deck SHEET_*): pad, row label, state cell, cut-out strip, gaps.
PAD, LABEL, CW, CH, STRIP, GAP = 24, 40, 640, 360, 180, 16
ROW = LABEL + CH + 8 + STRIP + PAD

failures = []
def check(cond, msg):
    if not cond:
        failures.append(msg); print("FAIL:", msg)


def scene(art_id, builds, extra=""):
    c = json.loads((ART / art_id / "cutouts.json").read_text())["cutouts"][0]
    return (f'<section data-screen-label="{art_id}"><div class="mx-develop mx-scene" data-ambient>'
            f'<img class="mx-plate" src="art/{art_id}/clean.png" alt="">'
            + "".join(f'<img class="mx-cut {fx}" data-build src="art/{art_id}/sign.png" alt="" '
                      f'style="left:{c["x"]}px;top:{c["y"]}px;width:{c["w"]}px;height:{c["h"]}px">' for fx in builds)
            + f"</div>{extra}</section>")


def deck(root, sections, transition="choreo"):
    d = root / "deck"
    d.mkdir(parents=True)
    for f in ("deck-stage.js", "deck-tools.js", "deck.css"):
        shutil.copy(REPO / "slides" / f, d / f)
    shutil.copytree(ART, d / "art")
    (d / "index.html").write_text(
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="deck.css">'
        f'</head><body><deck-stage transition="{transition}">{"".join(sections)}</deck-stage>'
        '<script src="deck-stage.js"></script><script src="deck-tools.js"></script></body></html>')
    return d


def sheet(d):
    env = dict(os.environ, DECK_NODE_ROOT=str(HERE))
    return subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "sheet", str(d)],
                          capture_output=True, text=True, env=env, timeout=300)


def px(img, row, cell, x, y, strip=False):
    """Pixel at (x, y) inside a cell: design pixels for a state cell, strip pixels for a cut-out."""
    ox, oy = PAD + cell * (CW + GAP), PAD + row * ROW + LABEL
    if strip:
        return img.getpixel((ox + x, oy + CH + 8 + y))[:3]
    return img.getpixel((ox + x // 3, oy + y // 3))[:3]


def flat(region):
    """One colour only: every band's lowest value is its highest."""
    return all(lo == hi for lo, hi in region.getextrema())


def near(a, b, tol=6):
    return all(abs(p - q) <= tol for p, q in zip(a, b))


tmp = Path(tempfile.mkdtemp())
try:
    d = deck(tmp / "one", [
        '<section data-screen-label="Title"><h1>No builds here</h1></section>',
        scene("01-clean", ["mx-wipe"], '<p class="mx-arrive" data-build style="position:absolute;left:100px;top:900px">a line</p>'),
        scene("03-overrun", ["mx-fill mx-sway"]),
    ])
    (d / "Working").mkdir()
    (d / "Working" / "click-sheet-9.png").write_bytes(b"stale")
    r = sheet(d)
    check(r.returncode == 0, f"sheet exit {r.returncode}: {r.stderr[-800:]}")
    out = d / "Working" / "click-sheet-1.png"
    check(out.is_file(), "Working/click-sheet-1.png written")
    check(not (d / "Working" / "click-sheet-9.png").exists(), "a stale sheet page is removed")
    check(not (d / "Working" / "click-sheet-2.png").exists(), "two built slides fit one page")
    if out.is_file():
        img = Image.open(out).convert("RGB")
        # Two rows (the title has no build); the widest row is arrival plus two clicks.
        check(img.size == (2 * PAD + 3 * CW + 2 * GAP, PAD + 2 * ROW), f"sheet size {img.size}")
        centre = (750, 450)                                  # inside the ellipse cut-out
        check(near(px(img, 0, 0, *centre), PAPER), f"arrival shows the clean plate: {px(img, 0, 0, *centre)}")
        check(near(px(img, 0, 1, *centre), INK), f"click 1 shows the cut-out fully: {px(img, 0, 1, *centre)}")
        check(near(px(img, 0, 2, *centre), INK), f"click 2 keeps it: {px(img, 0, 2, *centre)}")
        check(near(px(img, 1, 1, *centre), INK), f"slide 2 click 1, fill landed: {px(img, 1, 1, *centre)}")
        # Edge of the wipe (it reveals left to right): a half-run wipe leaves the right side paper.
        check(near(px(img, 0, 1, 880, 450), INK), f"wipe landed at its right edge: {px(img, 0, 1, 880, 450)}")
        # The cut-out alone, fitted to the strip height (309 px tall -> 180), on a checkerboard.
        check(near(px(img, 0, 1, 90, 90, strip=True), INK), f"click 1 strip shows the cut-out: {px(img, 0, 1, 90, 90, strip=True)}")
        corner = px(img, 0, 1, 2, 2, strip=True)
        check(not near(corner, INK) and not near(corner, PAPER), f"cut-out corner shows the checkerboard: {corner}")
        check(flat(img.crop((PAD, PAD + LABEL + CH + 8, PAD + CW, PAD + LABEL + CH + 8 + STRIP))),
              "the arrival cell has an empty strip")
        # Click 2 reveals a line of text, not a cut-out: no cut-out in its strip.
        x2 = PAD + 2 * (CW + GAP)
        check(flat(img.crop((x2, PAD + LABEL + CH + 8, x2 + CW, PAD + LABEL + CH + 8 + STRIP))),
              "a text build has no cut-out cell")

    # Thirteen built slides make two pages: 12 rows, then 1.
    many = deck(tmp / "many", [scene("01-clean", ["mx-arrive"])] * 13, "")
    r = sheet(many)
    check(r.returncode == 0, f"13-slide sheet exit {r.returncode}: {r.stderr[-800:]}")
    p1, p2 = many / "Working" / "click-sheet-1.png", many / "Working" / "click-sheet-2.png"
    check(p1.is_file() and p2.is_file(), "13 built slides make two pages")
    if p1.is_file() and p2.is_file():
        check(Image.open(p1).size[1] == PAD + 12 * ROW, f"page 1 has 12 rows: {Image.open(p1).size}")
        check(Image.open(p2).size[1] == PAD + 1 * ROW, f"page 2 has 1 row: {Image.open(p2).size}")

    # The review layer (deck-comments.js) is chrome: its fixed .dcx bar sits top right, over the slide.
    shutil.copy(REPO / "assets" / "deck-comments.js", d / "deck-comments.js")
    (d / "index.html").write_text((d / "index.html").read_text().replace(
        "</body>", '<script src="deck-comments.js"></script></body>'))
    r = sheet(d)
    check(r.returncode == 0, f"sheet with the review layer exit {r.returncode}: {r.stderr[-800:]}")
    if out.is_file():
        img = Image.open(out).convert("RGB")
        bar = img.crop((PAD + CW - 200, PAD + LABEL, PAD + CW, PAD + LABEL + 30))   # top right of the arrival cell
        check(flat(bar) and near(bar.getpixel((100, 15)), PAPER), "no review bar in a sheet cell")

    # No built slide: nothing written, exit 1. No index.html: exit 1. No deck: usage, exit 2.
    flat = deck(tmp / "flat", ['<section><h1>x</h1></section>'], "")
    r = sheet(flat)
    check(r.returncode == 1 and not (flat / "Working").exists(), f"no builds: exit {r.returncode}")
    # A deck that had sheets and now has no built slide: the old sheets go, so none is taken as current.
    (flat / "Working").mkdir()
    (flat / "Working" / "click-sheet-1.png").write_bytes(b"stale")
    r = sheet(flat)
    check(r.returncode == 1 and not (flat / "Working" / "click-sheet-1.png").exists(),
          f"no builds left removes the old sheets: exit {r.returncode}")
    (flat / "index.html").unlink()
    # A refused rerun still clears the old sheets: none is taken as current.
    (flat / "Working" / "click-sheet-1.png").write_bytes(b"stale")
    check(sheet(flat).returncode == 1, "no index.html refuses")
    check(not (flat / "Working" / "click-sheet-1.png").exists(), "a refused run removes the old sheets")
    # No playwright under the node root: refused, old sheets gone.
    (d / "Working" / "click-sheet-1.png").write_bytes(b"stale")
    r = subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "sheet", str(d)], capture_output=True,
                       text=True, env=dict(os.environ, DECK_NODE_ROOT=str(tmp)))
    check(r.returncode == 1 and not (d / "Working" / "click-sheet-1.png").exists(),
          f"no playwright refuses and removes the old sheets: exit {r.returncode}")
    r = subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "sheet"], capture_output=True, text=True)
    check(r.returncode == 2, f"no deck argument: exit {r.returncode}")
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print("FAILED" if failures else "ok", f"({len(failures)} failure(s))" if failures else "")
sys.exit(1 if failures else 0)
