# Illustrated mode

Read this when a deck's slides are drawn pictures with live text on top, with cut-out objects that
move. Commands, exit codes and costs below are as built; `slides/README.md` has the markup and
`reference/setup.md` has the kit files.

## Drawn mode is the default

A deck with no image budget stays a **drawn** deck: HTML, CSS and inline SVG, no image calls, no
`deck.json`. Illustrated mode is opt-in, because it spends money and needs the user's say. Ask for
the budget before starting it, and do not start it on a hunch.

`bin/deck init <folder> --illustrated [--cap <usd>]` opts a deck in. It writes `deck.json`
(`{"mode": "illustrated", "image_cap_usd": 15, "kit": ...}`) beside `index.html`, and copies the
kit's `prompts.json` and `author.json` into `<deck>/Working/`. The cap defaults to US$15, which
covers a deck of about 44 slides with retry room. A deck made without the flag is unchanged.

**The cap is hard.** Every paid call first reserves its worst case (US$0.15 an image) in one ledger,
`<deck>/art/tasks.jsonl`, under a lock. Four parallel calls cannot pass the cap together. A bad
ledger line stops the command and names the line. `bin/deck layers` (the older split command)
keeps its own `--cap`.

## The pipeline, in order

| Step | Command | Cost |
|---|---|---|
| 1. Evidence | Research before any slide is drawn. Every figure has a verbatim quote and a URL (SOURCED). | Agent time |
| 2. Concepts | `bin/deck concepts <deck> <spec.json>`: 1K drawings with headline, number and source drawn in | About US$0.05 each |
| 3. Contact sheets | `bin/deck contact <deck> <folder> [ids]`: up to 15 images a sheet | Free |
| 4. Selection brief | `bin/deck select-brief <deck> <outline.json>` | Free |
| 5. Final art | `bin/deck final <deck> <spec.json>`: a 2K redraw of each approved concept with the slide text removed | About US$0.05 each |
| 6. Deck build | One row per slide (art, headline, number, source) in a build spec, handed to one agent | Agent time |
| 7. Motion | `bin/deck etch <deck> <art-id>` cuts objects out (free). A gap behind a moved object is filled by paper or a mask edit | Free, or about US$0.05 to US$0.20 a slide |
| 8. Layer audit | `bin/deck check-layers`, then `?audit`, `?motion` and the click sheet | Free |

The reference deck of 44 slides spent about US$5 to US$10 on image calls. State the cost of each
step before running it, and total it against the cap.

**Commands that need an illustrated deck** refuse otherwise and name `--illustrated`: `concepts`,
`final`, `contact`, `select-brief` and any `etch` that uses a mask edit. `concepts` and `final`
also need `Working/prompts.json` and refuse without it (`contact` and `select-brief` do not load
it). No command prints prompt text.

### Concepts and final art

- A concept spec is a list of `{"id", "prompt"}`. The house style comes from the kit
  (`prompts.json`); `{CHARACTER:<name>}` in a prompt becomes that character's string.
- A final redraws a concept with every slide word, number and logo removed, so live text can be set
  on the empty paper. Words drawn on objects (signs, placards, flags, chart labels) stay. A row can
  be `{"id", "extra"?}` (redraw) or `{"id", "fresh": true, "prompt"}`.
- A final writes `Working/final/<id>.png` (2720x1530), then `art/<id>/plate.png` (1920x1080, the
  only resize) and `art/<id>.webp`.
- A run skips an output whose sidecar hash (prompt, model, quality, reference) still matches. A
  failed call exits 4 and the others still finish.
- Exit codes: 0 done, 1 refused (cap, missing file, bad id), 2 usage, 4 a call failed.

### The selection brief

`select-brief` writes `Working/select-brief.md` and renders a brief with the companion
`peakstate-brief` skill when it is installed. It then lints the brief. The markdown holds
`TODO(crux)` placeholders that **you** fill: the verdict, one recommended option per question, and
the crux of each question. Exit 0 means ready; exit 6 means written but not ready, with the reasons
printed. An existing file is kept unless `--force`, because it may hold the user's answers.

Two rules for what you write into it:

- **The first sentence states the call and its price.** The reader must not compute the trade from
  numbers in different sections. The check reads the verdict's first sentence for a price.
