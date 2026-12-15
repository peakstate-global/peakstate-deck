# Illustrated deck mode: spec

Date: 16 December 2026. Status: reviewed (Codex, GO-WITH-CHANGES; findings folded in, see S15).
Source: the masterclass handoff (XCOACH, `docs/plans/masterclass-topic/handoffs/illustrated-deck-mode-HANDOFF.md`)
and the grill answers in `grill.md` / `grill.responses.json` beside this file. ADR: `docs/adr/0003-illustrated-mode-etches-locally.md`.

## S0 What this is

Illustrated mode is a second way to make a deck. Drawn mode (inline SVG and CSS, no image spend)
stays the default. Illustrated mode runs the pipeline that made the "AI-Enhanced Executive"
masterclass deck: evidence, cheap concept images, a selection brief, 2K final art with the text
stripped, live HTML text over full-bleed art, then motion built from deep-etched cut-outs. Every
built layer passes an automatic layer audit before the deck is delivered.

The repo is public. No absolute `/Users/...` path, personal email, client name, person's name or
house-style prompt goes into it. House prompts and the author line live in the brand kit.

## S1 Decisions (from the grill, 16 December 2026)

| Q | Decision |
|---|---|
| Q1 etch home | **Local**, `bin/deck etch`, on the authoring machine. Not a MARIPOSA service and not Spark. Andrew's refinement: start from Nano Banana 3's layer split, because it returns clean and complete background layers; then use the local etch to clean the edges of the object layers. Where an object is easy to cut straight from the plate, cut it locally with no split. |
| Q2 spike | **Ticket 1 is a model spike** on masterclass slides 35 and 44. If no model passes the island check on both slides, the etch leg stops with a report and the other tickets still ship. |
| Q3 motion scope | **The core moves into the runtime**: the choreography transition, step-builds from cut-outs, and an idle-loop library. Camera moves (dolly, swoop, dive) stay a written recipe. |
| Q4 opt-in | **`bin/deck init --illustrated`**, default cap **US$15** per deck, held in the deck's `deck.json` (S3). |
| Q5 brief home | **peakstate-deck owns the selection-brief generator.** It renders through peakstate-brief's `build-brief.mjs` when that companion skill is installed. |

## S2 The pipeline, in order, with costs

Costs are the masterclass's measured figures unless marked as estimates.

| Step | What runs | Cost |
|---|---|---|
| i) Evidence | Research before any slide is drawn. Every figure has a verbatim quote and a URL (the existing SOURCED rules). | Agent time only |
| ii) Concepts | `bin/deck concepts <deck> <spec.json>`: Nano Banana 3 at 1K, headline, number and source drawn in. | About US$0.05 each |
| iii) Contact sheets | `bin/deck contact <deck> <dir> [ids]`: 9 to 15 images per sheet. | Free |
| iv) Selection brief | `bin/deck select-brief <deck> <outline.json>`: one question per outline step. | Free |
| v) Final art | `bin/deck final <deck> <spec.json>`: 2K redraw from each approved concept, all slide text stripped, words drawn on objects kept. | About US$0.05 each |
| vi) Deck build | One row per slide (art, headline, number, source) in a build spec, handed to one agent. | Agent time only |
| vii) Motion | Cut-outs by `bin/deck etch` (free). A gap behind a moved object is filled by a Nano Banana 3 mask edit at 1920x1080 or by a split. | About US$0.05 to US$0.20 a slide |
| viii) Layer audit | `bin/deck check-layers <deck>`, then `?audit` and the click-state sheet. | Free |

The masterclass spent about US$5 to US$10 on Nano Banana 3 for 44 slides. The US$15 cap covers a
deck of that size with retry room.

## S3 Opt-in, the deck manifest and the spend cap

- **The deck manifest is `deck.json`**, beside `index.html`. Never `theme.json`: a built-in deck
  has no `theme.json`, and `export-pptx.py` (`load_theme`) treats any `theme.json` as a custom
  theme and stops embedding the default faces.
- `bin/deck init <dir> --illustrated [--cap <usd>]` writes
  `{"mode": "illustrated", "image_cap_usd": 15, "kit": "<kit name or null>"}`, and copies the
  kit's `prompts.json` and `author.json` into `<deck>/Working/` as an authoring snapshot. A
  later command reads the snapshot, so a path-based kit need not be found again. `Working/` is
  never published. With no flag, init behaves exactly as today.
