"""The provenance block for a deck's references page, from the kit's author line.

Reads <deck>/Working/author.json ({"author", "attribution_lead"}) and returns the
<dl class="prov"> block (no References row: the references page is that line, slides/README.md).
Fields may hold [label](https-or-relative-target) links. The wording of the Attribution sentence is fixed here, so
every deck says the same thing. Standard library only."""
import html
import json
import re
from pathlib import Path


class ProvenanceError(Exception):
    pass


_LINK = re.compile(r"\[([^\]]+)\]\(((?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+)\)")  # up to two paren levels in a target


def _target_ok(t):
    """https URL, or a relative path (no scheme, not rooted, no parent steps)."""
    if t.startswith("https://"):
        return True
    return not (re.match(r"[A-Za-z][A-Za-z0-9+.-]*:", t) or t.startswith(("/", "\\", "#", "~"))
                or ".." in t.split("/") or "\\" in t)


def rich(text):
    """Escape the text, and turn [label](target) into an anchor when the target is an https URL
    or a relative path. Anything else is refused: no absolute local paths, no other schemes."""
    out, pos = [], 0
    for m in _LINK.finditer(text):
        label, target = m.groups()
        if not _target_ok(target):
            raise ProvenanceError(f"link target not allowed (https or relative only): {target}")
        out.append(html.escape(text[pos:m.start()], quote=False))
        out.append(f'<a href="{html.escape(target, quote=True)}">{html.escape(label, quote=False)}</a>')
        pos = m.end()
    out.append(html.escape(text[pos:], quote=False))
    return "".join(out)


def load_author(deck):
    path = Path(deck) / "Working" / "author.json"
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        raise ProvenanceError(f"no readable {path.name} in Working/: create Working/author.json in this deck (bin/deck init copies it from the kit), shaped {{\"author\": \"A. Writer\", \"attribution_lead\": \"Concepts, arc, and stories written by A. Writer.\"}}")
    if not isinstance(data, dict) or not all(isinstance(data.get(k), str) and data[k].strip()
                                             for k in ("author", "attribution_lead")):
        raise ProvenanceError("author.json needs non-empty text for author and attribution_lead")
    try:
        mode = json.loads((Path(deck) / "deck.json").read_text()).get("mode")
    except (OSError, ValueError, AttributeError):
        mode = None
    return {**data, "mode": mode}


def attribution(author, model, spec, date, drew):
    """The lead, then the fixed elaboration sentence, then what the image model drew."""
    a = author["author"].strip()
    # Only an illustrated deck has approved slide concepts; a drawn deck came from the spec alone.
    src = f"{spec} and {a}'s approved slide concepts" if author.get("mode") == "illustrated" else spec
    return (f"{author['attribution_lead'].strip()} Elaborated in draft by Claude ({model}) with the "
            f"peakstate-deck skill from {src} ({date}). {drew}")


def block(author, model, spec, date, drew, limitations):
    rows = [("Attribution", attribution(author, model, spec, date, drew)),
            ("Accountable", author["author"].strip()),
            ("Limitations", limitations)]
    body = "".join(f"<dt>{k}</dt><dd>{rich(v)}</dd>" for k, v in rows)
    return f'<dl class="prov">{body}</dl>'
