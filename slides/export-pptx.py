#!/usr/bin/env python3
"""Export a deck built with this skill to PowerPoint, with EDITABLE native text.

    python3 slides/export-pptx.py --deck /abs/path/to/index.html

If this Python lacks python-pptx, the script re-runs itself under the venv the README installs
($XDG_DATA_HOME/peakstate-deck/venv, or ~/.local/share/peakstate-deck/venv), and finds playwright
under that folder's node/ unless DECK_NODE_ROOT says otherwise.

--deck takes any deck that wires up the same ?export layout dump; the output is the deck folder's
name plus "-editable.pptx" ("-editable-stacked.pptx" under --layers stacked), written beside the deck (this script may sit in a plugin cache that an
update replaces). Relative image sources resolve against the
DECK, so a deck anywhere on disk exports.

This lives with the slide rig rather than with any one deck, because every deck built on
deck-stage.js exports the same way and a copy per project goes stale.

The deck itself does the hard part: opened with ?export it measures its own laid-out geometry
and emits it as JSON (see dumpLayout in shift-keynote-deck.html). This script turns that JSON
into real PowerPoint shapes — rounded rectangles for the cards and bars, pictures for the two
SVG diagrams and the illustration, and text boxes you can edit in PowerPoint.

STATES AND HIDDEN SLIDES. A deck can carry states: several frames sharing one slide number,
where only one of them prints. PowerPoint has no such thing, so for now each state is exported
as its OWN slide, and the entry and exit animations are dropped — a state slide gets the Morph
transition instead, which is the closest PowerPoint has to the same idea. A slide the reviewer
hid is exported as a HIDDEN PowerPoint slide, so it is still in the file and still skipped in
the show. Presenter notes travel into the notes field either way.

Fidelity is close but not pixel-perfect: PowerPoint's line breaking differs from the browser's,
so a long heading may wrap a word earlier. For a pixel-perfect handout, print the HTML deck to
PDF instead (shift-keynote-deck.pdf) — this file exists so the text can be edited off this machine.
"""
from __future__ import annotations

import base64
import functools
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import zipfile
from html.parser import HTMLParser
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


try:
    import pptx  # noqa: F401
except ImportError:
    _venv_py = data_dir() / "venv" / "bin" / "python"
    # Compare unresolved paths: a venv python is a symlink to the system one.
    if (__name__ == "__main__" and _venv_py.exists()
            and not os.environ.get("PEAKSTATE_DECK_REEXEC")
            and os.path.abspath(sys.executable) != str(_venv_py)):
        os.environ["PEAKSTATE_DECK_REEXEC"] = "1"
        os.execv(str(_venv_py), [str(_venv_py), os.path.abspath(sys.argv[0]), *sys.argv[1:]])
    if __name__ == "__main__":
        sys.exit(f"python-pptx is not installed for {sys.executable}, and there is no venv "
                 f"at {_venv_py}. Install it as \"PowerPoint export prerequisites\" in the "
                 f"README says.")
    raise

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.oxml import parse_xml
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt

HERE = Path(__file__).parent
# --deck <file> exports any deck that implements ?export/dumpLayout — the SHIFT deck, the W1-W13
# ways-of-working deck, and the consolidated great-AI-shifts deck all reuse the same measuring
# routine. Takes a filename or a relative path, so decks outside this folder work too.
def flag(name: str, default: str | None = None) -> str | None:
    """The value after --name, or default.

    Bounds-checked on purpose: `--deck` at the end of the line, or `--theme --public`,
    used to read the next flag as a value and fail much later with a confusing message.
    """
    if name not in sys.argv:
        return default
    i = sys.argv.index(name) + 1
    if i >= len(sys.argv) or sys.argv[i].startswith("--"):
        sys.exit(f"{name} needs a value")
    return sys.argv[i]


def presenter_notes(script: str | None, note: str | None, sources: str | None = None) -> str:
    """PowerPoint's one notes field, carrying both a narration script and the
    speaker note. Ticket #28: script first, a rule, then the note. A deck with
    no script (the common case today) keeps the plain note, unchanged. The
    sources field, never spoken, goes last under its own rule and label, so the
    presenter can tell it from the note."""
    script = (script or "").strip()
    note = note or ""
    out = f"SCRIPT:\n{script}\n\n---\n\nNOTES:\n{note}" if script else note
    sources = (sources or "").strip()
    return f"{out}\n\n---\n\nSOURCES (NOT SPOKEN):\n{sources}" if sources else out


DECK = HERE / flag("--deck", "shift-keynote-deck.html")
if not DECK.exists():
    sys.exit(f"no deck at {DECK}. Pass --deck /abs/path/to/index.html")
# --public exports the public-sector cut of the SHIFT deck (?public): four inversions re-metered
# for an agency, three extra pressures appended. Other decks ignore it.
PUBLIC = "--public" in sys.argv
NAME = DECK.parent.name if DECK.stem == "index" else DECK.stem
# --layers flat (default) puts one picture, the flat illustration, where a layer stack sits;
# --layers stacked puts one picture per base layer. Flat is the default because four 2K RGBA
# PNGs make a large file. The two write different names so one never overwrites the other.
LAYERS = flag("--layers", "flat")
if LAYERS not in ("flat", "stacked"):
    sys.exit("--layers takes flat or stacked")
OUT = DECK.parent / (f"{NAME}-public-editable.pptx" if PUBLIC
                     else f"{NAME}-editable-stacked.pptx" if LAYERS == "stacked"
                     else f"{NAME}-editable.pptx")
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# The deck's own coordinate space. Older decks (SHIFT, ways-of-working) are
# 1600x900 and uniformly dark, and their dumps say nothing about either, so these
# stay the fallback. A dump that carries "canvas" and per-slide "bg" (any deck
# scaffolded by bin/deck does, at 1920x1080) overrides them in main().
PX_W, PX_H = 1600, 900
EMU_PER_PX = int(Inches(13.333) / PX_W)  # 16:9 at 13.333in wide
PT_PER_PX = 72 * 13.333 / PX_W         # 1 deck px in points
BG = RGBColor(0x0D, 0x16, 0x26)        # --bg


def css_rgb(value: str, fallback: RGBColor) -> RGBColor:
    """'rgb(245, 240, 232)' / 'rgba(...)' / '#F5F0E8' -> RGBColor."""
    if not value:
        return fallback
    m = re.match(r"rgba?\(([^)]+)\)", value.strip())
    if m:
        parts = [p.strip() for p in m.group(1).replace("/", ",").split(",")]
        try:
            r, g, b = (int(round(float(p))) for p in parts[:3])
        except ValueError:
            return fallback
        # fully transparent means "whatever is behind", which for a slide is nothing
        if len(parts) > 3:
            try:
                if float(parts[3]) == 0:
                    return fallback
            except ValueError:
                pass
        return RGBColor(r, g, b)
    m = re.match(r"#([0-9a-fA-F]{6})$", value.strip())
    return RGBColor.from_string(m.group(1).upper()) if m else fallback
