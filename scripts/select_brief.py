"""`bin/deck select-brief`: an outline and its concepts become a selection brief (SPEC S6).

Writes `<deck>/Working/select-brief.md`, one `## Qn` per outline step, then renders it with the
peakstate-brief companion skill (`assets/build-brief.mjs`) when that skill is installed, lints it
with its `brief-lint.py`, and calls it ready only when the lint is clean and no `TODO(crux)`
placeholder is left. The generator writes the placeholders; the author fills them.
"""
from __future__ import annotations

import base64
import datetime
import io
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

KINDS = {"sequence": "Sequence", "one": "One slide", "set": "Set"}
# "DECIDE" makes brief-lint.py run its decision-crux rule: the crux must carry a number.
HOW = {
    "sequence": "DECIDE: Pick one option. Its concepts run as consecutive slides, in the order shown.",
    "one": "DECIDE: Pick one option. It becomes one slide.",
    "set": "DECIDE: Pick every option to keep. Each one becomes a slide.",
}
LETTERS = "abcdefghijklmnopqrstuvwxyz"
TODO = "TODO(crux)"
THUMB, QUALITY = (1376, 800), 78       # as the masterclass build.py
WARN_BYTES = 25 * 2**20


class BriefError(Exception):
    pass


def load_outline(path: Path) -> list[dict]:
    from concepts import ID_RE  # concepts needs Pillow; a render-only run must not
    try:
        steps = json.loads(Path(path).read_text())
    except (OSError, ValueError) as e:
        raise BriefError(f"cannot read the outline {path}: {e}")
    if not isinstance(steps, list) or not steps:
        raise BriefError("the outline must be a non-empty list of steps")
    for n, s in enumerate(steps, 1):
        if not isinstance(s, dict) or not all(isinstance(s.get(k), str) and s[k].strip()
                                              for k in ("step", "question")):
            raise BriefError(f"step {n}: needs a 'step' and a 'question'")
        if s.get("kind") not in KINDS:
            raise BriefError(f"step {n}: kind must be one of {', '.join(KINDS)}")
        opts = s.get("options")
        if not isinstance(opts, list) or not opts or len(opts) > len(LETTERS):
            raise BriefError(f"step {n}: needs one to {len(LETTERS)} options")
        for o in opts:
            if not isinstance(o, dict) or not isinstance(o.get("label"), str) or not o["label"].strip():
                raise BriefError(f"step {n}: every option needs a label")
            ids = o.get("ids")
            if not isinstance(ids, list) or not ids:
                raise BriefError(f"step {n}: option '{o['label']}' needs concept ids")
            for i in ids:
                if not isinstance(i, str) or not ID_RE.fullmatch(i):
                    raise BriefError(f"step {n}: concept id {i!r} must match {ID_RE.pattern}")
    return steps


def encode(png: Path) -> str:
    from PIL import Image
    im = Image.open(png).convert("RGB")
    im.thumbnail(THUMB)
    b = io.BytesIO()
    im.save(b, "JPEG", quality=QUALITY)
    return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()


