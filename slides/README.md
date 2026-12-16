# Slides — the deck rig and its treatments

- `deck-stage.js` — the 1920×1080 presentation runtime. Slides are
  `deck-stage > section`; the live one carries `data-deck-active`.
- `deck-tools.js` — `?audit` and `?export`. Nothing in it runs unless asked.
- `export-pptx.py` — the PowerPoint exporter.
- `deck.css`: the engine's stylesheet: the 1920x1080 canvas, the built-in
  default look (Keynote Basic White), and every treatment below. `bin/deck init`
  copies it into each deck. A kit changes it through the brand hooks below.
- `example.html`: the default example deck: title, agenda, section, content,
  quote, stat, comparison, end, references. Open it through a local server
  (`python3 -m http.server` in this folder); from `file://` the overview
  thumbnails lose the canvas.
- `../assets/deck-comments.js` — the review layer. See `SKILL.md` in this
  repository for the four `<meta>` tags it needs and how to act on its payload.

Surfaces: the default is white, `.sand` is the second surface, and `.dark` and
`.meta` are the dark surface. Sections are `position: relative` with
`padding: 96px 128px`, so an absolutely positioned child measures from the slide
edge. There is no header strip. The footer carries the page number only:
`<div class="slide-foot"><span data-slide-number></span></div>`, which the
runtime fills.

## Brand hooks

A brand kit sets these variables; `deck.css` reads each one and falls back to
the built-in default. A kit's stylesheets load after `deck.css`, so anything a
hook cannot express, a kit overrides by selector at equal specificity.

| Hook | Default | What it sets |
|---|---|---|
| `--brand-bg` | `#FFFFFF` | Slide surface |
| `--brand-bg-2` | `#F5F5F7` | Second surface (`.sand`), quote mark tone |
| `--brand-bg-3` | `#F5F5F7` | Cards and board tiles |
| `--brand-bg-dark` | `#000000` | Dark surface (`.dark`, `.meta`, exercises) |
| `--brand-fg` | `#1D1D1F` | Text |
| `--brand-fg-2` | `#6E6E73` | Secondary text, footer |
| `--brand-fg-dark` | `#F5F5F7` | Text on dark |
| `--brand-fg-dark-2` | `#A1A1A6` | Secondary text on dark |
| `--brand-accent` | `#0071E3` | The one accent: rules, highlights, citation numbers |
| `--brand-hairline` | `#D2D2D7` | Dividers on light |
| `--brand-hairline-dark` | `#333336` | Dividers on dark |
| `--brand-font-display` | system sans | Titles and big numbers |
| `--brand-font-body` | system sans | Body text |
| `--brand-font-mono` | system mono | Code |
| `--brand-weight-title` | `700` | Title weight |
| `--brand-weight-body` | `400` | Body weight |

The system sans is `-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue",
sans-serif`; the mono is `ui-monospace, "SF Mono", Menlo, monospace`.

## The five treatments

**Pull quote.** The mark is a lifted tone of the background, never an
accent-coloured graphic, and the quote sits in a measure to its right.

```html
<div class="pull-slide">
  <span class="mark">&ldquo;</span>
  <blockquote>One sentence that has to land.</blockquote>
  <div class="rule"></div>
  <p class="attrib">Who said it &middot; when &middot; to whom</p>
</div>
```

**Specimen quote.** For a definition, where the word is the point.

```html
<div class="specimen-q">
  <p class="word">Confabulation</p>
  <p class="pos">noun &middot; not a defect</p>
  <div class="hair"></div>
  <div class="row">
    <p class="def">the production of <em>the damning clause</em>, struck in the accent.</p>
    <div class="src">SOURCE<br>lines<br>in mono</div>
  </div>
  <p class="no">THE FOOTNOTE THAT MAKES IT BITE</p>
</div>
```

**Stat wall.** One number owns the left, the rest hang in a right margin. The
accent `.chip` is for movement in the headline figure — the reason it is on the
slide at all.

```html
<div class="statwall">
  <div class="hero">
    <div class="big">1,959</div><div class="chip">+37 IN NINE DAYS</div>
    <div class="cap">What it counts.</div><div class="src">Source, read on a date</div>
  </div>
  <div class="side">
    <div><div class="big">84&rarr;51</div><div class="cap">…</div><div class="src">…</div></div>
    <div><div class="big">78 vs 29</div><div class="cap">…</div><div class="src">…</div></div>
  </div>
</div>
```

