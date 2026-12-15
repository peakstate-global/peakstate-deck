---
title: An illustrated mode for peakstate-deck
head-title: Illustrated deck mode: five decisions before the tickets
brief-id: illustrated-deck-mode-grill-2026-12
eyebrow: Grilling round · peakstate-deck · 16 December 2026
sub: Five decisions before the masterclass pipeline (concepts, selection brief, final art, motion kit, layer checks and deep-etch) becomes tickets for a /driver run in peakstate-deck.
---

## Answers

What does this run build?
: The masterclass pipeline as a mode of peakstate-deck. It adds concept, contact-sheet and final-art scripts, a selection-brief template, the motion kit in the deck runtime, three layer checks inside `?audit`, a free deep-etch step, and the composition rules. Drawn mode stays the default.

What is already decided?
: The pipeline order, house prompts kept in the brand kit, the composition, motion and content rules, the three layer checks that block delivery, the provenance block as the default, and the `gen-image` mask-size note.

What do I need from you?
: Five answers, Q1 to Q5. Each has a recommended answer, so "all as recommended" is a complete reply.

## Contents

# The call

The recommended plan is one /driver run of about nine tickets in peakstate-deck, with deep-etch run locally on your MacBook instead of as a MARIPOSA service. The run costs about US$2 of image calls (estimate) and no hosting, and it buys a deck pipeline where etching is free and a bad layer is caught by `?audit` before you see it.

## Definitions :: the words the questions turn on

:::html
<p class="defs-h">Used here</p>
    <div class="defs-in">
      <div class="term">
        <h4>Plate</h4>
        <ul>
          <li><span class="k">In this brief</span> the full 2K final illustration of one slide, with its slide text stripped. Every layer of the slide is cut from it.</li>
        </ul>
        <div class="foot">Bears on Q1 · Q2</div>
      </div>
      <div class="term">
        <h4>Deep-etch</h4>
        <ul>
          <li><span class="k">In this brief</span> a cut-out that follows the outline of one object, so the layer holds that object and nothing else. The print trade's word for it.</li>
          <li><span class="k">Watch</span> a rectangular cut is the opposite, and it fails wherever two objects overlap.</li>
        </ul>
        <div class="foot">Bears on Q1 · Q2</div>
      </div>
      <div class="term">
        <h4>Segmentation model</h4>
        <ul>
          <li><span class="k">In this brief</span> a model that returns an alpha mask for an object. SAM 2 (Meta) takes a point or a box and cuts that object. BiRefNet cuts the main subject of an image with no prompt.</li>
        </ul>
        <div class="foot">Bears on Q1 · Q2</div>
      </div>
      <div class="term">
        <h4>Step-build</h4>
        <ul>
          <li><span class="k">In this brief</span> a click that reveals one layer of a slide. The layer is fully invisible before its click.</li>
        </ul>
        <div class="foot">Bears on Q3</div>
      </div>
      <div class="term">
        <h4>Choreography</h4>
        <ul>
          <li><span class="k">In this brief</span> the masterclass slide change: the old slide leaves first, then the new one builds in families (headline inks, number counts, art arrives). The brand mark and footer stay and slide to their new place, a technique called FLIP (First, Last, Invert, Play).</li>
        </ul>
        <div class="foot">Bears on Q3</div>
      </div>
      <div class="term">
        <h4>Idle loop</h4>
        <ul>
          <li><span class="k">In this brief</span> a small loop on one cut-out while the slide is still: a sign sways, sand runs, a gull glides. The deck already has idle drift and character loops; this adds a named library of them.</li>
        </ul>
        <div class="foot">Bears on Q3</div>
      </div>
    </div>
:::

# What is already true

The new mode builds on a layer system the deck already has, and on a motion kit that lives only in the masterclass deck.

## In peakstate-deck today :: read this turn

- **Layer stacks exist.** A `.deck-layers` box of full-slide PNGs drifts, breathes, sways and blinks, and settles to the flat image in print, `?export`, `?audit` and reduced motion (ADR 0002, merged in `71cc0fb`).
- **`bin/deck layers` exists.** It asks Nano Banana 3 to split a flat image into four layers and refuses a split that does not rebuild the flat. It is a generative split, so it repaints; it does not etch.
- **The engine has no transition hook.** `slides/deck-stage.js` only runs its own push when `transition="push"`. The masterclass set `transition="choreo"` to turn push off, then ran its own `motion.js` (43 KB) and `motion.css` (35 KB) on top.
- **About half of `motion.js` is general** (hold the old slide, melt out, text and art exits, FLIP the brand, click-to-finish) **and half names masterclass slides** (the mountain swoop, the slope-to-mountain join, the identity card).

## Elsewhere :: read this turn