def build(deck: Path, steps: list[dict]) -> str:
    """The brief markdown. Each concept image is encoded once per run."""
    cdir = deck / "Working" / "concepts"
    missing = sorted({i for s in steps for o in s["options"] for i in o["ids"]
                      if not (cdir / f"{i}.png").is_file()})
    if missing:
        raise BriefError(f"no concept image for {', '.join(missing)} in Working/concepts/ "
                         "(draw it with bin/deck concepts)")
    uris: dict[str, str] = {}
    today = datetime.date.today()
    head = [
        "---",
        f"title: Choose the concepts for {deck.name}",
        f"brief-id: select-brief-{deck.name}",
        f"eyebrow: Selection brief · {today.day} {today:%B %Y}",
        f"sub: One question per outline step, {len(steps)} in all. Pick the concepts that go on to final art.",
        "---",
        "",
        "## Contents",
        "",
        "# The call",
        "",
        f"{TODO} The verdict: the first sentence states the call and its price, for example how many "
        "concepts go on to final art and what the redraw costs (US$0.45). One more sentence at most. "
        "The reader must not have to work out the trade from numbers in different sections.",
        "",
        "## Answers",
        "",
    ]
    for n, s in enumerate(steps, 1):
        pick = ("Every option kept and why, in one line" if s["kind"] == "set"
                else "The recommended option and why, in one line")
        head += [f"Q{n} {KINDS[s['kind']]}: {s['question']}",
                 f": {TODO} {pick}. A choice made at a tie is reported as a tie and is not recommended.", ""]
    head += ["# The questions", "",
             "Each question is one outline step. The images under it are the concepts its options name.", ""]
    body = []
    for n, s in enumerate(steps, 1):
        q = [f"## Q{n} {KINDS[s['kind']]}: {s['question']} :: {s['step']} | "
             f"{len(s['options'])} options", "",
             f"{TODO} The crux in plain words: what turns on this choice, with a number (a cost, a count, a likelihood).",
             "", HOW[s["kind"]], ""]
        for letter, o in zip(LETTERS, s["options"]):
            q.append(f"{letter}) {o['label']}: {', '.join(o['ids'])}")
        q += ["", ":::gallery"]
        for i in dict.fromkeys(i for o in s["options"] for i in o["ids"]):
            if i not in uris:
                uris[i] = encode(cdir / f"{i}.png")
            q.append(f"![{i}]({uris[i]})")
        q += [":::", ""]
        body.append("\n".join(q))
    return "\n".join(head) + "\n" + "\n".join(body)


def size_warning(total: int, sizes: dict[str, int], limit: int = WARN_BYTES) -> str | None:
    if total <= limit:
        return None
    top = sorted(sizes, key=sizes.get, reverse=True)[:3]
    return (f"warning: the brief is {total / 2**20:.1f} MB, over {limit / 2**20:.0f} MB. Largest questions: "
            + ", ".join(f"{q} ({sizes[q] / 2**20:.1f} MB)" for q in top))


def brief_skill() -> Path:
    """The peakstate-brief companion skill: DECK_PEAKSTATE_BRIEF (its folder), else the installed skill."""
    return Path(os.environ.get("DECK_PEAKSTATE_BRIEF") or Path.home() / ".claude" / "skills" / "peakstate-brief").expanduser()


def render(deck: Path) -> tuple[bool, list[str]]:
    """Render and lint Working/select-brief.md. Returns (ready, messages)."""
    md = deck / "Working" / "select-brief.md"
    if not md.is_file():
        raise BriefError("no Working/select-brief.md yet. Write it with: bin/deck select-brief <deck> <outline.json>")
    src = md.read_text()
    left = src.count(TODO)
    msgs = [f"brief {md.relative_to(deck)}"]
    # ponytail: sized on the markdown; the HTML adds only the fixed brief runtime.
    w = size_warning(len(src.encode()), _sizes(src))
    if w:
        msgs.append(w)
    skill = brief_skill()
    builder, lint = skill / "assets" / "build-brief.mjs", skill / "assets" / "brief-lint.py"
    node = shutil.which("node")
    html = md.with_suffix(".html")
    if not builder.is_file() or not node:
        why = "the peakstate-brief companion skill is not installed" if not builder.is_file() else "node is not installed"
        msgs.append(f"not ready: {why}, so only the markdown was written. Install it and run "
                    "bin/deck select-brief <deck> to render the HTML.")
        return False, msgs + _drop_stale(deck, html)
    # Only a ready brief may change round history: build-brief.mjs records every build, so a draft
    # with placeholders or lint defects would become a round and the first ready brief would diff
    # against it. Restore the history as it was before this build, minus any placeholder history.
    side = html.with_name(html.name + ".rounds.json")
    kept = side.read_text() if side.is_file() else None
    if kept is not None and TODO in kept:
        side.unlink()
        kept = None
    def restore():
        side.write_text(kept) if kept is not None else side.unlink(missing_ok=True)
    r = subprocess.run([node, str(builder), str(md), str(html)], capture_output=True, text=True)
    if r.returncode != 0:
        restore()
        msgs.append(f"not ready: build-brief.mjs failed: {(r.stderr or r.stdout).strip()[-400:]}")
        return False, msgs + _drop_stale(deck, html)
    msgs.append(f"wrote {html.relative_to(deck)}")
    lr = subprocess.run([sys.executable, str(lint), str(html)], capture_output=True, text=True)
    lint_out = lr.stdout.strip()
    own = [] if left else readiness(src)
    msgs += [f"not ready: {m}" for m in own]
    if left:
        msgs.append(f"not ready: {left} {TODO} placeholder(s) left in {md.relative_to(deck)}. "
                    "Fill them, then run bin/deck select-brief <deck>.")
    if lr.returncode != 0:
        msgs.append(f"not ready: {lint_out}")
    elif not left and not own:
        msgs.append(lint_out)
        msgs.append(f"ready: {html.relative_to(deck)}")
    ready = not left and not own and lr.returncode == 0
    if not ready:
        restore()
    return ready, msgs