- **Every Recommended option survives the document's own disclosures.** A gate passed at a tie is
  reported as a tie and is not recommended. Read each recommendation against the brief's own
  limits and caveats before you leave it in.

Each question's how-to line starts `DECIDE:` and carries a number; a brief with only qualitative
cruxes is not ready.

## Cut-outs, the layers and the audit

### Cutting: `bin/deck etch`

`art/<id>/etch.json` lists the cut-outs (`prompt`: `box`, `point` or `layer`) and a fill for each
(`paper`, a layer, or `mask_edit`). One setup first: `bin/deck etch --setup` (about 1 GB of
packages and 1.3 GB of model weights, once, checksummed; the models then run offline). The default
model per prompt kind, from the spike:

| Prompt | Model | Use it for |
|---|---|---|
| `box` | SAM 2.1 large | Something that stands apart from other drawn structure |
| `point` | SAM 2.1 large | One small, compact object only (it cuts one connected thing) |
| `layer` | BiRefNet | A whole subject on clear paper or open space |

- A box round people standing on a block cuts the block too. BiRefNet takes the sea, a beam or a
  stone block when they touch the subject. Say which when you choose.
- The alpha is **hard** (1 bit at the model's 0.5 contour). A soft ramp fails the composite check.
- After the cut, small flecks are dropped (parts closer than 14 px merge; a cluster under 0.5% of
  the largest goes).
- Output in `art/<id>/`: `clean.png` (the plate with the objects removed), one `<name>.png` per
  cut-out (RGBA, alpha box plus 4 px), and `cutouts.json`. **These are PNG files, and they ship as
  PNG.** Nothing converts them to WebP, because the audit hashes these very files.
- A mask edit is one image call at 1920x1080 (billed about US$0.054, reserved at US$0.15). It is
  pasted back only inside the cut-out's alpha, so the composite check stays meaningful. Nano Banana
  3 redraws or fills a gap and is never paid to retry a cut.
- A plate that is not 1920x1080 is refused. Exit 0 pass, 3 a slide fails the audit, 1 refused, 2
  usage. A BiRefNet run needs about 10 GB of GPU memory, so a Mac under 16 GB runs it on the CPU.

**What no model cut in the spike.** Five of eight spike objects passed with at least one model.
Three passed with none: a group of people drawn on a stone block (the models cut the block too),
a ship's wheel (the cut keeps bench slats and a speckled hand) and a cog on a chest (the whole gear
window comes with it). Cut such an object from a plate where it stands apart, draw it as part of the
plate and leave it still, or accept a split by `bin/deck layers`. Do not promise a model will cut a
crowd, a wheel with things behind its spokes, or a part set inside a busy drawing.

### The audit: `bin/deck check-layers <deck>`

It reads every `art/<id>/cutouts.json` and writes `art/layers-audit.json`.

- **Composite check.** Paste every cut-out over `clean.png` at its x and y, then compare with the
  plate in 16x16 blocks. A block whose mean difference is over 3 levels of 255 fails, with its box.
  This guards placement, scale and pixel source. It cannot tell a bad model mask from a good one.
- **Island check.** On the full-canvas alpha (threshold 128), parts closer than 14 px merge. A
  cluster under 0.5% of the largest fails. For a box prompt, opaque pixels within 2 px of the box
  edge or outside it fail (a box side on the canvas border is exempt).
- Fails also on a file whose hash differs from the manifest, a wrong size, or a plate that is not
  1920x1080. It warns when art totals over 60 MB (an estimate of where a webinar laptop struggles).
- Exit 0 all pass, 3 any slide fails, 1 nothing to check, 2 usage.

**A pass does not prove a cut is complete.** The audit cannot see ink left on the clean plate (dash
stubs, specks), a one-pixel bright row passes, and a point prompt that cut one person of three
passes both checks. Look at `clean.png` and every layer yourself. The tuning rests on reconstructed
failures, not the original files (those were not kept), and two masterclass slides have no
described failure.

### The delivery checks for an illustrated deck

All of these, before handing the deck over:

1. `bin/deck check-layers <deck>` passes.
2. `index.html?audit` is clean. It prints `LAYER FAIL` for a failing record and `LAYER STALE` when a
   file changed since the audit (rebuild with a fresh `build.py` if the deck is older than the
   audit block). Either counts as a problem. It prints `PROVENANCE` when no `author.json` is in
   `Working/`.
