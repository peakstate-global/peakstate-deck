"""The provenance block for a deck's references page, from the kit's author line.

Reads <deck>/Working/author.json ({"author", "attribution_lead"}) and returns the
<dl class="prov"> block. The wording of the Attribution sentence is fixed here, so
every deck says the same thing. Standard library only."""
import html
import json
from pathlib import Path


class ProvenanceError(Exception):
    pass


def load_author(deck):
    path = Path(deck) / "Working" / "author.json"
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        raise ProvenanceError(f"no readable {path.name} in Working/: add author.json to the kit and re-init")
    if not isinstance(data, dict) or not all(isinstance(data.get(k), str) and data[k].strip()
                                             for k in ("author", "attribution_lead")):
        raise ProvenanceError("author.json needs non-empty text for author and attribution_lead")
    return data


def attribution(author, model, spec, date, drew):
    """The lead, then the fixed elaboration sentence, then what the image model drew."""
    a = author["author"].strip()
    return (f"{author['attribution_lead'].strip()} Elaborated in draft by Claude ({model}) with the "
            f"peakstate-deck skill from {spec} and {a}'s approved slide concepts ({date}). {drew}")


def block(author, model, spec, date, drew, limitations, references):
    rows = [("Attribution", attribution(author, model, spec, date, drew)),
            ("Accountable", author["author"].strip()),
            ("Limitations", limitations), ("References", references)]
    body = "".join(f"<dt>{k}</dt><dd>{html.escape(v, quote=False)}</dd>" for k, v in rows)
    return f'<dl class="prov">{body}</dl>'