**The board.** Seven equal columns, tops and bottoms aligned. Grid is
`align-content: center; grid-auto-rows: min-content`, so columns match each
other without stretching to the full slide and leaving dead space.

```html
<div class="board">
  <div class="tile"><div class="l">S</div><div class="n">Name</div>
    <div class="bias">THE FAILURE MODE</div><div class="p">One sentence.</div></div>
  <!-- ×7 -->
</div>
```

**Exercise.** Dark surface, no title band, and the timebox as the object.
Absolutely positioned, so it does not sit in the section's flex column.

```html
<section class="exercise">
  <div class="xdial"><b>8</b></div>
  <div class="xunder">MINUTES<br>ON YOUR OWN<br>NOBODY SHARES</div>
  <div class="xbody">
    <p class="kicker">Exercise 1 &middot; the name</p>
    <h2 class="t">The instruction</h2>
    <ol><li><b>Step.</b><small>The detail under it.</small></li></ol>
  </div>
</section>
```

`li small` must carry `grid-column: 2` — the list item is a two-column grid, so
without it the sub-line lands in the number column and wraps to nothing.

**Agenda page.** Slide two, and **included by default**. A reader who does not
know the shape of a deck spends the first third working it out instead of
listening. Two columns of numbered parts, each with a one-line note saying what
is in it — a bare list of part names tells nobody anything they could not get
from the dividers. Mark the part being presented with `.here`.

```html
<div class="agenda">
  <ol><li class="here"><span class="ag-part">Part name
    <span class="ag-note">One line on what is in it</span></span></li></ol>
  <ol style="--ag-from:2;"><li><span class="ag-part">The next part</span></li></ol>
</div>
```

The second `<ol>` continues the first's numbering through `--ag-from`, set to
the count of the left column. `<ol start>` does nothing here — CSS counters
ignore it, and the second column silently restarts at 01.

**Hide it rather than delete it** when a delivery does not want one, the same
way as any other unused slide (see below). It is a slide the audience often
wants and the author rarely thinks to add.

**References page.** Any deck that makes a claim ends with one, and it is the
last slide. APA 7 entries numbered down the left, the provenance block on the
right with its `References` line removed — because this page *is* that line.
Every claim in the deck carries `<sup class="cite">n</sup>` pointing at its entry.

```html
<div class="refpage">
  <ol class="apa">
    <li>Author, A. (2026). <i>Title</i>. Publisher. host.example</li>
  </ol>
  <div class="pblock small boxed"><!-- References line omitted --></div>
</div>
```

`.apa li` is an APA 7 hanging indent: the number hangs in its own gutter, the
first line of the entry sits flush and every later line is indented. **Every
entry carries its full URL as a clickable link** (`<a href>`, styled with no
underline), so a reader can open the source from the slide or the PDF.

**Keep the references and the provenance block on one slide.** Type is 21px by
default; for more than ten entries add `class="apa dense"` (15px), which fits
seventeen two-line entries beside the provenance block. Split across two references pages
only past that.

**The page holds seventeen two-line entries in `.dense` (15px), and about eleven at the default size.**
Measured, not guessed, and enforced by `tests/specs/layouts.spec.mjs` (it asserts fourteen fit, a floor
for wider fonts, and nineteen clip). Past seventeen it clips silently, because the
canvas is `overflow: hidden` — nothing on screen tells you the last source is
gone. Split across two references pages rather than shrinking the type; 15px
sans is already the floor for something read in a room. The agenda page holds
twelve parts on the same terms.

**The entry only. No quoted passages on a slide.** A written brief puts the
verbatim passage under every entry, because a reader can check it there. A deck
cannot: one quote per source turns a single references page into three or four,
and a references section long enough to need paging is one nobody reads. **The
quotes live in the `.sourced` sidecar**, which the provenance block links, and
the slide carries the entry and its number.

This is a real difference between the two skills, not an oversight — say so if
someone asks why the deck is thinner than the brief.

**Provenance block.** Four labels — Attribution, Accountable, Limitations,
References — on any deck that makes a claim.

```html
<div class="pblock">
  <div><div class="k">Attribution</div><div class="v">Who and what made this.</div></div>
  <div><div class="k">Accountable</div><div class="v">Who is answerable for acting on it.</div></div>
  <div><div class="k">Limitations</div><div class="v">What would change a reader's decision.</div></div>
  <div><div class="k">References</div><div class="v">Sources, and a relative link to the sidecar.</div></div>
</div>
```