ALIGN = {"center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT, "justify": PP_ALIGN.JUSTIFY}


SHAPE_HINTS = {
    "snip": MSO_SHAPE.SNIP_1_RECTANGLE,   # one cut corner — the products language
    "chevron": MSO_SHAPE.CHEVRON,         # notched left, point right — ways of working
    "pentagon": MSO_SHAPE.PENTAGON,       # flat left, point right — the head of a run
}


def flip_h(shape) -> None:
    """Mirror a shape horizontally. python-pptx exposes no API for this."""
    shape.element.spPr.xfrm.set("flipH", "1")


def strip_theme_style(shape) -> None:
    """Drop the <p:style> reference an AutoShape is born with.

    It carries <a:effectRef idx="2"> — the theme's drop shadow — which is
    reapplied even when the shape sets an empty <a:effectLst/>. Every card in
    this deck came out with a shadow the design system explicitly avoids. The
    fill, line and font are all set explicitly here anyway, so the whole
    reference is dead weight.
    """
    style = shape.element.find(qn("p:style"))
    if style is not None:
        shape.element.remove(style)


def pill(shape) -> None:
    """Push a rounded rectangle's corner radius to its maximum — a pill."""
    try:
        shape.adjustments[0] = 0.5
    except (IndexError, ValueError):
        pass


def rotate_text(shape) -> None:
    """Stand a text frame on end (bottom-to-top).

    A CSS writing-mode:vertical-rl box is tall and narrow; PowerPoint has no
    such thing, so the label came out as one letter per line. Rotating the body
    and swapping the box's own width and height about its centre puts it back.
    """
    tf = shape.text_frame
    tf._bodyPr.set("vert", "vert270")
    tf.word_wrap = False
    el = shape.element
    x, y = el.spPr.xfrm.off.x, el.spPr.xfrm.off.y
    cx, cy = el.spPr.xfrm.ext.cx, el.spPr.xfrm.ext.cy
    el.spPr.xfrm.off.x = int(x + (cx - cy) / 2)
    el.spPr.xfrm.off.y = int(y + (cy - cx) / 2)
    el.spPr.xfrm.ext.cx, el.spPr.xfrm.ext.cy = cy, cx


# ── The theme: layout names and font families ─────────────────────────────────
# --theme <name|path|none>, or DECK_THEME in the environment. A value with a path
# separator, or starting with ~ or ., is a path: a folder holding theme.json (or the file). A name is a brand kit in the config folder,
# <config>/themes/<name>/.
# With neither, the theme.json the deck carries beside --deck. With nothing
# found, or --theme none, the built-in default: Inter named and embedded.
GENERIC_FACES = {"serif", "sans-serif", "monospace", "cursive", "fantasy",
                 "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace"}
CONFIG = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "peakstate-deck"
DEFAULT_FONTS = {"faces": ["Inter"], "fallbackFace": "Inter", "embed": {"Inter": "Inter-{}.ttf"}}


def load_theme() -> tuple[dict, str | None]:
    """The theme, and the kit folder name its fonts/ is looked up under."""
    arg = flag("--theme", os.environ.get("DECK_THEME"))
    if arg == "none":
        return {}, None
    if arg:
        # A bare name is never read as a path in the working directory.
        given = Path(arg).expanduser()
        as_path = os.sep in arg or "/" in arg or arg.startswith(("~", "."))
        cands = ((given, given / "theme.json") if as_path else ()) + (
            CONFIG / "themes" / arg / "theme.json",)
    else:
        cands = (DECK.parent / "theme.json",)
    for cand in cands:
        if cand.is_file():
            try:
                theme = json.loads(cand.read_text())
            except json.JSONDecodeError as e:
                sys.exit(f"{cand} is not valid JSON: {e}")
            # A theme carried beside the deck has no kit folder, so its name stands in.
            kit = theme.get("name") if cand == DECK.parent / "theme.json" else cand.parent.name
            return theme, kit
    if arg:
        sys.exit(f"no theme.json for --theme {arg}. Tried: " + ", ".join(str(c) for c in cands))
    return {}, None


THEME, KIT_NAME = load_theme()
# No theme: the default faces, named and embedded. A theme with no fonts key
# trusts the deck's own font stack and embeds nothing.
_THEME_FONTS = THEME.get("fonts", {}) if THEME else DEFAULT_FONTS

# The theme names its families; everything else in a CSS font stack is a
# fallback the browser only reaches when the real one is missing. Take the first
# name and keep it, so PowerPoint asks for the same face the deck drew with.
KNOWN_FACES = tuple(_THEME_FONTS.get("faces", ()))
FALLBACK_FACE = _THEME_FONTS.get("fallbackFace", "Helvetica Neue")


def face(css_font_family: str | None) -> str:
    """'"Iowan Old Style", Georgia, serif' -> 'Iowan Old Style'."""
    if not css_font_family:
        return FALLBACK_FACE
    for part in css_font_family.split(","):
        name = part.strip().strip("\"'")
        for known in KNOWN_FACES:
            if name.lower() == known.lower():
                return known
    if not KNOWN_FACES:
        # No theme to match against, so trust the deck: the first real name in
        # the stack is the face it drew with.
        for part in css_font_family.split(","):
            name = part.strip().strip("\"'")
            if name and name.lower() not in GENERIC_FACES:
                return name
    return FALLBACK_FACE


# Naming the face is only half of it: a recipient without the font still sees a
# substitute. PowerPoint gives an embedded family four slots — regular, bold,
# italic, boldItalic — so the deck's finer weights (a 300 heading, Inter
# 500/600) are synthesised by the renderer from the nearest slot. Keep the fonts
# installed locally as well; embedding is for the people you send the file to.
# The fonts are referenced, never shipped in this repository. Each font file is
# searched for on its own, in this order, so a kit folder holding only its brand
# face still lets Inter be found further down the list.
def font_dirs() -> list[Path]:
    dirs = [os.environ.get("DECK_FONT_DIR"),
            DECK.parent / "fonts",
            CONFIG / "themes" / KIT_NAME / "fonts" if KIT_NAME else None,
            CONFIG / "fonts",
            HERE.parent / "fonts"]
    return [Path(d).expanduser() for d in dirs if d]


def find_font(filename: str) -> Path | None:
    return next((d / filename for d in font_dirs() if (d / filename).is_file()), None)


EMBED_FAMILIES = _THEME_FONTS.get("embed", {})
FONT_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/font"
SLOTS = (("regular", "Regular"), ("bold", "Bold"),
         ("italic", "Italic"), ("boldItalic", "BoldItalic"))


def embed_fonts(pptx_path: Path) -> None:
    """Rewrite the package in place with the three brand faces embedded."""
    import zipfile

    with zipfile.ZipFile(pptx_path) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}

    pres = parts["ppt/presentation.xml"].decode()
    if "embeddedFontLst" in pres:
        return

    rels = parts["ppt/_rels/presentation.xml.rels"].decode()
    next_id = max(int(n) for n in re.findall(r'Id="rId(\d+)"', rels)) + 1
    new_rels, font_list, n, missing = [], [], 0, []

    for family, pattern in EMBED_FAMILIES.items():
        entry = [f'<p:embeddedFont><p:font typeface="{family}" pitchFamily="18" charset="0"/>']
        for slot, suffix in SLOTS:
            src = find_font(pattern.format(suffix))
            if src is None:
                missing.append(pattern.format(suffix))
                continue
            n += 1
            parts[f"ppt/fonts/font{n}.fntdata"] = src.read_bytes()
            rid = f"rId{next_id}"
            next_id += 1
            new_rels.append(
                f'<Relationship Id="{rid}" Type="{FONT_REL}" Target="fonts/font{n}.fntdata"/>')
            entry.append(f'<p:{slot} r:id="{rid}"/>')
        entry.append("</p:embeddedFont>")
        if len(entry) > 2:
            font_list.append("".join(entry))

    if missing:
        print(f"  fonts not found, slots skipped: {', '.join(missing)}. Tried: "
              + ", ".join(str(d) for d in font_dirs()))
    if not font_list:
        print("  no fonts embedded")
        return

    parts["ppt/_rels/presentation.xml.rels"] = rels.replace(
        "</Relationships>", "".join(new_rels) + "</Relationships>").encode()

    ct = parts["[Content_Types].xml"].decode()
    if "fntdata" not in ct:
        # INSIDE <Types>. Matching the first ">" in the file lands on the end of
        # the <?xml?> declaration and puts the element outside the root.
        ct = re.sub(r"(<Types\b[^>]*>)",
                    r'\1<Default Extension="fntdata" ContentType="application/x-fontdata"/>',
                    ct, count=1)
        parts["[Content_Types].xml"] = ct.encode()

    # schema order: embeddedFontLst sits after notesSz, before defaultTextStyle
    pres = re.sub(r"(<p:notesSz[^>]*/>)",
                  r"\1<p:embeddedFontLst>" + "".join(font_list) + "</p:embeddedFontLst>",
                  pres, count=1)

    def set_attr(xml: str, name: str, value: str) -> str:
        """Set-or-replace. python-pptx's template already sets saveSubsetFonts,
        and a duplicated attribute makes the part unparseable."""
        if re.search(rf'<p:presentation\b[^>]*\b{name}="', xml):
            return re.sub(rf'({name}=")[^"]*(")', rf"\g<1>{value}\g<2>", xml, count=1)
        return xml.replace("<p:presentation ", f'<p:presentation {name}="{value}" ', 1)

    pres = set_attr(pres, "embedTrueTypeFonts", "1")
    pres = set_attr(pres, "saveSubsetFonts", "0")
    parts["ppt/presentation.xml"] = pres.encode()

    with zipfile.ZipFile(pptx_path, "w", zipfile.ZIP_DEFLATED) as zout:
        for name, data in parts.items():
            zout.writestr(name, data)
    print(f"  embedded {n} font files")