3. `index.html?motion` is clean. It now steps every click build as well as each arrival, and
   reports motion that ends after 7 s (`LATE`) or a loop outside `[data-ambient]` (`LOOP`).
4. `bin/deck sheet <deck>` was run and **looked at**: `Working/click-sheet-<n>.png` shows every
   click state, with each cut-out the click reveals on a checkerboard. Check that the layer sits
   where the plate has its gap, nothing carries a made-up word, and no layer is visible early.
5. The `/sourced check` and the layout `?audit` from SKILL.md, as for any deck.

## The provenance block is the default

Every deck with a references slide carries the provenance block, set small under the reference
list, with the references filling both columns (`.refgrid` and `.prov`, `slides/README.md`). The
block has three labels there (Attribution, Accountable, Limitations): the `References` label is
left out, because the references slide is that line. A block on its own slide keeps all four: add the `References` row by hand there.

`bin/deck provenance <deck> --model <m> --spec <s> --date <d> --drew <text> --limitations <text>` prints the three-label block from `Working/author.json`. A value may hold `[label](target)` links:
the target must be an https URL or a relative path, and the command refuses any other. Link the
skill used, and the sidecar relatively (`deck-name.html.sourced`). The wording is fixed, and the
concepts clause depends on the deck's mode (`deck.json`). In an illustrated deck:

- **Attribution** opens with the kit's `attribution_lead`, then: "Elaborated in draft by Claude
  (<model>) with the peakstate-deck skill from <the build spec> and <author>'s approved slide
  concepts (<date>)." Then what the image model drew or extended.
  A drawn deck (no `deck.json`, or another mode) has no approved slide concepts, so it reads
  "from <the build spec> (<date>)" with no concepts clause.
- **Accountable** is the kit's `author`, and nothing else.

With no `author.json`, the deck has no accountable person, so `?audit` prints `PROVENANCE` until
one is added to the kit and the deck re-initialised, or copied into `Working/`. Never write a
person's name into the skill: the name lives in the kit's `author.json`.

## Rules

For both modes unless marked.

**Composition**

- The number lives inside the metaphor (on the object it measures), not in a corner.
- One literal scene per slide.
- The headline and the big number sit in the empty paper area, with the source small underneath.
- The headline is the takeaway, and the drawing proves it.

**Content**

- A two-sided metaphor compares like with like: both sides drawn from the same measure.
- "Replace the heading" keeps the rest of the slide.
- Text over a photo sits in a 50/50 panel grid.
- A QR code and its caption form one centred stack, with the closing line under it.

**Motion** (`reference/motion-and-metaphor.md` has the loops and the camera recipe)

- Never spin or swing a drawn 3D object with a 2D transform. `mx-spin` is for flat objects only.
- Meshing cogs alternate direction (`mx-spin-rev`).
- Move only the part that moves, never the plate. A loop on a plate is switched off.
- Secondary motion sells life: `mx-follow` makes a lead's neighbour answer a beat later.
- Idle loops never blur the art.
- Prefix every motion class `mx-`.
- A layer is fully invisible before its click: no faded ghost, no hit area.
- Never morph a word only because it repeats.
- `transition="choreo"` is for illustrated decks. Its footer contract: `.slide-foot` is a direct
  child of the section, holding `.mx-brand`, `.mx-source` and `[data-slide-number]`. A scene is a
  `.mx-develop.mx-scene[data-ambient]` wrapper with the plate and the `[data-build]` cut-outs inside.

**Layers (illustrated)**

- Cut in plate coordinates, and never resize or move a layer.
- One object per layer.
- Deep-etch, never a rectangle, where objects overlap.
- Nano Banana 3 redraws or fills a gap. It is never paid to retry a cut.

**Gotchas (illustrated)**

- A mask edit fails above 1920x1080: send the plate at that size.
- Nano Banana 3 returns JPEG bytes under a `.png` name at times. Decode by content, not extension.
- A generated background can carry made-up slide text: look at every layer.
- No drawn portrait of a real, named person ships.
- An outpainted photo keeps the person's face only if the original pixels go back over it.
- The edit model also changes pixels outside the mask, so paste its result only inside the mask.