Two placements, and **combined is the default**: the block sits in the right
column of `.refpage`, sharing the last slide with the entries, with its
`References` line omitted. A plain `class="pblock"` is right there — `.refpage` narrows it to one column.
(`.pblock.small.boxed` is the older flat label/value shape, kept for decks that
already use it; new work writes the wrapped pairs shown above.)

Its **own slide** when the block has more to say than a column holds, or when
asked. Then all four labels appear, and the references page footer reads
**"References included on previous slides"** — never a line explaining which
slide replaces which, which is deck-internal bookkeeping the audience did not
ask for.

**Two reference columns, block underneath (the default for an illustrated deck).** `.refgrid` holds
two `ol.apa` lists, the second with `style="--ref-from:<count of the first>"` so the numbering
continues, and the `<dl class="prov">` block sits small under the right-hand list. The block is
made by `bin/deck provenance` from the deck's `Working/author.json`; the fixture
`tests/fixtures/deck-refs-prov.html` shows it, and `tests/specs/provenance.spec.mjs` measures it.

**Attribution links what it names.** The skills used, where they have a public
URL; the sidecar, **relatively** (`deck-name.html.sourced`), so the pair
survives being moved or sent on. Never an absolute local path — it breaks for
every reader but you and leaks a directory structure into a document that
travels.

## Click builds

Mark any element `data-build` and it appears on its own click, in document order,
before the deck moves to the next slide. Going back removes them one at a time.
No extra slides and no state groups. `slides/deck.css` styles the arrival (fade
and rise); override the transform per deck for a different entrance. `?audit`,
`?export` and print show every build at once.

Give builds the same value (`data-build="b2"`) and they arrive together on one
click, and leave together on one back step. Sequence them inside that click with
`transition-delay` on the later ones: an arrow, then the label it points to.

**Every click fast-forwards first.** Before a click builds or moves on, every
animation and transition still running on the slide jumps to its end state, as
in PowerPoint. A presenter who clicks ahead never waits for an earlier
animation to catch up. Loops that never end (`data-ambient`) keep running.

## Slide numbers

**One number per slide while reviewing: its position in the deck, hidden slides
included.** The review bar, the footer, the navigation pill, the overview and the
comment payload all show it, so a slide is called the same thing everywhere.
Presenting, print and `?export` number only the slides shown, with the states of
one slide sharing a number, so the room never sees a jump past a hidden slide.
`deck-stage.js` writes the number into any `[data-slide-number]` or
`[data-pptx-brand="number"]` element in a slide; a generator only needs to emit
the element.

## Push transitions

Set `transition="push"` on `<deck-stage>` and every slide change that is not a
morph pushes: the current slide leaves up off the top and the next one rises from below.
Going back reverses it. Morphs keep their morph, which means two states of
one slide, or two adjacent slides with `data-morph-link` on either. A pair that
is really one slide with something landing on it (a stamp, a highlight) should be
linked, or the identical slide slides off and back on. Print, `?export`, `?audit`
and reduced motion get a cut, as before. PowerPoint export does not carry it yet.

**Parallax.** During a push, a layer marked `data-parallax="0.3"` travels at 0.3 of
the slide's speed, so a far background drifts while the slide moves past it. A
value above 1 travels faster, for a near layer. The layer rides on the CSS
`translate` property, so its own `transform` and a morph are untouched. A slow
layer trails its slide by (1 - speed) of the slide height, so extend it that far
past the top and bottom edges (`top: -70%; bottom: -70%` at 0.3) or the slide
shows a gap. Give the same background to two neighbouring slides and the change
reads as a camera moving through one scene.

**Idle drift.** A layer stack (`.deck-layers` holding full-canvas `.deck-layer`
PNGs, each with a `--depth` from 0 to 1) drifts slowly while its slide is on
screen: every layer after the first moves round a small ellipse, nearer layers
further, up to `--deck-drift-max` (8px) once every `--deck-drift-period` (24s).
Travel never passes 0.5% of the stack, so a narrow stack drifts less and never
shows a layer edge.
Mark the stack `data-ambient` so `?motion` counts the loop as intended. Print,
`?export`, `?audit` and reduced motion show the still stack, which matches the
flat picture. Idle drift is not parallax: parallax moves a layer during a push,
and drift moves it while the slide stands still. Never combine them on a stack:
a `data-parallax` layer inside `.deck-layers` needs overscan the generated
layers do not have.

