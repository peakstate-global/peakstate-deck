#!/usr/bin/env python3
"""Self-check for `bin/deck layers`, with no network: DECK_GEN_IMAGE points at a fake
gen-image whose generate.py copies the fixture layers (tests/fixtures/layers) as the results.
Run: python3 tests/test_deck_layers.py (bin/deck re-execs itself under the exporter's venv for Pillow).
"""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
REPO = HERE.parent
FIX = HERE / "fixtures" / "layers"

# A stand-in for gen-image's generate.py: writes <out-stem>-<k>.png from FAKE_RESULTS, in order.
FAKE = '''import os, shutil, sys
a = sys.argv
out = a[a.index("--out") + 1]
stem, ext = os.path.splitext(out)
for k, src in enumerate(os.environ["FAKE_RESULTS"].split(os.pathsep)):
    shutil.copy(src, "%s-%d%s" % (stem, k, ext))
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


def run(root: Path, *args, results=None):
    gen = root / "gen-image"
    gen.mkdir(exist_ok=True)
    (gen / "generate.py").write_text(FAKE)
    order = results or [FIX / f"scene-layer-{i}.png" for i in range(1, 5)]
    env = dict(os.environ, DECK_GEN_IMAGE=str(gen),
               FAKE_RESULTS=os.pathsep.join(str(p) for p in order))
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
        assert m["task_id"] == "task-fake-1" and m["cost_usd"] == 0.2 and m["model"] == "nb3"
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


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
    print(f"{len(tests)} checks passed")
