#!/usr/bin/env python3
"""Self-check: a layer-stack item exports as one picture (--layers flat) or one per base layer
(--layers stacked), never a blink picture, under two different file names.
No pytest, no browser: the dump is handed in. python3 tests/test_layer_stack_export.py
"""
import importlib.util
import shutil
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
FIX = HERE / "fixtures" / "layers"


def load(deck: Path, layers: str):
    spec = importlib.util.spec_from_file_location("export_pptx", HERE.parent / "slides" / "export-pptx.py")
    sys.argv = ["export-pptx.py", "--deck", str(deck), "--layers", layers]
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def run(deck: Path, layers: str, flat="layers/scene.png"):
    mod = load(deck, layers)
    stack = {"type": "layer-stack", "x": 100, "y": 100, "w": 800, "h": 450, "flat": flat,
             "layers": [f"layers/scene-layer-{i}.png" for i in range(1, 5)]}
    mod.layout = lambda: [{"index": 1, "bg": "rgb(10, 20, 30)", "items": [stack]}]
    mod.embed_fonts = lambda p: None
    mod.main()
    return mod.OUT


from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE


def pics(path: Path):
    prs = Presentation(str(path))
    return [sh for sl in prs.slides for sh in sl.shapes if sh.shape_type == MSO_SHAPE_TYPE.PICTURE]


with tempfile.TemporaryDirectory() as d:
    deck = Path(d) / "index.html"
    deck.write_text("<html></html>", encoding="utf-8")
    shutil.copytree(FIX, Path(d) / "layers")
    blink = (FIX / "scene-blink.png").read_bytes()

    flat = run(deck, "flat")
    stacked = run(deck, "stacked")
    assert flat.name != stacked.name and flat.exists() and stacked.exists(), (flat, stacked)
    assert flat.name.endswith("-editable.pptx"), flat.name
    assert stacked.name.endswith("-editable-stacked.pptx"), stacked.name

    f, s = pics(flat), pics(stacked)
    assert len(f) == 1, f"flat: {len(f)} pictures"
    assert f[0].image.blob == (FIX / "scene.png").read_bytes(), "flat picture is not data-flat"
    assert len(s) == 4, f"stacked: {len(s)} pictures"
    for i, pic in enumerate(s, 1):
        assert pic.image.blob == (FIX / f"scene-layer-{i}.png").read_bytes(), f"stacked order wrong at {i}"
    assert all(p.image.blob != blink for p in f + s), "blink exported"

    # A missing data-flat under --layers flat is an error naming the slide and the path.
    try:
        run(deck, "flat", flat="layers/nope.png")
    except SystemExit as e:
        assert "slide 1" in str(e) and "nope.png" in str(e), e
    else:
        raise AssertionError("missing data-flat did not stop the export")

print("layer stack export: 9 checks passed")