- **Only the new commands are gated.** `concepts`, `final`, `select-brief` and `etch` refuse on a
  deck whose `deck.json` lacks `"mode": "illustrated"`, and name the flag. `bin/deck layers` is a
  drawn-mode feature today and keeps its current `--cap` and `--task-log` contract unchanged.
- **One ledger per deck**, `<deck>/art/tasks.jsonl`, through gen-image's `--task-log`.
- **A hard cap with reservations.** Before each paid call, a command takes an exclusive lock on
  the ledger (`fcntl.flock` on `tasks.jsonl.lock`), sums spend, and writes a `reserve` row
  `{"reserve_id", "images", "worst_usd"}` if the call fits under the cap. It releases the lock,
  then calls. A billed row with the same `reserve_id` reconciles it. Four parallel workers can
  never pass the cap together.
- **A fail-closed ledger reader** replaces the split-only `logged_spend()` for these commands:
  an unreconciled reservation counts at its own `worst_usd`, not a four-image split; a line that
  is not valid JSON, or a cost that is not a finite non-negative number, stops the command with
  the line number. `layers` keeps its own reader.

## S4 House prompts live in the kit

- The kit gains `prompts.json`: `{"style": "...", "characters": {"<name>": "..."}, "strip": "..."}`.
  `{CHARACTER:<name>}` in a concept prompt is replaced by that string. The masterclass `STYLE`,
  `MONKEY` and `STRIP` strings move into the Peak State kit's `prompts.json` (the kit is private,
  on Drive; this is the only ticket that writes there).
- The public scripts read the deck's snapshot, `<deck>/Working/prompts.json`, which init copies
  from the kit (S3). With no snapshot, `concepts` and `final` refuse and
  say which file to add. The repo ships `reference/prompts.example.json` with a neutral style.
- The kit also gains `author.json`: `{"author": "<name>", "attribution_lead": "Concepts, arc, and stories written by <name>."}`.
  The provenance block reads it (S10).

## S5 Concepts, contact sheets and final art

Generalised from the masterclass `concepts/Working/gen.py`, `sheet.py` and `gen_final.py`.

- **Spec format.** Concepts: a JSON list of `{"id", "prompt"}`. Final art: `{"id", "extra"?}` for a
  redraw from the concept, or `{"id", "fresh": true, "prompt"}` for a new drawing (the prompt is
  required when `fresh` is set).
- **Ids** match `^[a-z0-9][a-z0-9-]{0,40}$`, and a duplicate id stops the run before any call.
- **Cache key, not existence.** Each output has a sidecar `<id>.json` holding the sha256 of
  prompt, model, quality and reference image. A re-run skips only an output whose sidecar matches
  and whose image decodes. A changed prompt redraws. Outputs are written to a temp name and moved
  into place only after they decode.
- **Paths.** `<deck>/Working/concepts/`, `<deck>/Working/final/`. Shipped art is
  `<deck>/art/<id>.webp`.
- **One canonical raster: 1920x1080.** Final art comes back at 2720x1530. `final` resizes it once
  to 1920x1080 and writes `<deck>/art/<id>/plate.png`. Everything after this works on the 1920
  plate: the etch, the clean plate, every cut-out, the audit and the mask edit (whose limit is
  1920x1080). No later step resizes anything.
- **gen-image is found** as `bin/deck layers` finds it (`gen_image_dir()`). Four calls run at a
  time, each through the reservation in S3.
- **Contact sheet** in Pillow: 3 columns of 640x360 with the id over each image, at most 15 images
  per sheet; more ids write more sheets.

## S6 The selection brief

- `bin/deck select-brief <deck> <outline.json>` reads an outline: a list of steps, each
  `{"step", "kind": "sequence"|"one"|"set", "question", "options": [{"label", "ids": [...]}]}`.
- It writes `<deck>/Working/select-brief.md` with one `## Qn` per step, the kind (Sequence, One
  slide or Set) in the question, letter options `a) b) c)`, and a `:::gallery` of the concept
  images as JPEG data URIs (thumbnail 1376x800, quality 78, as the masterclass `build.py`).
- It renders the HTML with peakstate-brief's `assets/build-brief.mjs` when the companion skill is
  installed. When it is not, it says so and leaves the markdown.