**Character loops.** The front layer of a stack can be a character: a
`div.deck-layer.deck-character` holding one `div.deck-figure`, which holds the
character `img` and, optionally, an `img.deck-blink` overlay placed with inline
`left`, `top` and `width` in percent. Classes on `.deck-figure` pick the loops,
and each one means something:

- `deck-breathe`: scale 1 to 1.01 every 4.5s. The person is alive and calm,
  waiting with you.
- `deck-sway`: rotate -0.6deg to 0.6deg every 7s about the feet. Weight
  shifting, a person and not a cut-out. With `deck-breathe` too, both run at
  their own periods: breathe animates the `scale` property and sway the `rotate`
  property, so neither touches `transform`.
- `.deck-blink` present: the overlay shows for about 115ms once every
  `--deck-blink-period` (5.3s; set 4s to 7s per character on `.deck-figure`).
  The person is looking, not frozen.

The loops move `.deck-figure`, never the character `img`, so the blink stays on
the face. They pivot on the bottom centre (`transform-origin: 50% 100%`); an
inline `transform-origin` on `.deck-figure` moves the pivot to the character's
feet. Like the drift, they run on the slide on screen only and stop for print,
`?export`, `?audit` and reduced motion, where the overlay is hidden.

## Choreography transitions

Set `transition="choreo"` on `<deck-stage>` for the illustrated-deck slide
change. Push stays off. Going forward is an exit, then an entrance:

- **The old slide leaves first.** It is held on top (`section.mx-out`) with a
  clear background for about 0.45s. Its art blurs and fades, and its words lift
  14px and fade, one after another. Its footer stays where it is: only the
  source line and the slide number fade.
- **The new slide builds in families.** Mark a part with a family class, or let
  it take the default.

| Class | Family | Default for |
|---|---|---|
| `mx-develop` | Art develops out of the paper: blur and a 3.5% scale settle over 1s, first | `img`, `picture`, `video`, `.deck-layers` |
| `mx-ink` | A headline soaks in left to right (from the middle when centred), 0.12s after the art | `h1`, `h2` |
| `mx-count` | A number runs up from zero to its own text while it rises | none |
| `mx-stamp` | A number thumps down, overshoots a hair and settles, last | none |
| (none) | Anything else rises 18px and fades in, after the headline | every other part |

- **Footer contract.** The footer is `.slide-foot`, a direct child of the
  section. Mark the brand mark `mx-brand` and the source line `mx-source`. The
  brand and the footer travel to their new place (FLIP, 0.76s) when they moved,
  for example from a title slide's large brand to a footer brand. A source line
  that changes crossfades. A source line that stays the same does not move.
  The slide number (`[data-slide-number]` or `[data-pptx-brand="number"]`)
  fades out and in. A brand inside a footer that travels moves with it.
- **Parts.** A plain `div` wrapper (element children, no text of its own) is
  walked into, so its headline and caption move by their own families. A click
  build (`data-build`) is never animated on arrival; inside an `mx-develop`
  element, only the parts that are not builds develop.
- **One owner per element.** A morph (`data-morph` across a `data-morph-link`
  pair, or between states) runs first. Choreography leaves every element the
  morph animated alone, and hides the outgoing half of a morph pair at once.
  A slide with an authored exit flash (`data-exit`) keeps its flash in place
  of the melt, and the next slide still builds in. An element with
  `data-entry` plays its own flash and gets no family entrance.
- **Landing.** A key, click or tap during a change lands it at once: the held
  slide goes, and every entrance jumps to its end. The next change releases
  everything the last one started; every animation id starts `mx-`.
- **Back** fades the old slide out over 0.28s onto the settled slide, every
  build shown and none replayed. **Reduced motion** gets a 0.2s crossfade and
  the settled frame. Print, `?export` and `?audit` get no motion.

Entrances fill backwards only, so the settled frame is the slide's own CSS,
which is what print and export show. `?motion` measures the entrances: the
longest family settles about 2s after arrival.

## Cut-outs: step-builds and idle loops