def accent_underline(run, hexcode: str) -> None:
    """A heavy underline in the accent colour, under text that keeps its own.

    The deck draws its one signal as a CSS background gradient, which has no
    computed property the dumper can read — so those five marks arrived in
    PowerPoint as run splits with no formatting at all, and the emphasis was
    silently gone. python-pptx exposes u= but not the underline fill, so the
    fill element is built by hand.
    """
    rPr = run.font._rPr
    rPr.set("u", "heavy")
    fill = rPr.makeelement(qn("a:uFill"), {})
    solid = rPr.makeelement(qn("a:solidFill"), {})
    clr = rPr.makeelement(qn("a:srgbClr"), {"val": hexcode})
    solid.append(clr)
    fill.append(solid)
    rPr.append(fill)


def bullet(para) -> None:
    """A real bullet glyph — python-pptx exposes no API for list formatting."""
    pPr = para._p.get_or_add_pPr()
    pPr.set("marL", "171450")
    pPr.set("indent", "-171450")
    ch = pPr.makeelement(
        "{http://schemas.openxmlformats.org/drawingml/2006/main}buChar", {"char": "\u2022"})
    pPr.append(ch)


def rgb(css, over=None):
    """CSS colour -> RGBColor.

    PowerPoint fills are opaque, so a translucent CSS fill must be composited
    against whatever sits behind it. Without `over`, rgba(169,61,26,.16) — a
    faint tint of sienna on sand — arrives as full-strength sienna and swallows
    the text sitting on it.
    """
    if not css:
        return None
    m = re.match(r"rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?", css)
    if not m or (m.group(4) is not None and float(m.group(4)) == 0):
        return None
    r, g, b = (float(m.group(k)) for k in (1, 2, 3))
    a = float(m.group(4)) if m.group(4) is not None else 1.0
    if a < 1 and over is not None:
        r, g, b = (c * a + o * (1 - a) for c, o in zip((r, g, b), (over[0], over[1], over[2])))
    return RGBColor(*(int(round(v)) for v in (r, g, b)))


NS_MC = "http://schemas.openxmlformats.org/markup-compatibility/2006"
NS_P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main"
# The morph namespace ends in /2015/09/main. Without the "09" PowerPoint does
# not recognise the Choice, drops to the Fallback, and every build fades.
# Taken from a file PowerPoint itself wrote, not from documentation.
NS_P159 = "http://schemas.microsoft.com/office/powerpoint/2015/09/main"
MORPH_MS = 700          # PowerPoint's morph is coarser than the deck's; 700 reads even

def morph(slide) -> None:
    """Give a slide the Morph transition, the closest PowerPoint has to a state change.

    python-pptx has no transition API, so this is the XML PowerPoint itself writes: the
    morph element lives in a 2015 namespace, wrapped in AlternateContent so an older
    reader falls back to a fade rather than refusing the file. Schema order puts the
    transition after clrMapOvr, which is where appending lands it.
    """
    P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
    # One source for these, so the URI cannot drift between the constant and the
    # string that is actually written. It already did: the constant was correct
    # and this dict was not, and every build fell back to a fade.
    NS = {'mc': NS_MC, 'p14': NS_P14, 'p159': NS_P159}
    xml = (
        '<mc:AlternateContent xmlns:mc="{mc}" xmlns:p="{p}">'
        '<mc:Choice xmlns:p159="{p159}" Requires="p159">'
        '<p:transition spd="slow" xmlns:p14="{p14}" p14:dur="{ms}">'
        '<p159:morph option="byObject"/>'
        '</p:transition>'
        '</mc:Choice>'
        '<mc:Fallback>'
        '<p:transition spd="slow"><p:fade/></p:transition>'
        '</mc:Fallback>'
        '</mc:AlternateContent>'
    ).format(ms=MORPH_MS, p=P, **NS)
    # The namespaces this needs on the slide root are added AFTER the file is
    # saved, by declare_morph_namespaces. lxml cannot add a namespace
    # DECLARATION to an element it has already built: it writes it as an
    # ordinary attribute in the xmlns namespace, which is not valid XML, and
    # PowerPoint repairs such a file by deleting every slide that carries one.
    slide._element.append(parse_xml(xml))



# ── Layouts: the background and the branding live in the master ───────────────
# A deck built here runs on a small number of surfaces — this one has two, dark
# and light. Copying a full-bleed rectangle and a brand mark onto all 38 slides
# makes 38 things to keep in sync; putting them on a LAYOUT makes one. Change the
# dark colour in the master and every dark slide follows.
LAYOUT_NAMES = tuple(THEME.get("layoutNames", ()))
COLOUR_TOLERANCE = 8          # two surfaces this close are the same surface