- The brief carries the required answers block, verdict paragraph and per-question crux the
  peakstate-brief linter checks. The generator writes `TODO(crux)` placeholders; after rendering it
  runs `brief-lint.py`, and it refuses to report the brief ready while a placeholder is left.
- Each concept image is encoded once per run. A brief over 25 MB prints a warning that names the
  largest questions.

## S7 Deep-etch: `bin/deck etch`

The etch tool makes cut-outs: one moving object per cut-out, cut along its outline, on the 1920
plate, never resized or moved.

- **Input** is `<deck>/art/<id>/etch.json`, written by the author:
  `{"plate": "plate.png", "cutouts": [{"name", "prompt": {"box": [x0,y0,x1,y1]} | {"point": [x,y]} | {"layer": "<split layer png>"}, "model"?}], "fill": [{"region": "<cutout name>", "with": "paper" | {"layer": "<split background png>"} | {"mask_edit": "<prompt>"}}]}`.
- **A split layer is a hint.** Its opaque box becomes the box prompt, and the cut-out takes the
  **plate's own pixels** inside the etched mask, so the composite check compares like with like.
  A split's background layer can fill the clean plate's holes, which is Andrew's grill point: the
  split gives complete backgrounds, and the etch gives clean edges.
- **Models.** SAM 2 for a point or box prompt. BiRefNet for a whole subject. The spike (S8) records
  the default per prompt kind; `"model"` overrides it per cut-out.
- **Clean plate.** The plate with every cut-out's mask painted out, filled per `fill`: `paper`
  samples the plate's own paper and grain; `layer` pastes the split background; `mask_edit` calls
  gen-image `--mask` at 1920x1080 through the S3 reservation.
- **Output** in `<deck>/art/<id>/`: `clean.png`, one `<name>.png` per cut-out cropped to its alpha
  box plus 4 px of transparent padding, and `cutouts.json`:
  `{"plate": {"file", "sha256", "w": 1920, "h": 1080}, "clean": {"file", "sha256"}, "cutouts": [{"name", "x", "y", "w", "h", "file", "sha256", "prompt_box": [..]}]}`.
  It prints the markup to paste (S11). Shipped copies are WebP made by `build.py`, losslessly for
  cut-outs, so the audit's pixels are the shipped pixels.
- **Environment.** The etch models need PyTorch, and the exporter venv runs Python 3.15, which
  PyTorch may not support. `bin/deck etch --setup` builds `$DATA/etch-venv` on a Python PyTorch
  supports, and downloads pinned checkpoints into `$DATA/models/` (name, revision and sha256 in
  `bin/deck`; about 2 GB, estimate). It uses Apple's GPU (MPS) when present, else the CPU. A build
  never calls the network.

## S8 The spike (ticket 1)

- Cut the moving objects of masterclass slides 35 ("Stuck on the first step": three groups of
  people with labels over drawn steps) and 44 (ethics: a hand and a beam that overlap) with SAM 2
  and with BiRefNet. Add one thin object (a pen or a line) and one object with a hole (a cog or a
  wheel) from the same deck. The plates come from a path passed as an argument and are never
  committed; the committed test fixture is a small synthetic plate drawn by the test.
- Run the island and composite checks (S9) on every cut-out.
- Make one gen-image `--mask` call at 1920x1080 on a test plate (about US$0.05) to confirm the
  field the installed gen-image sends.
- Write `docs/plans/illustrated-deck-mode/spike.md`: per object and model, pass or fail, timings,
  peak memory, the pinned checkpoints, the Python version, and the default model per prompt kind.
- **Exit condition.** Every spike object passes with at least one model. Objects that pass with no
  model are listed, and the etch leg (T05) ships with the models that passed. If no object passes
  with any model, T05 is dropped with the report, and every other ticket still ships.

## S9 The layer audit

Pixel checks cannot run in the browser: a deck opened from `file://` taints a canvas, so
`getImageData` throws, and a page cannot hash its own image files. The checks run in Pillow,
`build.py` records the hashes, and `?audit` compares them.