An illustrated slide is one scene in plate coordinates (1920x1080): the clean
plate, then each cut-out at its `x`, `y`, `w` and `h` from `cutouts.json`,
never resized or moved. The scene is an `mx-develop` wrapper, so a
choreography change develops the plate and leaves every build to its click.

The files are PNG, as `bin/deck etch` writes them and `bin/deck check-layers` checks them: the
audit hashes exactly these files, so nothing converts them to WebP. (A slide's whole-picture
art, `art/<id>.webp` from `bin/deck final`, is WebP; the cut-out layers are not.)

```html
<div class="mx-develop mx-scene" data-ambient>
  <img class="mx-plate" src="art/<id>/clean.png" alt="">
  <img class="mx-cut mx-arrive" data-build src="art/<id>/<name>.png" alt=""
       style="left:812px; top:430px; width:240px; height:310px">
  <img class="mx-cut mx-sway" src="art/<id>/sign.png" alt=""
       style="left:1290px; top:164px; width:382px; height:201px; --mx-pivot:191px 5px">
</div>
```

**Step-builds.** A cut-out with `data-build` is fully invisible before its
click: `opacity: 0` and `visibility: hidden`, so no faded ghost and no hit
area. Pick one entrance:

| Class | Entrance | Suits |
|---|---|---|
| `mx-wipe` | Wipes in left to right with a 14px rise (0.9s) | A curve, a line, a path |
| `mx-raise` | Comes up 46px out of what is behind it, tipped 1.5deg (0.55s) | A placard raised in a crowd |
| `mx-arrive` | Settles 10px down into place from 96% (0.6s) | People or a camp arriving |
| `mx-fill` | Fills up from its bottom edge (0.85s) | A bar, a stack, a level |

**Idle loops.** Each runs only inside `[data-ambient]` (so `?motion` counts
it as ambient) and only on the slide on screen. Put the loop on the one part
that moves. A loop never moves a plate: one on an `.mx-plate`, or on anything
that holds one, is switched off, because a moving plate reads as blur.
Entrances own `transform`, `clip-path` and `opacity`; loops own the
individual `rotate`, `translate` and `scale` properties, so one cut-out can
take both. On a cut-out with both, the loop's pivot wins, and the entrance
turns about it too.

| Class | Loop | Knobs |
|---|---|---|
| `mx-sway` | Rotates 0.35deg each way every 6s | `--mx-pivot` (top centre), `--mx-period` |
| `mx-bob` | Rocks 0.18deg and dips 3px every 7.5s | `--mx-pivot` (50% 80%), `--mx-period` |
| `mx-spin` | One turn every 24s. Flat objects only | `--mx-pivot` (centre), `--mx-period` |
| `mx-spin-rev` | The same, the other way, for the meshing cog | as `mx-spin` |
| `mx-sand` | A 3px stream of grains runs down every 0.5s | set its `height` |
| `mx-snow` | Flakes fall the slide's height; each `<i>` sets `left`, `--s`, `--d`, `--w` | per flake |
| `mx-steam` | Three wisps (`<i></i>` x3) rise and fade every 4.2s | position the box |
| `mx-sweep` | A beam turns through you every 9s, eased, dimming on the far side | `--mx-pivot` (the lamp), `--mx-period` |
| `mx-follow` | Rotates 1deg each way every 7s, `--mx-lag` (0.7s) behind its lead | `--mx-lag`, `--mx-pivot`, `--mx-period` |

- **Spin is for flat objects only:** a cog face on, a clock hand (`--mx-period:
  60s`). A drawn 3D object turned by a 2D transform reads as a cut-out.
  Meshing cogs alternate `mx-spin` and `mx-spin-rev`, each period set from its
  tooth count.
- **Follow** goes inside its lead (a cut-out with `mx-sway` or `mx-bob`) and
  takes the lead's period (its default, or the `--mx-period` set on it), so it
  answers the same swing a beat later.
- **Settled frame.** Print, `?export`, `?audit` and reduced motion stop every
  loop with each cut-out at rest where the plate drew it, every build shown
  (print, `?export`, `?audit`), and snow and steam hidden.

### `etch.json` and `bin/deck etch`

`bin/deck etch <deck> <id>` turns a plate and your prompts into a clean plate and one deep-etched
cut-out per moving object. It then runs `check-layers` and prints the markup. Write
`art/<id>/etch.json` first:

```json
{"plate": "plate.png",
 "cutouts": [
   {"name": "sign",   "prompt": {"box": [1170, 290, 1530, 440]}},
   {"name": "hand",   "prompt": {"point": [812, 540]}},
   {"name": "figure", "prompt": {"layer": "figure-split.png"}, "model": "birefnet"}],
 "fill": [
   {"region": "sign",   "with": "paper"},
   {"region": "hand",   "with": {"layer": "split-background.png"}},
   {"region": "figure", "with": {"mask_edit": "Remove the figure and fill with plain paper. Add nothing."}}]}
```

- **Plate.** Exactly 1920x1080. Any other size is refused: make the plate with `bin/deck final`. The etch never resizes.
- **Prompts.** `box` is `[x0, y0, x1, y1]` in plate pixels; leave a few pixels of room round the object, because
  `check-layers` fails any opaque pixel within 2 px of the box edge. `point` is one pixel inside one small, compact
  object. `layer` is a Nano Banana 3 split layer: only its opaque box is used (plus 6 px of margin), never its pixels.
  Every cut-out takes the plate's own pixels inside the model's mask.
- **Models.** Default per prompt: `box` and `point` use SAM 2.1 large; `layer` uses BiRefNet. `"model": "sam2"` or
  `"birefnet"` overrides. A box round something that stands apart from other drawn structure works. A box round people
  standing on a block cuts the block too. A point cuts one connected object only. BiRefNet suits a subject on clear
  paper or open space and takes whatever touches it (the sea, a beam). A crowd drawn on steps is not cut well by either.
- **Fill, never guessed.** Every cut-out needs a `fill` entry. `"paper"` samples the plate's own paper colour and grain.
  `{"layer": file}` pastes a split's background (it must be opaque where the object was). `{"mask_edit": prompt}` asks
  Nano Banana 3 to fill the hole at 1920x1080, about US$0.05, reserved on `art/tasks.jsonl` against the deck's cap; the
  result is pasted only inside the cut-out's exact alpha.