# A number not glued to a letter or hyphen on its left, so concept ids like s02a or hook-2 do not count.
NUMBER = re.compile(r"(?<![A-Za-z0-9_-])\d")
PRICE = re.compile(r"[$€£]\s?\d|\d[\d.,]*\s?(?:USD|AUD|dollars?|cents?)\b", re.I)


def readiness(src: str) -> list[str]:
    """The author's markdown, checked where brief-lint.py cannot be exact: its crux rule counts any
    digit in the rendered section (option ids, prior-round diff text), and it does not read the
    verdict's first sentence."""
    out, sec, first = [], None, True
    verdict = None
    for line in src.splitlines():
        if line.startswith("#"):
            sec, first = line, True
            continue
        if not line.strip() or not first or sec is None:
            continue
        first = False
        if sec == "# The call":
            verdict = line
        elif re.match(r"## Q\d+ ", sec) and not NUMBER.search(line):
            out.append(f"{sec[3:].split(' ', 1)[0]}: the crux needs a number (a cost, a count, a likelihood) "
                       "outside concept ids")
    head = re.split(r"(?<=[.!?])\s", (verdict or "").strip(), maxsplit=1)[0]
    if not PRICE.search(head):
        out.append("the verdict's first sentence must state the call and its price (for example US$0.45)")
    return out


def _drop_stale(deck: Path, html: Path) -> list[str]:
    """An HTML that was not rebuilt from the current markdown is stale: delete it and say so."""
    if not html.is_file():
        return []
    html.unlink()
    return [f"removed the stale {html.relative_to(deck)}: it did not match the markdown"]


def _sizes(md: str) -> dict[str, int]:
    """Bytes per `## Qn` section of an existing brief, for the size warning."""
    out, cur = {}, None
    for line in md.splitlines(keepends=True):
        if line.startswith("## Q") and line[4:5].isdigit():
            cur = line[3:].split(" ", 1)[0]
        elif line.startswith("#") and not line.startswith("## Q"):
            cur = None
        if cur:
            out[cur] = out.get(cur, 0) + len(line.encode())
    return out


def write(deck: Path, outline: Path, force: bool) -> None:
    md = deck / "Working" / "select-brief.md"
    if md.exists() and not force:
        raise BriefError(f"{md.relative_to(deck)} exists and may hold your answers. "
                         "Render it with bin/deck select-brief <deck>, or regenerate it with --force")
    text = build(deck, load_outline(outline))
    md.parent.mkdir(parents=True, exist_ok=True)
    tmp = md.with_suffix(".md.tmp")
    tmp.write_text(text)
    tmp.replace(md)
    # A regenerated brief starts a fresh round history: the old sections may be gone.
    md.with_suffix(".html.rounds.json").unlink(missing_ok=True)
