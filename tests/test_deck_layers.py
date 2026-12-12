#!/usr/bin/env python3
"""Self-check for `bin/deck layers`, with no network: DECK_GEN_IMAGE points at a fake
gen-image whose generate.py copies the fixture layers (tests/fixtures/layers) as the results.
Run: $HOME/.local/share/peakstate-deck/venv/bin/python tests/test_deck_layers.py (needs Pillow).
"""
import atexit
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
REPO = HERE.parent
SMALL = HERE / "fixtures" / "layers"


def scaled_fixtures() -> Path:
    """The 160 x 90 fixtures scaled up (nearest) to 1344 x 756, the nb3 1K 16:9 size that
    bin/deck layers accepts. Nearest scaling keeps the composite check's numbers."""
    from PIL import Image
    d = Path(tempfile.mkdtemp())
    atexit.register(shutil.rmtree, d, True)
    for f in SMALL.glob("scene*.png"):
        Image.open(f).resize((1344, 756), Image.NEAREST).save(d / f.name)
    return d


FIX = scaled_fixtures()

# A stand-in for gen-image's generate.py: writes <out-stem>-<k>.png from FAKE_RESULTS, in order.
FAKE = '''import os, shutil, sys
a = sys.argv
out = a[a.index("--out") + 1]
stem, ext = os.path.splitext(out)
if "--all-results" in a:
    for k, src in enumerate(os.environ["FAKE_RESULTS"].split(os.pathsep)):
        shutil.copy(src, "%s-%d%s" % (stem, k, ext))
else:  # a blink edit: the next FAKE_BLINK result, one per call
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "calls.txt"), "a") as fh:
        fh.write(" ".join(a[1:]) + "\\n")
    n = sum(1 for _ in open(os.path.join(here, "calls.txt")))
    shutil.copy(os.environ["FAKE_BLINK"].split(os.pathsep)[n - 1], out)
print("task task-fake-1 submitted", file=sys.stderr)
print('usage: {"cost": {"usd": 0.2}}', file=sys.stderr)
'''


def deck(root: Path, marker=True) -> Path:
    d = root / "deck"
    d.mkdir()
    css = (REPO / "slides" / "deck.css").read_text()
    if not marker:
        css = css.replace("/* deck-layers v1 */", "")
    (d / "deck.css").write_text(css)
    return d


def run(root: Path, *args, results=None, blinks=()):
    gen = root / "gen-image"
    gen.mkdir(exist_ok=True)
    (gen / "generate.py").write_text(FAKE)
    order = results or [FIX / f"scene-layer-{i}.png" for i in range(1, 5)]
    env = dict(os.environ, DECK_GEN_IMAGE=str(gen),
               FAKE_RESULTS=os.pathsep.join(str(p) for p in order),
               FAKE_BLINK=os.pathsep.join(str(p) for p in blinks))
    return subprocess.run([sys.executable, str(REPO / "bin" / "deck"), "layers", *map(str, args)],
                          capture_output=True, text=True, env=env)


def test_old_deck_refused():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root, marker=False)
        r = run(root, d, FIX / "scene.png", "--name", "scene")
        assert r.returncode == 1, r
        assert "deck-layers v1" in r.stderr and r.stderr.count("cp ") == 3, r.stderr
        assert "overwrite" in r.stderr, r.stderr
        assert not (d / "art").exists()


def test_bad_name_refused():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        for bad in ("Scene", "../x", "a b", ""):
            r = run(root, d, FIX / "scene.png", "--name", bad)
            assert r.returncode == 2 and "--name" in r.stderr, (bad, r)
        assert not (d / "art").exists()


def test_existing_destination_refused_unless_force():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        (d / "art").mkdir()
        (d / "art" / "scene-layer-2.png").write_bytes(b"keep")
        r = run(root, d, FIX / "scene.png", "--name", "scene")
        assert r.returncode == 1 and "scene-layer-2.png" in r.stderr and "--force" in r.stderr, r
        assert (d / "art" / "scene-layer-2.png").read_bytes() == b"keep"
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--force")
        assert r.returncode == 0, r.stderr
        assert (d / "art" / "scene-layer-2.png").read_bytes() != b"keep"


def test_failing_composite_leaves_art_untouched():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        (d / "art").mkdir()
        (d / "art" / "other.png").write_bytes(b"x")
        # Layers in the wrong order: every check but the composite passes, and the figure is lost.
        swapped = [FIX / f"scene-layer-{i}.png" for i in (1, 4, 3, 2)]
        r = run(root, d, FIX / "scene.png", "--name", "scene", results=swapped)
        assert r.returncode == 3, r
        assert "untouched" in r.stderr and "difference" in r.stderr, r.stderr
        assert "<img" in r.stdout and "deck-layers" not in r.stdout, r.stdout
        assert sorted(p.name for p in (d / "art").iterdir()) == ["other.png"]
        assert not list(d.glob(".layers-*")), "the staging folder was left behind"
        # Three results for four layers fails on the count.
        r = run(root, d, FIX / "scene.png", "--name", "scene", results=swapped[:3])
        assert r.returncode == 3 and "3 results" in r.stderr, r.stderr
        assert sorted(p.name for p in (d / "art").iterdir()) == ["other.png"]