def _near(a, b, tol=COLOUR_TOLERANCE):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


def surfaces(slides):
    """The deck's own surfaces, commonest first, deduped within a tolerance."""
    counts = {}
    for s in slides:
        c = css_rgb(s.get("bg"), BG)
        key = (c[0], c[1], c[2])
        for seen in counts:
            if _near(seen, key):
                counts[seen] += 1
                break
        else:
            counts[key] = 1
    return [RGBColor(*k) for k, _ in sorted(counts.items(), key=lambda kv: -kv[1])]


def clear_layout(layout) -> None:
    """Strip a stock layout back to nothing, so what we add is all there is."""
    tree = layout.shapes._spTree
    for sp in list(tree):
        if sp.tag.endswith("}sp") or sp.tag.endswith("}pic") or sp.tag.endswith("}graphicFrame"):
            tree.remove(sp)


def adopt(layout, shape, source_slide, first=False):
    """Move a finished shape from a scratch slide onto a layout.

    python-pptx can read a layout's shapes but not add to them, so the shape is
    built where the library will build it and then moved. A picture also carries
    a relationship id that points into the SLIDE's part, so the image is related
    to the layout as well and the id rewritten, or the layout renders a grey box
    with a red cross.
    """
    el = shape._element
    el.getparent().remove(el)
    tree = layout.shapes._spTree
    tree.insert(2, el) if first else tree.append(el)      # 2 = after nvGrpSpPr/grpSpPr
    for blip in el.iter(qn("a:blip")):
        old_id = blip.get(qn("r:embed"))
        if not old_id:
            continue
        image_part = source_slide.part.related_part(old_id)
        blip.set(qn("r:embed"), layout.part.relate_to(image_part, RT.IMAGE))
    return el


def build_layouts(prs, colours):
    """One layout per surface, each with its own full-bleed background.

    python-pptx cannot mint a layout, so two stock ones are emptied and reused.
    Two is what this deck needs; a third surface keeps its own rectangle and is
    named in the summary rather than silently rendered on the wrong ground.
    """
    scratch = prs.slides.add_slide(prs.slide_layouts[6])
    out = {}
    # One layout per surface the deck actually uses, up to three. A surface with
    # no layout keeps its own rectangle and is named in the summary.
    stock = (6, 5, 4)
    for i, colour in enumerate(colours[:3]):
        lay = prs.slide_layouts[stock[i]]
        clear_layout(lay)
        # A theme need not name every surface a deck turns out to use. With no
        # names from the theme, each layout is named for its own surface, never
        # for how common it is: a mostly white deck's first layout is "Light".
        if i < len(LAYOUT_NAMES):
            lay.name = LAYOUT_NAMES[i]
        elif LAYOUT_NAMES:
            lay.name = f"Surface {i + 1}"
        else:
            tone = "Dark" if sum(colour) < 384 else "Light"
            taken = [l.name for l in prs.slide_layouts]
            lay.name = tone if tone not in taken else f"{tone} {i + 1}"
        bg = scratch.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0,
                                      prs.slide_width, prs.slide_height)
        bg.fill.solid()
        bg.fill.fore_color.rgb = colour
        bg.line.fill.background()
        bg.shadow.inherit = False
        strip_theme_style(bg)
        adopt(lay, bg, scratch, first=True)
        out[(colour[0], colour[1], colour[2])] = lay
    return out, scratch


def lay_colour(layout):
    """The layout's own background colour, read back off the rectangle."""
    m = re.search(r'<a:srgbClr val="([0-9A-Fa-f]{6})"', layout._element.xml)
    if not m:
        return (0, 0, 0)
    v = m.group(1)
    return (int(v[0:2], 16), int(v[2:4], 16), int(v[4:6], 16))


def layout_for(layouts, colour):
    for key, layout in layouts.items():
        if _near(key, (colour[0], colour[1], colour[2])):
            return layout
    return None


def slide_number_field(shape) -> None:
    """Turn a text box into PowerPoint's own slide-number field.

    Typed text does not renumber when a slide is inserted; a field does. The
    deck marks which box holds the number, and this replaces its run with the
    field so the file behaves like one a person built.
    """
    from pptx.oxml.ns import qn as _qn
    r = shape.text_frame.paragraphs[0].runs[0]._r
    fld = parse_xml(
        '<a:fld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
        ' id="{B7C7E4B4-9C8A-4D0B-9E3E-1F2A3B4C5D6E}" type="slidenum">'
        '<a:t>1</a:t></a:fld>')
    fld.insert(0, r.find(_qn("a:rPr")))
    parent = r.getparent()
    parent.insert(list(parent).index(r), fld)
    parent.remove(r)


def unmatched_morphs(slides):
    """Named shapes that have no partner on the neighbouring slide.

    PowerPoint pairs shapes for a morph by name. A name present on one slide of a
    pair and missing on the next is a morph that silently does not happen, which
    is exactly the class of defect that is invisible until it is on a screen in
    front of a room.
    """
    def names(s):
        return {i["morphName"] for i in s["items"] if i.get("morphName")}
    out = []
    for a, b in zip(slides, slides[1:]):
        if not (a.get("state") and a.get("state") == b.get("state")):
            continue
        for n in names(a) ^ names(b):
            out.append(f"{n} between slides {a['index']} and {b['index']}")
    return out


def track(run, item) -> None:
    """Carry the deck's letter-spacing onto a run.

    PowerPoint measures tracking in hundredths of a point on rPr/@spc. Dropping
    it makes every tracked line — the wordmark, the eyebrows, the numerals —
    arrive noticeably tighter than the deck draws them.
    """
    px = item.get("spacing") or 0
    if abs(px) > 0.01:
        run.font._rPr.set("spc", str(int(round(px * PT_PER_PX * 100))))


def name_for_morph(shape, item) -> None:
    """Give a shape the name the deck asked for.

    PowerPoint's morph pairs shapes between two slides by NAME, and a name that
    begins `!!` forces the pair even when the text inside differs. Without it a
    sentence exported as one shape has nothing to morph into, so it fades out and
    the next one fades in — which is what the deck was doing before the parts of
    the sentence were exported separately.
    """
    n = item.get("morphName")
    if n:
        shape._element._nvXxPr.cNvPr.set("name", n)


def validate_package(pptx_path: Path):
    """Every XML part must parse, and none may carry a junk namespace.

    This exists because a file was shipped that PowerPoint offered to repair, and
    repairing meant deleting nine slides. The cause was lxml writing
    `ns0:p14="..."` — an attribute in the xmlns namespace, which is not valid
    XML — when asked to add a namespace declaration to an element it had already
    built. The output looked fine to every check that existed at the time.

    Checking the saved package catches that shape of mistake and any other that
    produces XML a reader will refuse, whatever wrote it. It costs a second.
    """
    from xml.dom.minidom import parseString
    problems = []
    with zipfile.ZipFile(pptx_path) as z:
        for name in z.namelist():
            if not name.endswith((".xml", ".rels")):
                continue
            data = z.read(name)
            try:
                parseString(data)
            except Exception as e:
                problems.append((name, f"will not parse: {e}"))
                continue
            if b"ns0:" in data or b'xmlns="http://www.w3.org/2000/xmlns/"' in data:
                problems.append((name, "carries a junk namespace declaration"))
    return problems


