"""The pinned etch checkpoints and `bin/deck etch --setup` (SPEC S7). Standard library only.

`--setup` is the only etch step that touches the network. It builds the etch venv, then downloads
each pinned file into <data>/models/ and checks its sha256. Run twice, the second run downloads
nothing: a file already there with the right hash is left alone. Weights are never in the repo.
"""
from __future__ import annotations

import hashlib
import shutil
import subprocess
import sys
from pathlib import Path

# (Hugging Face repo, pinned revision, folder under models/, file, sha256). Pinned in the spike (ticket 01).
SAM = ("facebook/sam2.1-hiera-large", "665f8e2ad61cf5f53d65644ff27c8ee525124610", "sam2.1-hiera-large")
BIREF = ("ZhengPeng7/BiRefNet", "e2bf8e4460fc8fa32bba5ea4d94b3233d367b0e4", "BiRefNet")
PINS = [
    (*SAM, "config.json", "00446988cf4d617118d2d347eabe2c46aebed744628facdd540508be30b69ec3"),
    (*SAM, "model.safetensors", "dc407dce21301fd94abb395c5099b4f2c455fdc8a8f261ac3d0ea6d4cd197230"),
    (*SAM, "preprocessor_config.json", "6ebf229ee259368ce4a8d4f2fe893a72b053023710853e257253939e601f583d"),
    (*SAM, "processor_config.json", "f8a68e865cfad115c1c2763f3d93eca7b1c622da06da2a9273eb437fb2389b6d"),
    (*SAM, "video_preprocessor_config.json", "9fccfe5f464ec38c2f236d0e6a68e95511c80c22132fc2fa4b9f7b65f24fad95"),
    (*BIREF, "BiRefNet_config.py", "e7b8c2a74f6cea6a59553d517f71d47f2c1d90e670a13416af17c25fe2f3dc52"),
    (*BIREF, "birefnet.py", "208771ae626f653d64128fbf2d6ac9f8e645c5cc5e286258a73ec3322bbfe5ef"),
    (*BIREF, "config.json", "c97ea21569daf66b205491a4635147dd3bc42c7c168b89d7d75b53f67ef548ae"),
    (*BIREF, "model.safetensors", "9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154"),
]
PACKAGES = ["torch", "torchvision", "pillow", "numpy", "transformers", "huggingface_hub", "timm",
            "einops", "kornia", "safetensors"]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def missing_models(models: Path, pins=None) -> list[str]:
    """Pinned files that are absent or whose sha256 differs. Empty means every checkpoint is in place."""
    bad = []
    for _repo, _rev, folder, name, want in (PINS if pins is None else pins):
        f = Path(models) / folder / name
        if not f.is_file() or sha256_file(f) != want:
            bad.append(f"{folder}/{name}")
    return bad


def etch_python(data: Path) -> Path:
    return Path(data) / "etch-venv" / "bin" / "python"


def build_venv(data: Path, run=subprocess.run) -> None:
    """Make <data>/etch-venv with PyTorch. Tries the python running bin/deck first (PyTorch 2.15 ran on
    3.15 in the ticket 05 build), then 3.12, the version the spike used."""
    venv = Path(data) / "etch-venv"
    uv = shutil.which("uv")
    tries = [f"{sys.version_info.major}.{sys.version_info.minor}", "3.12"] if uv else [None]
    for ver in dict.fromkeys(tries):
        shutil.rmtree(venv, ignore_errors=True)
        if uv:
            cmds = [[uv, "venv", "--python", ver, str(venv)],
                    [uv, "pip", "install", "--python", str(etch_python(data)), *PACKAGES]]
        else:
            cmds = [[sys.executable, "-m", "venv", str(venv)],
                    [str(etch_python(data)), "-m", "pip", "install", *PACKAGES]]
        if all(run(c).returncode == 0 for c in cmds):
            return
    shutil.rmtree(venv, ignore_errors=True)
    raise SystemExit("could not build the etch venv: PyTorch did not install on this Python or on 3.12. "
                     "Install uv (the Astral Python package manager) and run `bin/deck etch --setup` again.")


def venv_complete(data: Path, run=subprocess.run) -> bool:
    """True when the etch python exists and imports every package (an interrupted install leaves bin/python)."""
    py = etch_python(data)
    mods = ", ".join(["torch", "torchvision", "PIL", "numpy", "transformers", "huggingface_hub", "timm",
                      "einops", "kornia", "safetensors"])
    return py.exists() and run([str(py), "-c", f"import {mods}"], capture_output=True).returncode == 0


def setup(data: Path, download=None, run=subprocess.run, pins=None, venv_ok=None) -> list[str]:
    """Build the etch venv when it is missing, then fetch every pinned file that is missing or wrong.
    Returns the files it downloaded (empty on an idempotent second run)."""
    data = Path(data)
    models = data / "models"
    have_venv = venv_ok if venv_ok is not None else venv_complete(data, run)
    if not have_venv:
        print("Building the etch venv (PyTorch, about 1 GB)...", file=sys.stderr)
        build_venv(data, run)
    pins = PINS if pins is None else pins
    if download is None:   # huggingface_hub lives in the etch venv, not in the python running bin/deck
        def download(repo, rev, name, dest):
            code = "import sys; from huggingface_hub import hf_hub_download as h; h(sys.argv[1], sys.argv[2], revision=sys.argv[3], local_dir=sys.argv[4])"
            if run([str(etch_python(data)), "-c", code, repo, name, rev, str(dest)]).returncode != 0:
                raise SystemExit(f"download of {name} failed under the etch venv.")
    fetched = []
    for repo, rev, folder, name, want in pins:
        f = models / folder / name
        if f.is_file() and sha256_file(f) == want:
            continue
        print(f"Downloading {folder}/{name}...", file=sys.stderr)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.unlink(missing_ok=True)
        download(repo, rev, name, models / folder)
        if not f.is_file() or sha256_file(f) != want:
            f.unlink(missing_ok=True)
            raise SystemExit(f"{folder}/{name} does not match its pinned sha256 after download. "
                             "It was removed. Run `bin/deck etch --setup` again.")
        fetched.append(f"{folder}/{name}")
    print("Etch models ready" + (f" ({len(fetched)} downloaded)." if fetched else " (nothing to download)."),
          file=sys.stderr)
    if sys.platform == "darwin":
        print("Note: BiRefNet needs about 10 GB of GPU memory on Apple silicon. On an 8 GB Mac it runs on "
              "the CPU, about 9 s per cut-out.", file=sys.stderr)
    return fetched