- **`bin/deck check-layers <deck>`** reads every `cutouts.json`.
  - i) **Composite check.** Paste every cut-out over the clean plate at its x and y (the last click
    state), and diff against the plate. Fail any 16x16 block whose mean difference is above 3
    levels of 255, and name the slide and the block's box.
  - ii) **Island check.** On each cut-out's alpha (threshold 128), before cropping, find the
    8-connected parts. Fail any part smaller than 0.5% of the largest part (a fleck or stray
    line). For a box prompt, also fail when opaque pixels lie within 2 px of the prompt box's
    edge: the object runs past the box, so the cut went through a neighbour. Never test the crop
    edge, which every crop touches.
  - It writes `<deck>/art/layers-audit.json`: per slide, the sha256 of every file checked, and
    pass or fail with reasons.
  - Thresholds are tuned once on the masterclass deck: its fixed slides pass, and its round 1 to 4
    failures (slides 19, 20, 26, 29, 32, 35, 44) fail. The tuning goes in `spike.md`.
  - It warns when the deck's art totals over 60 MB, the point where a webinar laptop struggles
    (estimate).
- **`build.py`** inlines two maps into `index.html`: `expected` (from `layers-audit.json`) and
  `current` (the sha256 of each file the slides load, computed at build time).
- **`?audit`** prints `LAYER FAIL` for a failing record and `LAYER STALE` when `current` differs
  from `expected` or has no record. Either counts as a problem, so the report does not end in
  "all N slides clean".
- **`bin/deck sheet <deck>`** (the click-state sheet), with Playwright found through a new
  dependency-free helper, `slides/node_root.py` (moved out of `export-pptx.py`, which imports it).
  For each built slide: go to it, wait for its arrival animations to finish, then step each build
  and call `finish()` on every finite animation before the screenshot. Declared ambient loops are
  paused at time zero. Each state is 640 px wide, next to each cut-out that click reveals, alone on
  a checkerboard. Pages of at most 12 slides: `<deck>/Working/click-sheet-<n>.png`.
- **`?motion` gains click builds.** It steps every build of each presented slide and reports
  click-started motion that ends after 7 s, or a loop outside `[data-ambient]`.
- **Delivery gate.** SKILL.md adds to the delivery checks: `check-layers` passes, `?audit` is
  clean, `?motion` is clean, and the click sheet was looked at.

## S10 Provenance block

The references slide's provenance block becomes the default for every deck.

- Attribution opens with the kit's `attribution_lead`, then: "Elaborated in draft by Claude
  (<model>) with the peakstate-deck skill from <the build spec> and <author>'s approved slide
  concepts (<date>)." Then the image model and what it drew or extended.
- Accountable: the kit's `author`, and nothing else.
- Set small under the reference list, with the references sized to fill both columns.
- With no `author.json`, the deck has no accountable person, so `?audit` prints `PROVENANCE` as a
  problem until one is added to the kit or to `<deck>/Working/author.json`.

## S11 The motion kit in the runtime

Generalised from the masterclass `deck-v2/Working/motion.js` and `motion.css`. Every class
carries the `mx-` prefix.

- **Choreography transition.** `<deck-stage transition="choreo">`. The outgoing slide is held and
  leaves first (art blurs and fades, words lift away, about 0.45 s). Then the new slide builds in
  families: `mx-ink` for headlines, `mx-count` and `mx-stamp` for big numbers, `mx-develop` for
  art. The brand mark and footer stay and move to their new place (FLIP). The source line
  crossfades, and the slide number fades. A key or click during a change finishes it at once.
  Going back fades quickly (0.28 s) and shows the slide settled with every build shown.
  Reduced motion gets a 0.2 s crossfade and the settled frame.
- **One owner per element.** The existing `morph(leaving, live)` runs first, as now. Choreography
  then animates only what morph did not claim: an element with `data-morph` that found its pair is
  never animated by choreography, and push stays off under `choreo` (the existing
  `transition !== 'push'` guard). Tests port the masterclass cases: rapid key presses during a
  change, going back through builds, and a morph pair inside a choreo change.
- **Step-builds from cut-outs.** A cut-out with `data-build` is fully invisible before its click:
  `opacity: 0` and `visibility: hidden`, with no faded ghost. Entrance styles: `mx-wipe`,
  `mx-raise`, `mx-arrive`, `mx-fill`.
- **Idle-loop library**, each inside `[data-ambient]` so `?motion` counts it: `mx-sway` (a pivot
  set by `--mx-pivot`), `mx-bob`, `mx-spin` (flat objects only; `mx-spin-rev` for the meshing cog),
  `mx-sand`, `mx-snow`, `mx-steam`, `mx-sweep` (eased beam), `mx-follow` (secondary motion with a
  lag set by `--mx-lag`). No loop moves a whole plate.