def declare_morph_namespaces(pptx_path: Path) -> int:
    """Declare p14 and p159 on every slide that carries a morph, in the SAVED file.

    PowerPoint writes these on the slide root and lists them as ignorable.
    Without that a reader may drop the whole AlternateContent block, and it does:
    the morph sits in the file, schema-valid, and never applies.

    It happens on the packaged XML because the alternative is asking lxml to add
    a namespace declaration to an element it has already built, which it cannot
    do — it emits `ns0:p14="..."` instead, and a file with that in it is one
    PowerPoint offers to repair by deleting the slides that carry it.
    """
    tmpf = pptx_path.with_suffix(".tmp.pptx")
    touched = 0
    with zipfile.ZipFile(pptx_path) as zin, zipfile.ZipFile(tmpf, "w", zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            if info.filename.startswith("ppt/slides/slide") and b"p159:morph" in data:
                text = data.decode("utf-8")
                tag = re.search(r"<p:sld\b[^>]*>", text)
                if tag and "xmlns:p159" not in tag.group(0):
                    fixed = tag.group(0)[:-1] + (
                        f' xmlns:mc="{NS_MC}" xmlns:p14="{NS_P14}" xmlns:p159="{NS_P159}"'
                        ' mc:Ignorable="p14 p159">')
                    data = text.replace(tag.group(0), fixed, 1).encode("utf-8")
                    touched += 1
            zout.writestr(info, data)
    tmpf.replace(pptx_path)
    return touched


def hide(slide) -> None:
    """A hidden slide stays in the file and is skipped in the show."""
    slide._element.set('show', '0')


def layout() -> list[dict]:
    """The deck's own measurement of itself, taken in a real browser.

    Headless Chrome with --dump-dom was the original route and it became
    unreliable: it shares the running browser's profile, and its virtual-time
    budget expires on a page that has not finished booting, so the dump comes
    back either empty or not at all. Playwright drives its own browser and waits
    for the page to say it is ready, which is the difference between "usually"
    and "always".
    """
    script = r"""
    const { chromium } = require('playwright');
    (async () => {
      const [url, out] = process.argv.slice(2);
      const b = await chromium.launch();
      const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
      await p.goto(url, { waitUntil: 'networkidle' });
      // attached, not visible: the layout arrives as a <script> tag, which is
      // never visible and would time out on the default state.
      await p.waitForSelector('#layout', { state: 'attached', timeout: 60000 });
      const json = await p.$eval('#layout', el => el.textContent);
      require('fs').writeFileSync(out, json);
      await b.close();
    })();
    """
    # node resolves a require against the SCRIPT's folder, not the working
    # directory, so the runner is written where playwright is installed.
    root = node_root()
    assert (root / "node_modules" / "playwright").exists(), (
        f"playwright is not installed for node under {root}. Looked in DECK_NODE_ROOT, then "
        f"{data_dir() / 'node'}, then /tmp. Install it as \"PowerPoint export prerequisites\" "
        f"in the README says, or set DECK_NODE_ROOT to a folder that has it.")
    with tempfile.TemporaryDirectory(dir=root) as d:
        js, js_out = Path(d) / "dump.js", Path(d) / "layout.json"
        js.write_text(script, encoding="utf-8")
        url = DECK.as_uri() + ("?export&public" if PUBLIC else "?export")
        r = subprocess.run(["node", str(js), url, str(js_out)],
                           capture_output=True, text=True, cwd="/tmp")
        assert js_out.exists(), (
            "the deck did not emit its layout. Is ?export still wired up, and is "
            f"playwright installed for node under {root}?\n" + r.stderr[-600:])
        return json.loads(js_out.read_text(encoding="utf-8"))


class _Ancestors(HTMLParser):
    """For every <svg> start tag in the deck: its offset and the classes of the elements
    that enclose it."""
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
            "source", "track", "wbr"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.stack: list[tuple[str, list[str]]] = []
        self.svgs: list[tuple[tuple[int, int], set[str]]] = []

    def handle_starttag(self, tag, attrs):
        if tag == "svg":
            self.svgs.append((self.getpos(), {c for _, cs in self.stack for c in cs}))
        if tag not in self.VOID:
            self.stack.append((tag, (dict(attrs).get("class") or "").split()))

    def handle_startendtag(self, tag, attrs):
        if tag == "svg":
            self.svgs.append((self.getpos(), {c for _, cs in self.stack for c in cs}))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break


@functools.cache
def _deck_svgs() -> tuple[str, list[tuple[int, set[str]]]]:
    doc = DECK.read_text(encoding="utf-8")
    parser = _Ancestors()
    parser.feed(doc)
    starts = [0]
    for line in doc.splitlines(keepends=True):
        starts.append(starts[-1] + len(line))
    return doc, [(starts[line - 1] + col, classes) for (line, col), classes in parser.svgs]


def svg_ancestors(markup: str) -> set[str]:
    """Classes of the elements around this SVG in the deck, found by its first long
    attribute value (path data survives the browser's re-serialisation). Empty if not found."""
    # Only path data: any other long value (xmlns, a URL) repeats across diagrams.
    m = re.search(r'\b(?:d|points)="([^"]{24,})"', markup)
    if not m:
        return set()
    doc, svgs = _deck_svgs()
    at = doc.find(m.group(1)[:200])
    before = [classes for offset, classes in svgs if offset <= at]
    return before[-1] if at >= 0 and before else set()


def svg_styles(markup: str = "") -> str:
    """Lift the deck's own SVG rules so a standalone render looks identical."""
    doc = DECK.read_text(encoding="utf-8")
    # Only the <style> blocks: the rest of the file carries base64 images, and scanning it
    # with the rule regex takes minutes. A deck may split its CSS across several blocks.
    css = re.sub(r"/\*.*?\*/", "", "\n".join(re.findall(r"<style[^>]*>(.*?)</style>", doc, re.S)), flags=re.S)
    # Every class the SVG uses picks up the rules that name it. Without them a path with
    # no fill attribute paints solid black, so a contour map arrives as a black blob.
    used = {c for attr in re.findall(r'class="([^"]+)"', markup) for c in attr.split()}
    named = re.compile(r"\.(?:chart|" + "|".join(map(re.escape, sorted(used))) + r")(?![\w-])"
                       if used else r"\.chart(?![\w-])")
    around = svg_ancestors(markup)

    def own(selector: str) -> str | None:
        # ".hc7 .cv" names a wrapper the standalone file does not have. Keep ".cv" when the
        # SVG really sits inside .hc7 in the deck, and drop the selector when it does not:
        # two diagrams can share a short class name like ".pl".
        m = named.search(selector)
        if not m:
            return selector
        cut = max(selector.rfind(c, 0, m.start()) for c in " >+~\n\t") + 1
        wrappers = set(re.findall(r"\.([\w-]+)", re.sub(r":not\([^)]*\)", "", selector[:cut])))
        return selector[cut:].strip() if wrappers <= around else None
    rules = []
    for r in re.findall(r"[^{}]*\{[^{}]*\}", css):
        head, _, decls = r.partition("{")
        if named.search(head):
            kept = [k for k in (own(sel) for sel in head.split(",")) if k]
            if kept:
                rules.append(",".join(kept) + "{" + decls)
        elif re.search(r"svg\.(?:venn|swing)", r):
            rules.append(r)
    body = "\n".join(rules)
    for var, hexcode in (("--m1", "#5b8ac9"), ("--m2", "#c9a227"), ("--m3", "#4aa6a0"),
                         ("--gold", "#d1b561"), ("--fg", "#eceadf"), ("--muted", "#93a0b5"),
                         ("--line", "#223049"), ("--danger", "#e07b74")):
        body = body.replace(f"var({var})", hexcode)
    # Any other custom property resolves to its first definition in the deck or its theme
    # file. A standalone file has no :root, so an unresolved var() voids the declaration.
    theme = DECK.parent / "colors_and_type.css"
    defs: dict[str, str] = {}
    for name, value in re.findall(r"(--[\w-]+)\s*:\s*([^;{}]+)",
                                  (theme.read_text(encoding="utf-8") if theme.exists() else "") + css):
        defs.setdefault(name, value.strip())
    for _ in range(3):  # a var may point at another var
        body = re.sub(r"var\((--[\w-]+)(?:\s*,\s*([^()]+))?\)",
                      lambda m: defs.get(m.group(1), (m.group(2) or m.group(0)).strip()), body)
    # font-family: inherit in the deck's own rules resolves to a serif default in a standalone
    # file, so the override has to win on specificity.
    return ("<style>" + body +
            "\ntext, tspan { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif !important; }"
            "</style>")


def inline_symbols(markup: str) -> str:
    """Resolve <use href="#id"> against the deck, into a file that stands alone.

    An inline SVG that points at a <symbol> defined elsewhere in the page renders
    as nothing once it is written to its own file, which is why the brand symbol
    kept arriving as an empty picture. Copying the symbol in as <defs> is not
    enough either: the symbol carries the viewBox, and without one the root SVG
    has no coordinate system and paints nothing. Both travel.
    """
    ids = re.findall(r'(?:xlink:)?href="#([\w-]+)"', markup)
    if not ids:
        return markup
    page = DECK.read_text(encoding="utf-8")
    for i in ids:
        m = re.search(rf'<symbol[^>]*id="{re.escape(i)}"[^>]*>(.*?)</symbol>', page, re.S)
        if not m:
            continue
        box = re.search(r'viewBox="([^"]+)"', m.group(0))
        if box and "viewBox" not in markup.split(">", 1)[0]:
            markup = markup.replace("<svg", f'<svg viewBox="{box.group(1)}"', 1)
        markup = re.sub(rf'<use[^>]*(?:xlink:)?href="#{re.escape(i)}"[^>]*(?:/>|>\s*</use>)',
                        m.group(1), markup, count=1)
    return markup


def is_svg(src: str, data: bytes) -> bool:
    """An <img> may point at an SVG file or carry one as a data URI."""
    return (src.startswith("data:image/svg") or src.split("?")[0].lower().endswith(".svg")
            or data.lstrip()[:5] in (b"<?xml", b"<svg ") or data.lstrip()[:4] == b"<svg")


def raster(item: dict, tmp: Path, name: str, recolour: RGBColor | None = None) -> Path:
    """SVG diagrams and the illustration ride along as pictures — only the text is editable."""
    markup = item.get("svg")
    if item["type"] == "img":
        src = item["src"]
        head, _, b64 = src.partition(",")
        # A relative src is relative to the DECK, not to this script. They are the
        # same folder for the decks that live here and different for any other.
        data = (base64.b64decode(b64) if "base64" in head
                else urllib.parse.unquote(b64).encode() if src.startswith("data:")
                else (DECK.parent / src).read_bytes())
        if not is_svg(src, data):
            out = tmp / f"{name}.png"
            out.write_bytes(data)
            return out
        # python-pptx cannot place an SVG, so an <img> of one is rasterised like inline SVG.
        markup = data.decode("utf-8")
        markup = markup[markup.index("<svg"):]  # drop any XML prolog or doctype
        # The file's own width is its natural size; the deck drew it at the box size,
        # and the viewBox scales it there. Left alone, a QR code fills one corner.
        root, rest = markup.split(">", 1)
        root = re.sub(r'\s(?:width|height)="[^"]*"', "", root)
        markup = root.replace("<svg", f'<svg width="{item["w"]:.0f}" height="{item["h"]:.0f}"', 1) + ">" + rest
    svg = tmp / f"{name}.svg"
    # A standalone SVG has none of the deck's stylesheet, so its class-based rules (stroke
    # widths, fills, fonts) must travel with it — otherwise the curves render as filled blobs.
    if "xmlns" not in markup:  # inline SVG inherits the namespace from HTML; a file cannot
        markup = markup.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ', 1)
    markup = inline_symbols(markup)
    if " width=" not in markup.split(">", 1)[0]:
        # The deck sized this in CSS the file cannot see.
        markup = markup.replace("<svg", f'<svg width="{item["w"]:.0f}" height="{item["h"]:.0f}"', 1)
    markup = markup.replace(">", ">" + svg_styles(markup), 1)
    if recolour is not None:
        # One ground needs one ink. The mark is drawn in the deck's light colour,
        # which vanishes on a light layout.
        hexcode = "#%02X%02X%02X" % (recolour[0], recolour[1], recolour[2])
        markup = markup.replace("</svg>",
                                f'<style>*{{fill:{hexcode}!important;'
                                f'stroke:{hexcode}!important}}</style></svg>', 1)
    svg.write_text(
        '<?xml version="1.0"?>' + markup
        .replace("var(--m1)", "#5b8ac9").replace("var(--m2)", "#c9a227")
        .replace("var(--m3)", "#4aa6a0").replace("var(--gold)", "#d1b561")
        .replace("var(--fg)", "#eceadf").replace("var(--muted)", "#93a0b5")
        .replace("var(--line)", "#223049"), encoding="utf-8")
    png = tmp / f"{name}.png"
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--default-background-color=00000000",
                    f"--window-size={int(item['w'])},{int(item['h'])}",
                    "--force-device-scale-factor=2", "--virtual-time-budget=3000",
                    f"--screenshot={png}", svg.as_uri()], check=True, capture_output=True)
    return png