def test_passing_split_writes_the_set_and_markup():
    import json
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        r = run(root, d, FIX / "scene.png", "--name", "scene")
        assert r.returncode == 0, r.stderr
        names = sorted(p.name for p in (d / "art").iterdir())
        assert names == ["scene-layer-1.png", "scene-layer-2.png", "scene-layer-3.png",
                         "scene-layer-4.png", "scene.layers.json", "scene.png"], names
        m = json.loads((d / "art" / "scene.layers.json").read_text())
        assert m["task_id"] == "task-fake-1" and m["cost_usd"] == 0.2 and m["model"] == "nb3" and m["quality"] == "1K"
        assert m["composite"]["mean_difference"] < 3 and len(m["sha256"]) == 5
        assert "/Users/" not in json.dumps(m) and str(root) not in json.dumps(m)
        out = r.stdout
        assert 'data-flat="art/scene.png"' in out and "aspect-ratio: 16 / 9" in out, out
        assert out.index("--depth:0\"") < out.index("--depth:0.33") < out.index("--depth:0.67"), out
        assert 'class="deck-layer deck-character" style="--depth:1"' in out, out
        assert 'src="art/scene-layer-4.png"' in out.split("deck-figure")[1], out


def test_spend_cap_refuses_before_any_call():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        log = root / "spend.ndjson"
        log.write_text('{"event": "submit", "task_id": "a"}\n'
                       '{"event": "done", "task_id": "a", "cost": null}\n'      # worst case 0.60
                       '{"event": "done", "task_id": "b", "cost": 2.0}\n')
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--task-log", log, "--cap", "3.00")
        assert r.returncode == 1 and "2.600" in r.stderr and "cap" in r.stderr, r.stderr
        assert not (d / "art").exists()


def test_cap_without_task_log_is_refused():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--cap", "0", "--blink")
        assert r.returncode != 0 and "--task-log" in r.stderr, r.stderr
        assert not (d / "art").exists()

def test_flat_size_sets_or_refuses_the_quality():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        # A flat at no known nb3 size is refused before any call.
        r = run(root, d, SMALL / "scene.png", "--name", "scene")
        assert r.returncode == 1 and "160 x 90" in r.stderr and "Nothing was called" in r.stderr, r.stderr
        # An explicit quality that cannot give the flat's size is refused too.
        for q in ("2K", "4K"):
            r = run(root, d, FIX / "scene.png", "--name", "scene", "--quality", q)
            assert r.returncode == 1 and f"--quality {q}" in r.stderr and "--quality 1K" in r.stderr, r.stderr
        assert not (d / "art").exists() and not list(d.glob(".layers-*"))
        # The matching quality, given or picked from the size, goes ahead.
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--quality", "1K")
        assert r.returncode == 0, r.stderr
        import json
        assert json.loads((d / "art" / "scene.layers.json").read_text())["quality"] == "1K"


# Blink edits of the scaled character (the block at x 840 to 974, y 252 to 630; its top 40%
# ends at y 403). Each paints a dark bar over the block, as a closed-eyes edit would.
def blink_edit(name: str, box=None) -> Path:
    from PIL import Image, ImageDraw
    im = Image.open(FIX / "scene-layer-4.png").convert("RGBA")
    if box:
        ImageDraw.Draw(im).rectangle(box, fill=(30, 30, 30, 255))
    # Noise in the transparent sky, away from the character: never part of the blink region.
    ImageDraw.Draw(im).rectangle((100, 100, 140, 140), fill=(200, 0, 0, 255))
    im.save(FIX / f"{name}.png")
    return FIX / f"{name}.png"


EYES = (882, 302, 931, 318)            # 50 x 17 px, in the head band


def test_blink_in_the_head_band_is_kept():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        check = root / "check.png"
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--blink", "--blink-check", check,
                blinks=[blink_edit("eyes", EYES)])
        assert r.returncode == 0, r.stderr
        from PIL import Image
        b = Image.open(d / "art" / "scene-blink.png")
        assert b.size == (50, 17), b.size        # cropped to the bar; the sky noise is dropped
        assert check.is_file()
        out = r.stdout
        # 882 / 1344, 302 / 756, 50 / 1344 in percent
        assert ('class="deck-blink" src="art/scene-blink.png" alt="" '
                'style="left:65.625%; top:39.947%; width:3.720%"') in out, out
        period = float(out.split("--deck-blink-period:")[1].split("s")[0])
        assert 4 <= period <= 7, out
        calls = (root / "gen-image" / "calls.txt").read_text().splitlines()
        assert len(calls) == 1 and "--mask" not in calls[0] and "scene-layer-4.png" in calls[0], calls



