"""Packs Poly Haven (CC0) scans into small web files. Usage: python3 -I build-nature.py folder
folder holds sand_02 colour/normal jpgs as sand.jpg and sand-normal.jpg, and the two canvases
drawn by bake-trees.html, draw(0) and draw(1), as trees.png and trees-normal.png."""
import sys
from pathlib import Path
import numpy as np
from PIL import Image

S = Path(sys.argv[1])
OUT = Path(__file__).parent.parent / 'public'
read = lambda n, mode: np.asarray(Image.open(S / n).convert(mode)).astype(np.float32)

# Sand: red and green are the surface tilt, blue is the grain with large blotches removed.
n, d = read('sand-normal.jpg', 'RGB'), read('sand.jpg', 'L')
smooth = np.asarray(Image.open(S / 'sand.jpg').convert('L').resize((32, 32)).resize((1024, 1024), Image.BICUBIC)).astype(np.float32)
grain = np.clip(128 + (d / smooth - 1) * 190, 0, 255)
Image.fromarray(np.dstack([n[..., 0], n[..., 1], grain]).astype(np.uint8)).save(OUT / 'sand.jpg', quality=78, subsampling=0)

# Trees: spread leaf colour into the empty surroundings so edges do not go dark when shrunk.
colour, tilt = read('trees.png', 'RGBA'), read('trees-normal.png', 'RGBA')
alpha = colour[..., 3:] / 255

def blur(x, r):
    for axis in (0, 1):
        c = np.cumsum(np.pad(x, [(r + 1, r) if a == axis else (0, 0) for a in range(3)]), axis=axis, dtype=np.float64)
        hi = np.take(c, range(2 * r + 1, c.shape[axis]), axis)
        x = (hi - np.take(c, range(hi.shape[axis]), axis)) / (2 * r + 1)
    return x

def spread(x):
    out, done = x[..., :3].copy(), alpha[..., 0] > 0.5
    for r in (2, 4, 8, 16):
        w = blur(alpha, r)
        q = ~done & (w[..., 0] > 0.01)
        out[q] = (blur(x[..., :3] * alpha, r) / (w + 1e-6))[q]
        done |= q
    return out.clip(0, 255).astype(np.uint8)

Image.fromarray(np.dstack([spread(colour), colour[..., 3].astype(np.uint8)])).save(OUT / 'trees.webp', quality=82, method=6, exact=True)
Image.fromarray(spread(tilt)).save(OUT / 'trees-tilt.webp', quality=80, method=6)
