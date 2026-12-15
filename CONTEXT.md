# Domain language

One word, one meaning. Use these terms exactly in code comments, docs and tickets.

| Term | Meaning |
|---|---|
| **Deck** | A folder with an `index.html`, built from `slides/*.html` fragments by its `build.py`. |
| **Built-in default** | The look a deck gets with no kit: the Keynote Basic White style held as fallback values in `slides/deck.css`. Not a theme folder. |
| **Brand kit** (kit) | A theme folder outside the clone, under `~/.config/peakstate-deck/themes/<kit>/`: `theme.json`, `colors_and_type.css`, `DESIGN.md`, `rules.md`, `assets/`. Made by first-run setup. |
| **Theme** | The engine's word for the files in a kit that `bin/deck` copies and the exporter reads (`theme.json`, stylesheets, assets). Every kit is a theme; `DESIGN.md` and `rules.md` are what make it a kit. |
| **Active kit** | The kit named in `~/.config/peakstate-deck/config.json`. A new deck uses it unless `--theme` says otherwise. |
| **Brand hooks** | The `--brand-*` CSS variables a kit sets. `deck.css` reads each one and falls back to the built-in default. |
| **First-run setup** | The flow in `reference/setup.md` that runs on the first deck request when the config folder does not exist, or when the user asks to change their brand. It never blocks the deck. |
| **Companion skill** | A separate skill this one uses when it is installed (`narrative-arc`, `sourced`, `draft-eval`, `gen-image`, `peakstate-brief`). If one is missing, say so and continue. |
| **Treatment** | A recurring slide shape (pull quote, stat wall, board, agenda, references, provenance, and so on), styled in `slides/deck.css`. A shape, never a brand mark. |
| **Review layer** | `assets/deck-comments.js`: comments, stars, hides and notes on a built deck, returned as one JSON payload. |
| **Layer stack** | A `.deck-layers` box holding three to six full-slide transparent PNGs (`.deck-layer`) that rebuild one flat illustration, named by its `data-flat`. Split once at authoring time. |
| **Idle drift** | The slow loop that moves each layer of a stack by its `--depth` while the slide is still. Not push parallax, which moves layers only during a slide change. |
| **Character loop** | A small ambient loop on a character layer: breathe, sway or blink. |
| **Settled frame** | What a slide shows with all motion stopped: print, `?export`, `?audit` and reduced motion. For a layer stack, it matches the flat illustration. |
| **Drawn mode** | The default way to make a deck: inline SVG and CSS, no image spend. |
| **Illustrated mode** | The opt-in way: concepts, a selection brief, 2K final art and cut-outs, set by `bin/deck init --illustrated`, with a per-deck image spend cap. |
| **Concept** | A 1K Nano Banana 3 image of one slide idea, with its headline, number and source drawn in. Cheap, for choosing. |
| **Selection brief** | The brief that asks, per outline step, which concepts to keep (Sequence, One slide or Set). |
| **Final art** | The 2K redraw of an approved concept with all slide text stripped. Live HTML text goes over it. |
| **Plate** | The final art of one slide, the source every cut-out is cut from. |
| **Clean plate** | The plate with every moving object painted out. |
| **Cut-out** | One moving object, deep-etched from the plate, stored cropped with its x and y in plate coordinates (`cutouts.json`). Never resized or moved. Not a layer stack layer, which is full-canvas. |
| **Deep-etch** | A cut along the object's outline, so the cut-out holds that object and nothing else. |
| **Layer audit** | `bin/deck check-layers`: the composite check and the island check, written to `art/layers-audit.json` and enforced by `?audit`. |
| **Click-state sheet** | One image of every click of every built slide, with each cut-out alone on a checkerboard. |
| **Choreography** | The `transition="choreo"` slide change: the old slide leaves, then the new one builds in families, while the brand and footer stay. |
| **Idle-loop library** | The named `mx-` loops (sway, bob, spin, sand, snow, steam, sweep, follow) for cut-outs. |
