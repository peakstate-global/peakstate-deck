# 0002: Layered illustrations move in CSS, and are split once at authoring time

Date: 2026-12-12. Status: accepted.

## Context

A slide illustration can be split by Nano Banana 3 into transparent layers, so the layers can
drift and a character can breathe, sway and blink while the slide is on screen. The deck already
has push parallax in `deck-stage.js` (motion during a slide change) and the `data-ambient` marker
for loops that run for the whole slide.

## Decision

- **Idle motion is CSS keyframes in `slides/deck.css`**, driven by custom properties
  (`--depth`, `--deck-drift-max`, `--deck-drift-period`, `--deck-blink-period`). No runtime timer.
- **Time drives the drift, never the pointer.**
- **Layers are split once at authoring time** and kept as PNGs in the deck folder. A build never
  calls a network.
- **A layer stack takes no push parallax.** Push parallax moves a layer by most of a slide's
  height, and a generated layer has no overscan for that.
- **A split that does not rebuild the flat image is not used.** The slide gets the flat image.
- **PowerPoint gets one flat picture by default** (`--layers flat`), with `--layers stacked` as an
  option.

## Rejected

- **A JavaScript animation loop in `deck-stage.js`.** CSS already stops cleanly for print and
  reduced motion, the browser runs it off the main thread, and the `?motion` audit and the click
  fast-forward rule already see CSS animations. A script loop would need its own stop rules for
  every one of those cases.
- **Pointer-follow drift.** On a projector the room never sees the pointer, and on the presenter's
  laptop the scene moves each time the presenter reaches for the trackpad.
- **Splitting on every build.** It costs about US$0.20 per illustration per build, needs the API key
  wherever the deck builds, and can return different layers each time, so an approved slide can
  change.
- **Stacked pictures as the only PowerPoint form.** Four 2K transparent PNGs per slide make a large
  file. Flat is the default; stacked stays available for someone who wants to move a layer.
