# 0003: Illustrated mode etches locally, and the layer audit runs in Pillow

Date: 2026-12-16. Status: accepted.

## Context

The masterclass deck built its motion from cut-outs of 2K final art. Review rounds 1 to 4 found
cut-outs that carried stray lines, parts of neighbours and text from another step. Each one was
found by eye. Nano Banana 3 is poor at clean etching, and paying it to retry a cut wastes credit.
A free segmentation model and an automatic check were needed.

## Decision

- **Deep-etch runs on the authoring machine**, as `bin/deck etch`, with SAM 2 for point or box
  prompts and BiRefNet for whole subjects, in its own venv. A build never calls the network.
- **Nano Banana 3 does what it is good at.** Its layer split gives clean, complete background
  layers, and its mask edit fills a gap. A split layer is a hint for the etch (its box is the
  prompt), and the cut-out keeps the plate's own pixels, so the composite check compares like
  with like.
- **The layer audit runs in Pillow** (`bin/deck check-layers`) and writes a record of file hashes.
  `?audit` enforces the record and flags a stale one.

## Rejected

- **A segmentation service on MARIPOSA, called through Spark.** It would need a model server on
  the Windows box, a Spark API route, Fleet Agent Surface auth and an upload of every 2K plate:
  three repos and a running host, for a job one laptop does free and offline. Worth building only
  if another app (Spark's canvas) asks for prompted etching.
- **Spark's browser background removal.** It takes no point or box prompt, so it cannot pick one
  object out of a crowded plate.
- **Pixel checks inside `?audit` in the browser.** A deck opened from `file://` taints a canvas,
  so `getImageData` throws on the art.
- **Paying Nano Banana 3 to re-cut a failed layer.** Measured over four rounds: it does not etch
  cleanly, and each retry costs about US$0.05.