- **Shared-element move.** `data-morph` exists. SKILL.md states the rule: morph only the same
  object on both slides, never a repeated word.
- **Camera moves** (dolly, swoop, dive) are a recipe in `reference/motion-and-metaphor.md`, with
  the masterclass numbers, and are not in the runtime.
- Settled frame everywhere: print, `?export`, `?audit`, reduced motion.

## S12 Rules written into the skill

SKILL.md and `reference/` gain these, for both modes unless marked:

- **Composition:** the number lives inside the metaphor; one literal scene per slide; the headline
  and big number sit in the empty paper area with the source small underneath; the headline is the
  takeaway and the drawing proves it.
- **Content:** a two-sided metaphor compares like with like (both sides from the same measure);
  "replace the heading" keeps the rest of the slide; text over a photo sits in a 50/50 panel grid;
  a QR code and its caption form one centred stack with the closing line under it.
- **Motion:** never spin or swing a drawn 3D object with a 2D transform; meshing cogs alternate
  direction; move only the part that moves; secondary motion sells life; idle loops never blur the
  art; prefix motion classes `mx-`; a layer is fully invisible before its click.
- **Layers (illustrated):** cut in plate coordinates and never resize or move; one object per
  layer; deep-etch, never a rectangle, where objects overlap; Nano Banana 3 redraws or fills a gap
  and is never paid to retry a cut.
- **Gotchas (illustrated):** mask edits fail above 1920x1080; a generated background can carry
  made-up slide text, so look at every layer; no drawn portrait of a real, named person ships;
  an outpainted photo keeps the face only if the original pixels go back over it.
- **Pipeline order and costs** (S2), with drawn mode the default when there is no image budget.

## S13 What this does NOT include

- No MARIPOSA service, no Spark route, and no network call at build time.
- No camera moves in the runtime. No video loops (left out of live webinars).
- No change to drawn mode's look or to any existing deck that does not opt in.
- No hard-coded house style, author name or client name in the repo.
- No new image model. Nano Banana 3 through gen-image stays the only paid model.
- No PowerPoint motion. The export keeps the settled frame (ADR 0002), with cut-outs placed as
  pictures at their settled positions.
- No version bump or release.
- The masterclass deck is not migrated to the new runtime.

## S14 Tickets

i) T01 Spike (S8), with `spike.md`.
ii) T02 The cut-out manifest: `cutouts.json` schema, a synthetic fixture deck under `tests/fixtures/`, and `bin/deck check-layers` (S9 i, ii).
iii) T03 `build.py` hash maps and `?audit` `LAYER FAIL`, `LAYER STALE` and `PROVENANCE`.
iv) T04 `deck.json`, `init --illustrated`, the authoring snapshot, and the reserving ledger (S3).
v) T05 `bin/deck etch` with `--setup`, the clean plate and the markup (needs T01, T02, T04).
vi) T06 `slides/node_root.py`, `bin/deck sheet`, and `?motion` click builds.
vii) T07 Choreography transition in `deck-stage.js`, with its entrance-family CSS and tests.
viii) T08 Step-builds and the idle-loop library in `deck.css`.
ix) T09 `concepts`, `contact` and `final`, with the cache key and the 1920 plate (needs T04).
x) T10 `bin/deck select-brief` (needs T09).
xi) T11 SKILL.md and reference docs (S2, S10, S12, camera recipe), and the kit's `prompts.json` and `author.json`.

## S15 Review record

Codex (`codex exec`, read-only, 16 December 2026) returned GO-WITH-CHANGES with 2 P0, 11 P1 and
4 P2 findings. All were accepted and folded in: the crop-edge island rule (P0, S9), browser hashing
under `file://` (P0, S9), the racing cap and the split-only spend reader (S3), the mode gate on
`layers` and `theme.json` as deck state (S3), kit portability (S3), explicit clean-plate inputs and
one canonical raster (S5, S7), the existence cache (S5), per-object spike results (S8), the morph
and choreography owners (S11), click-started motion and the sheet's wait rule (S9), the unverified
mask contract (S8), art size (S9), the Playwright helper (S9), brief size and placeholders (S6),
the generic accountable line (S10), and the ticket order (S14). No P0 changed the design's shape,
so no second review ran.