def main() -> None:
    global PX_W, PX_H, EMU_PER_PX, PT_PER_PX
    slides = layout()
    canvas = (slides[0] or {}).get("canvas") if slides else None
    if canvas:
        PX_W, PX_H = canvas["w"], canvas["h"]
        EMU_PER_PX = int(Inches(13.333) / PX_W)
        PT_PER_PX = 72 * 13.333 / PX_W
    print(f"{len(slides)} slides at {PX_W}x{PX_H}")

    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
    blank = prs.slide_layouts[6]
    found = surfaces(slides)
    layouts, scratch = build_layouts(prs, found)
    show_brand = bool(slides and slides[0].get("branding", True))
    _grounds = [css_rgb(x.get("bg"), BG) for x in slides]
    darkest_ink, lightest_ink = min(_grounds, key=sum), max(_grounds, key=sum)
    report = {"layouts": {}, "own_background": [], "brand_on_layout": 0,
              "surfaces": len(found), "numbers": 0}
    brand_done = False
    brand_items = []
    number_boxes = []
    tmp = Path(tempfile.mkdtemp(prefix="deck-native-"))

    try:
        for s in slides:
            slide_bg = css_rgb(s.get("bg"), BG)
            # `layout` is already the name of the function that dumps the deck's
            # geometry; this is the PowerPoint one.
            ground = layout_for(layouts, slide_bg)
            slide = prs.slides.add_slide(ground or blank)
            if ground is None:
                # A third surface. It keeps its own rectangle and gets named at
                # the end, rather than being drawn on the wrong ground quietly.
                bg = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0,
                                            prs.slide_width, prs.slide_height)
                bg.fill.solid()
                bg.fill.fore_color.rgb = slide_bg
                bg.shadow.inherit = False
                bg.line.fill.background()
                strip_theme_style(bg)
                report["own_background"].append(s["index"])
            else:
                report["layouts"][ground.name] = report["layouts"].get(ground.name, 0) + 1

            for n, item in enumerate(s["items"]):
                brand = item.get("brand")
                if brand == "mark":
                    # Held back and drawn once onto each layout, below. Identical
                    # on every ordinary slide, so a copy per slide is 38 things
                    # to sync. The title slide's own mark is marked "title" and
                    # is NOT this: it sits top right and belongs to that slide.
                    if show_brand and not brand_done:
                        # Keep gathering until the mark is COMPLETE. The title
                        # slide shows the symbol and hides the words, so a
                        # collector that stops at the first slide carrying any
                        # mark takes the symbol alone and the wordmark never
                        # reaches a layout.
                        if not any(b["type"] == item["type"] for b in brand_items):
                            brand_items.append(item)
                    continue
                if brand == "title":
                    pass          # drawn on its own slide, like any other item
                if brand == "number" and not show_brand:
                    continue
                x, y = Emu(int(item["x"] * EMU_PER_PX)), Emu(int(item["y"] * EMU_PER_PX))
                w, h = Emu(int(item["w"] * EMU_PER_PX)), Emu(int(item["h"] * EMU_PER_PX))

                if item["type"] == "rule":
                    thick = Emu(int(max(1, item.get("borderW", 1)) * EMU_PER_PX))
                    edge = item.get("edge")
                    horizontal = edge in ("top", "bottom")
                    # A bottom border draws at the FOOT of its box, not its head.
                    top = Emu(int(y) + int(h) - int(thick)) if edge == "bottom" else y
                    line = slide.shapes.add_shape(
                        MSO_SHAPE.RECTANGLE, x, top,
                        w if horizontal else thick, thick if horizontal else h)
                    line.fill.solid()
                    line.fill.fore_color.rgb = (rgb(item.get("border"), slide_bg)
                                               or RGBColor(0x22, 0x30, 0x49))
                    line.line.fill.background()
                    line.shadow.inherit = False
                    strip_theme_style(line)
                    name_for_morph(line, item)

                elif item["type"] == "box":
                    # A deck built on clip-path loses its whole shape language in
                    # PowerPoint unless the silhouettes are mapped to AutoShapes.
                    # The deck names the one it wants via data-pptx-shape.
                    hint = item.get("shape")
                    if item.get("oval"):
                        shape = slide.shapes.add_shape(MSO_SHAPE.OVAL, x, y, w, h)
                    elif item.get("pill"):
                        shape = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, x, y, w, h)
                        pill(shape)
                    elif hint:
                        shape = slide.shapes.add_shape(SHAPE_HINTS[hint], x, y, w, h)
                        # CHEVRON and PENTAGON size their notch as a fraction of
                        # the shape, so segments of different heights ended up
                        # with different notch depths and the run stopped lining
                        # up. The deck states the depth it drew; hold it.
                        notch = item.get("notch") or 0
                        if notch and item.get("h"):
                            try:
                                shape.adjustments[0] = min(0.5, notch / item["h"])
                            except (IndexError, ValueError):
                                pass
                        if hint == "snip":
                            # SNIP_1_RECTANGLE snips the top-RIGHT corner; the deck
                            # snips the top-left. Mirror it.
                            flip_h(shape)
                    else:
                        shape = slide.shapes.add_shape(
                            MSO_SHAPE.ROUNDED_RECTANGLE if item.get("radius", 0) > 2
                            else MSO_SHAPE.RECTANGLE, x, y, w, h)
                    fill = rgb(item.get("fill"), slide_bg)
                    if fill:
                        shape.fill.solid()
                        shape.fill.fore_color.rgb = fill
                    else:
                        shape.fill.background()
                    border = rgb(item.get("border"), slide_bg)
                    if border:
                        shape.line.color.rgb = border
                        shape.line.width = Pt(max(0.75, item.get("borderW", 1) * PT_PER_PX))
                    else:
                        shape.line.fill.background()
                    shape.shadow.inherit = False
                    strip_theme_style(shape)

                elif item["type"] == "layer-stack":
                    srcs = [item.get("flat")] if LAYERS == "flat" else item["layers"]
                    for k, src in enumerate(srcs):
                        if not src or not (DECK.parent / src).is_file():
                            sys.exit(f"slide {s['index']}: layer stack source "
                                     f"{'data-flat' if LAYERS == 'flat' else 'layer ' + str(k + 1)} "
                                     f"is missing: {DECK.parent / (src or '')}")
                        pic_item = {"type": "img", "src": src, "w": item["w"], "h": item["h"]}
                        pic = slide.shapes.add_picture(str(raster(pic_item, tmp, f"s{s['index']}-{n}-{k}")),
                                                       x, y, width=w, height=h)
                        pic.name = f"layer-stack {k + 1}"

                elif item["type"] in ("svg", "img"):
                    path = raster(item, tmp, f"s{s['index']}-{n}")
                    pic = slide.shapes.add_picture(str(path), x, y, width=w, height=h)
                    # The browser uses object-fit: cover, so crop the overflow rather than
                    # stretching the source into a different aspect ratio.
                    src = pic.image.size[0] / pic.image.size[1]
                    box = item["w"] / item["h"]
                    if src > box:      # source is wider — trim the sides
                        trim = (1 - box / src) / 2
                        pic.crop_left = pic.crop_right = trim
                    elif box > src:    # source is taller — trim top and bottom
                        trim = (1 - src / box) / 2
                        pic.crop_top = pic.crop_bottom = trim

                else:
                    # PowerPoint measures type wider than the browser does, so a
                    # box cut exactly to the browser's width clips or wraps a
                    # short string. A split shape is always a fragment — a word, a
                    # percentage — so it gets slack rather than a wrap.
                    if item.get("morphName"):
                        # A split shape is a FRAGMENT of a sentence, never a
                        # paragraph. PowerPoint measures type wider than the
                        # browser, so a box cut to the browser's width wraps a
                        # fragment in half. Slack, and never wrap.
                        w = Emu(int(int(w) * 1.3))
                    box = slide.shapes.add_textbox(x, y, w, h)
                    name_for_morph(box, item)
                    if item.get("brand") == "number":
                        number_boxes.append(box)
                    tf = box.text_frame
                    # PowerPoint substitutes fonts and measures wider than the
                    # browser, so a short, deliberately-unbreakable string — a
                    # big stat like "78%" — wraps mid-number and collides with
                    # its own caption. Nothing that short was ever meant to wrap.
                    tf.word_wrap = (not item.get("morphName")
                                    and len(item.get("text", "").split()) > 2)
                    pad = item.get("pad") or [0, 0, 0, 0]
                    tf.margin_top, tf.margin_right, tf.margin_bottom, tf.margin_left = (
                        Emu(int((v or 0) * EMU_PER_PX)) for v in pad)
                    # Middle-anchored: identical to top for a paragraph whose box is its own
                    # height, and it centres the short labels that sit inside a padded pill.
                    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
                    if item.get("rotate") == 270:
                        rotate_text(box)
                    pt = item["size"] * PT_PER_PX
                    if pt >= 30:  # PowerPoint breaks lines later than the browser does
                        pt *= 0.94
                    # Runs carry inline emphasis (the gold <em class="hl">); fall back to one
                    # run of the block's own style when the deck didn't record them.
                    runs = item.get("runs") or [{"text": item["text"],
                                                 "colour": item.get("colour"),
                                                 "weight": item.get("weight"),
                                                 "italic": item.get("italic"),
                                                 "strike": item.get("strike"),
                                                 "font": item.get("font"),
                                                 "underline": item.get("underline")}]
                    para = tf.paragraphs[0]
                    para.alignment = ALIGN.get(item.get("align"), PP_ALIGN.LEFT)
                    if item.get("bullet"):
                        bullet(para)
                    first = True
                    for spec in runs:
                        for k, chunk in enumerate(spec["text"].split("\n")):
                            if k:
                                para = tf.add_paragraph()
                                para.alignment = ALIGN.get(item.get("align"), PP_ALIGN.LEFT)
                            if not chunk:
                                continue
                            run = para.add_run()
                            run.text = chunk.upper() if item.get("caps") else chunk
                            if first and not run.text.startswith(" "):
                                first = False
                            run.font.size = Pt(round(pt, 1))
                            run.font.bold = (spec.get("weight") or 400) >= 600
                            run.font.italic = bool(spec.get("italic"))
                            run.font.name = face(spec.get("font") or item.get("font"))
                            track(run, item)
                            if spec.get("underline"):
                                accent_underline(run, spec["underline"])
                            if spec.get("strike"):  # python-pptx has no strike property
                                run.font._rPr.set("strike", "sngStrike")
                            colour = rgb(spec.get("colour")) or rgb(item.get("colour"))
                            if colour:
                                run.font.color.rgb = colour

            # Done once the mark has both halves: the symbol and the words.
            if len({b["type"] for b in brand_items}) >= 2:
                brand_done = True
            slide.notes_slide.notes_text_frame.text = presenter_notes(s.get("script"), s.get("note"), s.get("sources"))
            if s.get("state"):
                morph(slide)
            if s.get("hidden"):
                hide(slide)
            print(".", end="", flush=True)

        # The branding, once per layout. A layout is a slide's ground, so what
        # sits here appears on every slide built on it and on none of them twice.
        for item in brand_items:
            for lay in layouts.values():
                x = Emu(int(item["x"] * EMU_PER_PX)); y = Emu(int(item["y"] * EMU_PER_PX))
                w = Emu(int(item["w"] * EMU_PER_PX)); h = Emu(int(item["h"] * EMU_PER_PX))
                # The mark is lifted from ONE slide, so whatever ink it wore
                # there is wrong for at least one layout. Ink is chosen per
                # ground instead of inherited: the deck's lightest surface on a
                # dark ground, its darkest on a light one.
                dark_ground = sum(lay_colour(lay)) < 384
                ink = lightest_ink if dark_ground else darkest_ink
                if item["type"] in ("img", "svg"):
                    png = raster(item, tmp, f"brand-{lay.name}-{item['type']}", recolour=ink)
                    pic = scratch.shapes.add_picture(str(png), x, y, w, h)
                    adopt(lay, pic, scratch)
                    report["brand_on_layout"] += 1
                    continue
                else:
                    box = scratch.shapes.add_textbox(x, y, w, h)
                    tf = box.text_frame
                    tf.word_wrap = False
                    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
                    para = tf.paragraphs[0]
                    run = para.add_run()
                    run.text = item.get("text", "")
                    run.font.size = Pt(item["size"] * PT_PER_PX)
                    run.font.name = face(item.get("font"))
                    run.font.color.rgb = ink
                    track(run, item)
                    adopt(lay, box, scratch)
                report["brand_on_layout"] += 1

        # The page number becomes PowerPoint's own field, so inserting a slide
        # renumbers the rest instead of leaving typed text behind.
        for box in number_boxes:
            try:
                slide_number_field(box)
                report["numbers"] += 1
            except Exception:
                pass
        # The scratch slide existed only so the library had somewhere to build
        # shapes that now live on the layouts.
        xml_slides = prs.slides._sldIdLst
        for sldId in list(xml_slides):
            if prs.slides.get(sldId.rId) is None or sldId.rId == scratch.part.partname:
                pass
        drop = [sldId for sldId in xml_slides
                if prs.part.related_part(sldId.rId) is scratch.part]
        for sldId in drop:
            prs.part.drop_rel(sldId.rId)
            xml_slides.remove(sldId)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    prs.save(OUT)
    # Ticket 04: say what the run did, so a wrong assumption is visible here
    # rather than in the room.
    print()
    print(f"  surfaces found      {report['surfaces']}")
    for name, n in sorted(report["layouts"].items()):
        print(f"  on layout {name:<12} {n} slide(s)")
    if report["own_background"]:
        print(f"  kept their own background: slides {report['own_background']} "
              f"(their surface matched no layout)")
    print(f"  branding            {'on' if show_brand else 'OFF'}, "
          f"{report['brand_on_layout']} shape(s) placed on the layouts")
    print(f"  page numbers        {report['numbers']} field(s), they renumber themselves")
    print(f"  hidden slides       {sum(1 for s in slides if s.get('hidden'))}")
    print(f"  morph transitions   {sum(1 for s in slides if s.get('state'))}")
    print(f"  notes carried       {sum(1 for s in slides if (s.get('note') or '').strip())}")
    lonely = sorted(unmatched_morphs(slides))  # sorted: the finder returns a set
    if lonely:
        print(f"  WARNING: a named morph shape appears on one slide of a pair and not the "
              f"other, so that morph will not happen: {lonely}")
    embed_fonts(OUT)
    bad = validate_package(OUT)
    if bad:
        print("\n  THE FILE IS BROKEN. PowerPoint will offer to repair it and will delete parts:")
        for part, why in bad:
            print(f"    {part}: {why}")
        sys.exit(2)
    print("  package             every part parses, no junk namespaces")
    print(f"\n{OUT}")


if __name__ == "__main__":
    sys.exit(main())