def test_noise_under_alpha_zero_is_not_change():
    """nb3 fills fully transparent pixels with random colour; a bar at the character's edge must
    not connect to that invisible noise and blow the box up to the whole layer."""
    import json
    from PIL import Image
    edge = blink_edit("edge", (840, 302, 889, 318))     # 50 x 17, on the block's left edge
    im = Image.open(edge).convert("RGBA")
    noise = Image.frombytes("RGB", im.size, os.urandom(im.width * im.height * 3)).convert("RGBA")
    noise.putalpha(0)
    opaque = im.getchannel("A").point(lambda v: 255 if v else 0)
    Image.composite(im, noise, opaque).save(FIX / "edge-noise.png")
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--blink",
                blinks=[FIX / "edge-noise.png"])
        assert r.returncode == 0, r.stderr
        m = json.loads((d / "art" / "scene.layers.json").read_text())
        assert m["blink"]["box_px"] == [840, 302, 890, 319], m["blink"]


def test_stale_blink_is_deleted():
    import json
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        blink, mpath = d / "art" / "scene-blink.png", d / "art" / "scene.layers.json"
        assert run(root, d, FIX / "scene.png", "--name", "scene", "--blink",
                   blinks=[blink_edit("eyes", EYES)]).returncode == 0
        assert blink.is_file()
        # A failed --force --blink deletes the old blink and its manifest entry.
        (root / "gen-image" / "calls.txt").unlink()
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--blink", "--force",
                blinks=[blink_edit("same")])
        assert r.returncode == 5, r.stderr
        assert not blink.exists() and "blink" not in json.loads(mpath.read_text())
        # A --force re-split deletes a blink of the old stack.
        (root / "gen-image" / "calls.txt").unlink()
        assert run(root, d, FIX / "scene.png", "--name", "scene", "--blink", "--force",
                   blinks=[blink_edit("eyes", EYES)]).returncode == 0
        assert blink.is_file()
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--force")
        assert r.returncode == 0, r.stderr
        assert not blink.exists() and "blink" not in json.loads(mpath.read_text())


WHOLE = (840, 252, 973, 629)           # the whole character: 5% of the layer, past the head band
FEET = (882, 560, 931, 576)            # small, but at the feet


def test_bad_blinks_are_refused_and_keep_breathe_and_sway():
    cases = [("same", [blink_edit("same")], "empty diff", 1),
             ("feet", [blink_edit("feet", FEET)] * 2, "head band", 2),
             ("whole", [blink_edit("whole", WHOLE)] * 2, "under 3% needed", 2)]
    for label, blinks, why, ncalls in cases:
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            d = deck(root)
            r = run(root, d, FIX / "scene.png", "--name", "scene", "--blink", blinks=blinks)
            assert r.returncode == 5, (label, r)
            assert why in r.stderr and "breathe and sway" in r.stderr, (label, r.stderr)
            assert not (d / "art" / "scene-blink.png").exists(), label
            assert "deck-figure deck-breathe deck-sway" in r.stdout, (label, r.stdout)
            assert "deck-blink" not in r.stdout, (label, r.stdout)
            assert (d / "art" / "scene.layers.json").is_file(), label   # the stack still landed
            calls = (root / "gen-image" / "calls.txt").read_text().splitlines()
            assert len(calls) == ncalls, (label, calls)             # never more than two tries
            if ncalls == 2:
                assert "--mask" in calls[1] and "--mask" not in calls[0], (label, calls)
                assert "plain edit:" in r.stderr and "mask edit:" in r.stderr, r.stderr


def test_mask_edit_rescues_an_edit_that_changed_too_much():
    import json
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--blink",
                blinks=[blink_edit("whole", WHOLE), blink_edit("eyes", EYES)])
        assert r.returncode == 0, r.stderr
        assert 'class="deck-blink"' in r.stdout, r.stdout
        m = json.loads((d / "art" / "scene.layers.json").read_text())
        assert m["blink"]["file"] == "art/scene-blink.png" and m["blink"]["box_px"] == [882, 302, 932, 319]
        assert [e["edit"] for e in m["blink"]["edits"]] == ["plain", "mask"], m["blink"]
        calls = (root / "gen-image" / "calls.txt").read_text().splitlines()
        assert "--mask" in calls[1]


def test_blink_on_an_existing_stack_makes_no_new_split():
    with tempfile.TemporaryDirectory() as t:
        root = Path(t)
        d = deck(root)
        assert run(root, d, FIX / "scene.png", "--name", "scene").returncode == 0
        before = (d / "art" / "scene-layer-4.png").stat().st_mtime_ns
        # Split results that would fail the composite: the run passes only if no split happens.
        bad = [FIX / f"scene-layer-{i}.png" for i in (1, 4, 3, 2)]
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--blink", results=bad,
                blinks=[blink_edit("eyes", EYES)])
        assert r.returncode == 0, r.stderr
        assert (d / "art" / "scene-layer-4.png").stat().st_mtime_ns == before
        assert (d / "art" / "scene-blink.png").is_file() and 'class="deck-blink"' in r.stdout
        # A second blink needs --force.
        r = run(root, d, FIX / "scene.png", "--name", "scene", "--blink", blinks=[blink_edit("eyes", EYES)])
        assert r.returncode == 1 and "--force" in r.stderr, r.stderr


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
    print(f"{len(tests)} checks passed")