- **Output** in `art/<id>/`: `clean.png`, one `<name>.png` per cut-out (alpha hard, cropped to the alpha box plus 4 px of
  transparent padding, less at the plate's edge), and `cutouts.json` with `prompt_box`. Parts closer than 14 px merge and
  a part under 0.5% of the largest is dropped before the cut-out is written.
- **Printed markup**: the `mx-scene` block of the next section, one `<img class="mx-cut">` per cut-out at its manifest
  position. Add `data-build` and an entrance or loop class to each. Look at `clean.png` before you use it: a generated
  background can carry made-up text, and the checks cannot see ink left on the clean plate.
- **Exit codes.** 0 when `check-layers` passes; 3 when it fails; 1 on a refusal (named reason on stderr).

**One-time setup.** `bin/deck etch --setup` builds the etch venv (`$XDG_DATA_HOME/peakstate-deck/etch-venv`, PyTorch,
about 1 GB) and downloads the pinned checkpoints into `.../models/` (about 1.3 GB, each file's sha256 verified). Run it
again any time: it downloads only what is missing or wrong. It is the only etch step that uses the network. BiRefNet needs
about 10 GB of GPU memory on Apple silicon; below 16 GB of RAM it runs on the CPU (about 9 s per cut-out).
`DECK_ETCH_DEVICE=cpu` forces the CPU.

### `cutouts.json` and `bin/deck check-layers`

`bin/deck etch` writes `art/<id>/cutouts.json` beside `clean.png` and one PNG per cut-out:

```json
{"plate": {"file": "plate.png", "sha256": "...", "w": 1920, "h": 1080},
 "clean": {"file": "clean.png", "sha256": "..."},
 "cutouts": [{"name": "sign", "x": 590, "y": 290, "w": 312, "h": 312,
              "file": "sign.png", "sha256": "...", "prompt_box": [594, 294, 906, 606]}]}
```

`x`, `y`, `w`, `h` place the cut-out on the 1920x1080 plate. `prompt_box` is the box prompt
(optional for a point or layer prompt). Cut-out alpha is hard: one bit, no soft ramp.

`bin/deck check-layers <deck>` reads every `art/<id>/cutouts.json`, prints PASS or FAIL per
slide with the cut-out and the box in plate pixels, and writes `art/layers-audit.json` (the
sha256 of every file it checked). Exit 0 when every slide passes, 3 when any fails, 1 when the
deck has no `cutouts.json` and no record. When the last `cutouts.json` was removed on purpose, the run deletes
`art/layers-audit.json`, says so, and exits 0, so `?audit` stops reporting `LAYER STALE`. It needs Pillow and runs under the exporter venv.

- **Composite.** Each cut-out is pasted over `clean.png` in manifest order and compared with the
  plate in 16x16 blocks. A block whose mean difference is over 3 levels of 255 fails.
- **Island.** On the full-canvas alpha (threshold 128), parts closer than 14 px merge, and a
  cluster under 0.5% of the largest fails. With a `prompt_box`, opaque pixels within 2 px of the
  box edge or past it fail (a box side on the canvas border is exempt).
- **A changed file fails.** A file whose sha256 differs from the manifest is named.
- **Size.** It warns when `art/` totals over 60 MB (an estimate).
- **What a pass does not say.** It cannot see ink left on the clean plate, and a point prompt
  that cuts one person of a crowd passes. A pass is not "the cut is correct".

### `?audit` and the layer record

A page opened from `file://` cannot hash its own images, so `build.py` does it. It inlines a
`<script id="deck-audit">` block holding two maps: `expected` (the `slides` of
`art/layers-audit.json`) and `current` (the sha256 of each `art/<id>/cutouts.json` and every file
it names, hashed at build time, keyed as check-layers keys them). `?audit` compares the two and
adds lines to its report, each counted as a problem:

- **`LAYER FAIL <id>`**: check-layers failed that slide; its reasons follow.
- **`LAYER STALE <id>`**: a file changed, appeared or went missing since check-layers ran, or the
  slide has no record. Run `bin/deck check-layers`, then `build.py` again.
- **`PROVENANCE`**: `deck.json` says illustrated and there is no `Working/author.json`, so the
  deck has no accountable person.

A deck with no `cutouts.json` and no illustrated `deck.json` gets no block, and its report is
unchanged. `build.py` is copied into each deck by `bin/deck init`, so **a deck made before this
check has the old build and no layer lines**: copy `build.py` from a freshly inited deck (keep
your `TITLE` and `HEAD`) to get them.

### `bin/deck sheet`: every click on one page

`bin/deck sheet <deck>` opens the built `index.html` (no query string, so the builds are not all
shown at once) and writes `<deck>/Working/click-sheet-<n>.png`, at most 12 slides a page. It
needs node and playwright, found as the PowerPoint exporter finds them (`slides/node_root.py`).

- **One row per presented slide with a click build.** The row label is the slide's screen label
  and its click count. Hidden and skipped slides get no row.
- **One cell per click state**, arrival first, each the slide at 640 px wide. Under each cell, every
  cut-out that click reveals (an `img` that is the build, or inside it) is shown alone on a
  checkerboard. A build with no image (a line of text) shows in the cell only.
- **No half-faded frame.** After arrival and after each click, the sheet waits for a held
  choreography slide to go, calls `finish()` on every finite animation and transition, and pauses
  every loop at time zero.
- Exit 0 when written; 1 when nothing is written (no `index.html`, no playwright, no built slide);
  2 on a usage error. A rerun deletes the old `click-sheet-*.png` pages first.

`?motion` steps the builds too. After each slide's arrival line it prints one line per click,
measured from that click: `click N settles Xs`, `LATE` when the click's motion ends after 7 s, and
`LOOP` when the click starts a loop outside `[data-ambient]`. Each `LATE` or `LOOP` counts as a
problem.

## Slides a delivery does not use

Mark them in the generator rather than deleting them:

```python
slide(..., label='The sky claim', hidden=True)
```

That emits `data-hidden-src` on the section. The runtime dims it in edit mode (darker, never a light wash) and skips it in
performance mode, and it survives a rebuild. A reader can also hide a slide from the toolbar, which
is a browser-local decision that rides back in the review payload rather than changing the deck.

## Speaker notes: the skill writes a briefing, the engine writes nothing

**The engine never writes a speaker note itself.** A generator emits the notes it is given, and
nothing in `deck-stage.js` or the exporter invents one.

**The skill writes every presented slide's note in the five-line briefing format** (`SKILL.md`,
"Speaker notes are a briefing"): the point in quotes with the reason the slide looks the way it
does, a story cue, one number with its source, the bridge to the next slide, and the likely
question with its answer. The first line is where a design reason belongs, kept short.

Move tags, clock times and stage directions do not go in a note. They go on the hidden planning
slide in the backstage layer. When the deck's owner edits a note, their wording wins: the notes
panel returns the edit, and the generator takes it as the new note.

## Check every build

A slide can pass a layout check and still be unreadable: the audit measures
geometry, not contrast. Screenshot the slide types you changed before calling
a deck done.

## States: one slide, several frames

A section carrying `data-state-group="<id>"` is a **state**. Sections sharing a group are states of
one slide: navigated like separate slides, sharing one slide number, and **only the group's primary
state reaches print**. That is what stops a nine-state build becoming nine pages in a PDF.

- `data-state-primary` marks the primary. Unmarked, the first state takes the job.
- **A hidden primary falls back**, to the previous visible state in the group, then forward. A group
  whose every state is hidden contributes no page rather than a hidden one.
- The counter counts slides, not states, because a footer reading 08 beside a pill reading 12 of 37
  teaches the presenter to trust neither.

## Entry and exit animations

`data-entry` and `data-exit` on any element inside a slide, valued `flash-left` or `flash-down`.
Entry runs as the slide becomes visible, exit as it leaves.

    window.deckFlash(el, 'flash-left')    fire the same animation at any other time
    window.deckStatePages()               recompute which state prints
    window.deckRenumber()                 recompute the counter

The travel is the element's own size, so a wide thing flies further than a narrow one and both read
as the same speed. Motion blur is a short filter on the moving axis, dropped as it lands. Print and
reduced motion get the end state and no movement, so a PDF is never a page of half-faded elements.

## Morph: named things travel

An element named on both sides **travels rather than cuts**, the same idea as PowerPoint's morph.
It runs between two states of one group, or across a `data-morph-link` pair, on the flash's own
clock, linear, so a morph and a flash beside it start and stop together.

**Morph is opted into one element at a time**, with the same `data-morph="key"` on both sides.
Signature matching — tag, classes and place among siblings — was built, shipped and withdrawn: it
moved headers, containers and words nobody asked to move, and morphing anything the text lays out
around **reflows the line while it animates**, which reads as the layout tearing. Name the two or
three things that should travel; nothing else moves.

**Never morph a word only because it repeats.** Key an element only when it is the same object on
both slides (the same stamp, the same drawing). A word that appears twice is two words, and
joining them makes one slide's text fly across to a place it does not belong.

| Attribute | Does |
|---|---|
| `data-morph="key"` | The opt-in. The same key on both sides makes them one thing |
| `data-morph="none"` | Never morphs |
| `data-morph-scale` | Scales the element by transform as it travels, so its text and parts shrink together instead of reflowing. Images and drawings do this already. Put the size difference on a wrapper (`transform: scale()`) so both sides lay out the same, and keep any rotation on a child, because the morph owns the element's own `transform` |
| `data-morph-ms` | On the arriving section, the morph's duration in ms, for a hand-off that is the point of the slide |
| `data-morph-link` | On either of two **adjacent** slides, opts that one pair into morphing. Two ordinary slides cut |
| `data-entry` / `data-exit` | Beats a key **between states**, because something that flashes in should not also be flown in. On a linked pair the key wins, since that pair is a designed hand-off |

**Something new fades, on a linked hand-off.** A named element with no counterpart on the slide
before did not travel from anywhere, so it fades in over the same duration rather than flying in
from a position it never held. A wrapper around something that did travel is not new, and only the
outermost new thing fades. Give it `data-entry` if it should arrive some other way. Between states
nothing fades, because an element entering the map for the first time there is a keying artefact
and fading something already on screen is a flicker.

    window.deckMorph(fromSection, toSection)   run one by hand

One trap, paid for once: a rect is in **screen** pixels and the deck is scaled to fit the window,
while a width or a translate is set in **layout** pixels. Mix them and the morph travels the wrong
distance and jumps the rest of the way as it releases.

## Exporting to PowerPoint

    python3 slides/export-pptx.py --deck /abs/path/to/index.html

The exporter reads the `theme.json` the deck carries (a kit's), or uses the
built-in default (Inter, layouts named Light and Dark) when the deck has none.

The contract it obeys, and every trap that has cost a rebuild, are in
`reference/powerpoint-export.md`. Read that file before changing the exporter or diagnosing a deck
that came back wrong — the failures in it are all silent ones: a picture with no ink, a transition
that falls through to a fade, a file PowerPoint offers to repair by deleting slides.

