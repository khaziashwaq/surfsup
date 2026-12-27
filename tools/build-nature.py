"""Packs Poly Haven (CC0) scans into small web files. Usage: python3 -I build-nature.py folder
folder/tex holds 1k jpgs named <asset>_diff.jpg and <asset>_nor_gl.jpg; folder/trees.png and
folder/trees-tilt.png are the two pictures drawn by bake-trees.html, folder/light.raw comes from build-land.mjs. Models go through build-props.mjs."""
import sys
from pathlib import Path
import numpy as np
from PIL import Image

S = Path(sys.argv[1])
OUT = Path(__file__).parent.parent / 'public'
read = lambda n, mode: np.asarray(Image.open(S / n).convert(mode)).astype(np.float32)

def picture(name):
    return Image.open(S / 'tex' / f'{name}.jpg').convert('RGB')

def relief(name, out, contrast=190, size=1024):
    """Red and green are the surface tilt, blue is light and dark detail with large blotches removed."""
    n = np.asarray(picture(f'{name}_nor_gl').resize((size, size), Image.LANCZOS)).astype(np.float32)
    grey = picture(f'{name}_diff').convert('L').resize((size, size), Image.LANCZOS)
    smooth = np.asarray(grey.resize((32, 32)).resize((size, size), Image.BICUBIC)).astype(np.float32)
    detail = np.clip(128 + (np.asarray(grey).astype(np.float32) / smooth - 1) * contrast, 0, 255)
    Image.fromarray(np.dstack([n[..., 0], n[..., 1], detail]).astype(np.uint8)).save(OUT / out, quality=78, subsampling=0)

relief('sand_02', 'sand.jpg')
relief('damp_beach_sand_02', 'sand-wet.jpg', 130, 512)
for name, out, size in (('palm_tree_bark', 'bark', 512), ('aerial_rocks_02', 'cliff', 1024), ('cliff_side', 'ledges', 512), ('brown_mud_leaves_01', 'creeper', 512)):
    picture(f'{name}_diff').resize((size, size), Image.LANCZOS).save(OUT / f'{out}.webp', quality=76, method=6)

# Sun, sky and gullies over the whole island, from build-land.mjs.
Image.fromarray(np.fromfile(S / 'light.raw', np.uint8).reshape(720, 1120, 3)).save(OUT / 'land-light.webp', quality=84, method=6)

# Rainforest from above, 80 m across and repeating: which way each crown faces, the gaps between, and its own shade of green.
N, M = 1024, 80
rng = np.random.default_rng(4)
yy, xx = np.mgrid[0:N, 0:N] * (M / N)
high, tone = np.zeros((N, N)), np.full((N, N), 0.5)
def lumps(cells):
    # Distance to the nearest of many scattered points, wrapped round the edges: clumps of leaves.
    pts, best = rng.random((cells * cells, 2)) + np.stack(np.mgrid[0:cells, 0:cells], -1).reshape(-1, 2), np.full((N, N), 9.0)
    grid, gx, gy = pts.reshape(cells, cells, 2), xx / M * cells, yy / M * cells
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            cy, cx = np.floor(gy).astype(int) + i, np.floor(gx).astype(int) + j
            q = grid[cy % cells, cx % cells]
            best = np.minimum(best, np.hypot(gy - q[..., 0] - (cy - cy % cells), gx - q[..., 1] - (cx - cx % cells)))
    return 1 - np.clip(best, 0, 1)
clumps, leaves = lumps(56), lumps(170)
for _ in range(330):
    cx, cy, r, h, t = rng.random() * M, rng.random() * M, 2.2 + 4.6 * rng.random() ** 1.6, 3 + 6 * rng.random(), rng.random()
    dx, dy = (xx - cx + M / 2) % M - M / 2, (yy - cy + M / 2) % M - M / 2
    a, d = np.arctan2(dy, dx), np.hypot(dx, dy)
    edge = r * (1 + 0.14 * np.sin(3 * a + cx) + 0.10 * np.sin(5 * a + cy) + 0.07 * np.sin(9 * a + cx * 2))
    dome = np.where(d < edge, h + r * 0.75 * np.sqrt(np.clip(1 - (d / edge) ** 2, 0, 1)), 0)
    dome += (dome > 0) * (clumps * 1.1 + leaves * 0.35)
    tone = np.where(dome > high, t, tone)
    high = np.maximum(high, dome)
wide = np.asarray(Image.fromarray(np.tile(high, (3, 3)).astype(np.float32)).resize((N * 3 // 40, N * 3 // 40), Image.BOX).resize((N * 3, N * 3), Image.BICUBIC))[N:2 * N, N:2 * N]
gaps = np.clip(0.55 + (high - wide) / 7, 0.05, 1)
soft = (high + np.roll(high, 1, 0) + np.roll(high, -1, 0) + np.roll(high, 1, 1) + np.roll(high, -1, 1)) / 5
gx, gz = (np.roll(soft, -1, 1) - np.roll(soft, 1, 1)) * N / M / 2, (np.roll(soft, -1, 0) - np.roll(soft, 1, 0)) * N / M / 2
k = 1 / np.sqrt(1 + gx * gx + gz * gz)
Image.fromarray((np.dstack([-gx * k * 0.5 + 0.5, -gz * k * 0.5 + 0.5, gaps]) * 255).clip(0, 255).astype(np.uint8)).save(OUT / 'canopy.webp', quality=82, method=6)
Image.fromarray((tone * 255).astype(np.uint8)).resize((512, 512), Image.LANCZOS).save(OUT / 'canopy-tone.webp', quality=60, method=6)

# Trees: spread leaf colour into the empty surroundings so edges do not go dark when shrunk.
colour, tilt = read('trees.png', 'RGBA'), read('trees-tilt.png', 'RGBA')
colour[357:384, :, 3] = 0 # the patch of ground the island trees were scanned on, which would show as pale lines from afar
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

Image.fromarray(np.dstack([spread(colour), colour[..., 3].astype(np.uint8)])).save(OUT / 'trees.webp', quality=80, method=6, exact=True)
Image.fromarray(spread(tilt)).save(OUT / 'trees-tilt.webp', quality=74, method=6)
