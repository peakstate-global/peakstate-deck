#!/usr/bin/env python3
"""Draws the synthetic fixture deck for `bin/deck check-layers`: python tests/make_layers_fixture.py <out-deck-dir>.
Four slides of flat shapes, no borrowed art: 01-clean passes; 02-fleck has a stray speck in the cut-out;
03-overrun cuts through a neighbour past the prompt box; 04-moved lists the cut-out 2 px from where it was cut."""
import hashlib
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

W, H = 1920, 1080
PAPER, INK, NEIGHBOUR = (245, 240, 228), (30, 60, 120), (170, 50, 40)
ELLIPSE = (600, 300, 900, 600)
PAD = 4


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def slide(art, sid, extra=None, shift=0):
    """extra: a draw(d) callable adding more to the cut; its shapes are drawn on plate and mask alike."""
    plate = Image.new("RGB", (W, H), PAPER)
    mask = Image.new("L", (W, H), 0)
    d, m = ImageDraw.Draw(plate), ImageDraw.Draw(mask)
    d.rectangle((900, 380, 1100, 520), fill=NEIGHBOUR)          # a neighbour that touches the ellipse
    for dd, col, ink in ((d, None, INK), (m, 255, 255)):
        dd.ellipse(ELLIPSE, fill=ink if col is None else col)
    if extra:
        extra(d, m)
    clean = plate.copy()
    clean.paste(Image.new("RGB", (W, H), PAPER), (0, 0), mask)
    l, t, r, b = mask.getbbox()
    box = (l - PAD, t - PAD, r + PAD, b + PAD)                  # the crop, and the pasted position
    rgba = plate.crop(box).convert("RGBA")
    rgba.putalpha(mask.crop(box))
    out = art / sid
    out.mkdir(parents=True)
    plate.save(out / "plate.png"); clean.save(out / "clean.png"); rgba.save(out / "sign.png")
    # the prompt box is the opaque box plus 6 px; the overrun slide's box is the ellipse's, so the cut runs past it
    pb = (600 - 6, 300 - 6, 900 + 6, 600 + 6) if sid == "03-overrun" else (l - 6, t - 6, r + 6, b + 6)
    manifest = {"plate": {"file": "plate.png", "sha256": sha(out / "plate.png"), "w": W, "h": H},
                "clean": {"file": "clean.png", "sha256": sha(out / "clean.png")},
                "cutouts": [{"name": "sign", "x": box[0] + shift, "y": box[1], "w": rgba.width, "h": rgba.height,
                             "file": "sign.png", "sha256": sha(out / "sign.png"), "prompt_box": list(pb)}]}
    (out / "cutouts.json").write_text(json.dumps(manifest, indent=2) + "\n")


def make(deck):
    art = Path(deck) / "art"
    slide(art, "01-clean")
    slide(art, "02-fleck", lambda d, m: [x.rectangle((1500, 800, 1503, 803), fill=INK if x is d else 255) for x in (d, m)])
    slide(art, "03-overrun", lambda d, m: [x.rectangle((900, 400, 940, 500), fill=NEIGHBOUR if x is d else 255) for x in (d, m)])
    slide(art, "04-moved", shift=2)


if __name__ == "__main__":
    make(sys.argv[1])
