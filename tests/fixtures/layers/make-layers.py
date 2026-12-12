"""Write the flat-colour layer stack the layer-stack fixture deck uses.

Four full-canvas PNGs, back to front (sky, far ground, near ground, a
character block), the flat picture they composite to, and a small blink
overlay (a dark bar for the eyes, cropped to its own box). Standard library
only, so anyone can re-run it:

    python3 tests/fixtures/layers/make-layers.py
"""
import struct
import zlib
from pathlib import Path

W, H = 160, 90
HERE = Path(__file__).parent

# (colour, box as x0, y0, x1, y1); outside the box the layer is transparent.
LAYERS = [
    ((0x2B, 0x4C, 0x7E), (0, 0, W, H)),        # sky, opaque
    ((0x5A, 0x7D, 0x4F), (0, 45, W, H)),       # far ground
    ((0x3E, 0x5C, 0x34), (0, 68, W, H)),       # near ground
    ((0xC9, 0x5A, 0x33), (100, 30, 116, 75)),  # character
]


def png(path, pixels):
    h, w = len(pixels), len(pixels[0])
    rows = b''.join(b'\x00' + bytes(c for px in row for c in px) for row in pixels)
    chunk = lambda tag, data: (struct.pack('>I', len(data)) + tag + data +
                               struct.pack('>I', zlib.crc32(tag + data)))
    path.write_bytes(b'\x89PNG\r\n\x1a\n' +
                     chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) +
                     chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))


flat = [[(0, 0, 0, 255)] * W for _ in range(H)]
for k, (rgb, (x0, y0, x1, y1)) in enumerate(LAYERS, 1):
    inside = lambda x, y: x0 <= x < x1 and y0 <= y < y1
    png(HERE / f'scene-layer-{k}.png',
        [[rgb + (255,) if inside(x, y) else (0, 0, 0, 0) for x in range(W)] for y in range(H)])
    for y in range(H):
        for x in range(W):
            if inside(x, y):
                flat[y][x] = rgb + (255,)
png(HERE / 'scene.png', flat)

# Blink: 6 x 2 px at (105, 36) on the canvas, so left 65.625%, top 40%, width 3.75%.
png(HERE / 'scene-blink.png', [[(0x1E, 0x1E, 0x1E, 255)] * 6 for _ in range(2)])