- **Spark** (the image web app) already removes backgrounds in the browser with `@imgly/background-removal`. It has no point or box prompt, so it cannot pick one object out of a crowded plate.
- **MARIPOSA** is the Windows box that runs the Fleet Agent Surface issuer (`C:\IRAMA\fas-issuer`). It has no image model service today.
- **Your MacBook** is an Apple M1 Max with 64 GB of memory, which runs SAM 2 and BiRefNet locally on the GPU (RECALLED from the models' documentation; the spike ticket confirms it).

# Decisions I made

These are mine to make, so I made them. Comment on any you disagree with.

## Made without asking :: thresholds, kit, provenance

- **Composite check.** Stack every layer at its last click, diff against the plate, fail any 16 px block whose mean difference is above 3 levels of 255, and name the slide and the block. The threshold is tuned on the masterclass deck so its fixed slides pass and the round 1 to 4 failures fail.
- **Island check.** Fail any alpha part under 0.5% of the layer's main part, and any part that touches the cut's edge.
- **Click-state sheet.** One PNG per deck, each built slide a row, each layer alone on a checkerboard.
- **House prompts.** The STYLE and character strings move into the kit as `prompts.json`. The public scripts read it and refuse to run in illustrated mode without it.
- **Provenance author line.** The kit holds the author name and the "Concepts, arc, and stories written by" line, so the public skill holds no name.
- **Test deck.** The masterclass deck is the fixture: its slides 35 and 44 for the etch spike, and its round 1 to 4 failures as the known-bad cases.

# Your decisions

Five questions. Each says what yes costs and what it buys.

## Q1 Where should deep-etch run: on your MacBook, or as a MARIPOSA service through Spark? :: etch home

My assumption: locally, as `bin/deck etch`, in the venv the exporter already uses.
If wrong: the run grows by three or four tickets across three repos, and etching depends on MARIPOSA being up.

The handoff asks for a MARIPOSA endpoint called through Spark. The strongest case for it: one service any app could use, Spark's canvas included. Against it: it needs a model server on the Windows box, a Spark API route, Fleet Agent Surface auth, and an upload of every 2K plate. Locally, the same models run free on the M1 Max with a one-time download of about 2 GB of weights (estimate), and a deck build never needs the network. The service is worth building only if Spark's canvas also wants prompted etching, which no thread has asked for yet.

a) Locally, `bin/deck etch` with SAM 2 for point or box prompts and BiRefNet for whole objects. **Recommended**: free, offline, one repo.
b) A MARIPOSA service through Spark, as the handoff says.
c) Spark's existing browser background removal, with no new model.

## Q2 Should the run start with a model spike on the two hardest slides? :: spike first

My assumption: yes, as ticket 1.
If wrong: the run picks SAM 2 untested, and a bad cut on slide 35 or 44 is found only by the audit tickets.

The spike cuts the layers of masterclass slides 35 and 44 with SAM 2 and BiRefNet, runs the new island check on both, and picks the model per job (prompted object or whole subject). It costs about one ticket of agent time and no image credit. If neither model passes on those two slides, the run stops etching there with a report, and the other tickets still ship, with Nano Banana 3 kept for redraws only.

a) Spike first, and stop the etch leg if both models fail. **Recommended**: no credit spend, and it de-risks the hardest leg.
b) Skip the spike and build with SAM 2.

## Q3 How much of the masterclass motion kit moves into the deck runtime? :: motion kit scope

My assumption: the core only.
If wrong: camera moves add about two tickets, and each one needs a scene shared across slides, which most decks lack.

The core is the choreography (exit then entrance families, FLIP for the brand and footer, click-to-finish), step-builds from cut-outs, and an idle-loop library (sway, bob, flat spin with alternating cogs, sand, snow, steam, beam sweep), all with `mx-` classes. Camera moves (the dolly, the swoop and the dive into a camp) stay as a written recipe in `reference/motion-and-metaphor.md`, because each one was tuned to one mountain picture. The core makes up about three tickets and is used on every illustrated deck. Camera moves suit perhaps one deck in four (my estimate).

a) The core in the runtime, camera moves as a recipe. **Recommended**: every deck uses the core.
b) Everything, camera moves included.
c) The idle-loop library only.

## Q4 How does a deck switch into illustrated mode, and what is its default spend cap? :: opt-in and budget

My assumption: `bin/deck init --illustrated` with a US$15 cap.
If wrong: each script takes its own `--cap` and nothing records the deck's mode.

The masterclass spent about US$5 to US$10 on Nano Banana 3 for 44 slides (its `tasks.jsonl` logs). `--illustrated` writes the mode and the cap into the deck's `theme.json`, and every image script checks the deck's running spend against the cap before it calls. A US$15 cap covers a deck of that size with retry room. Drawn mode stays the default, so an existing deck and a deck with no budget do not change.

a) `bin/deck init --illustrated`, default cap US$15, held per deck. **Recommended**: one switch, one budget per deck.
b) No mode; each script takes its own `--cap`.

## Q5 Where does the selection-brief template live? :: template home

My assumption: in peakstate-deck, as a script that writes brief markdown.
If wrong: peakstate-skills gains a deck-specific template, and the two skills release together.

The selection brief puts one question per outline step, marked Sequence, One slide or Set, with letter options and the concept images inline. A script in peakstate-deck writes the brief's markdown from the concept specs, then renders it with peakstate-brief's `build-brief.mjs` when that companion skill is installed, and stops with a message when it is not. Keeping it in peakstate-deck means one repo changes, and peakstate-brief stays a general tool.

a) In peakstate-deck, rendered by peakstate-brief as a companion skill. **Recommended**: one repo, no coupled release.
b) In peakstate-skills, as a peakstate-brief template.

## Provenance :: who drafted this and from what

Attribution
: Drafted by Claude (Opus 5.5) in Claude Code with the peakstate-brief and to-driver skills, from the masterclass handoff and a read this turn of `bin/deck`, `slides/deck-stage.js`, ADR 0002, the masterclass `motion.js`, `motion.css` and `MOTION-NOTES.md`, and the Spark and MARIPOSA repos.

Accountable
: Andrew Ramsden.

Limitations
: That SAM 2 and BiRefNet run well on an M1 Max is recalled, not measured; Q2's spike measures it.

References
: No external sources.
