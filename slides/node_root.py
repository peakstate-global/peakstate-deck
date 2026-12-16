"""Where the deck tools find their installed prerequisites. Standard library only, so any
tool can import it without python-pptx or a deck (slides/export-pptx.py, bin/deck)."""
from __future__ import annotations

import os
from pathlib import Path


def data_dir() -> Path:
    """Where the README installs the export prerequisites (the venv and node/)."""
    base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / "peakstate-deck"


def node_root() -> Path:
    """Folder whose node_modules holds playwright: DECK_NODE_ROOT, else the installed
    node/ folder, else /tmp (the old default)."""
    if os.environ.get("DECK_NODE_ROOT"):
        return Path(os.environ["DECK_NODE_ROOT"])
    installed = data_dir() / "node"
    return installed if (installed / "node_modules" / "playwright").exists() else Path("/tmp")
