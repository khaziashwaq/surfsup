"""Builds public/foam.webp: a tiling height map of sea foam. Low values are the last
threads of lace to vanish as foam thins out. Needs numpy and pillow."""
from pathlib import Path
import numpy as np
from PIL import Image
S = 768
rng = np.random.default_rng(3)
yy, xx = np.mgrid[0:S, 0:S] / S

def fbm(cells, octaves):
    out, amp = np.zeros((S, S)), 1.0
    for _ in range(octaves):
        g = rng.random((cells, cells))
        x, y = xx * cells, yy * cells
        i, j = x.astype(int), y.astype(int)
        f, h = x - i, y - j
        f, h = f * f * (3 - 2 * f), h * h * (3 - 2 * h)
        a = lambda dj, di: g[(j + dj) % cells, (i + di) % cells]
        out += amp * ((a(0, 0) * (1 - f) + a(0, 1) * f) * (1 - h) + (a(1, 0) * (1 - f) + a(1, 1) * f) * h)
        amp *= 0.5; cells *= 2
    return (out - out.min()) / np.ptp(out)

def cells(n, wx, wy, seed):
    """Distance to the walls between bubbles (F2 - F1), tiling."""
    r = np.random.default_rng(seed)
    pts = r.random((n, n, 2))
    x, y = (xx + wx) % 1 * n, (yy + wy) % 1 * n
    i, j = x.astype(int), y.astype(int)
    d1, d2 = np.full((S, S), 9.0), np.full((S, S), 9.0)
    for dj in range(-2, 3):
        for di in range(-2, 3):
            p = pts[(j + dj) % n, (i + di) % n]
            d = np.hypot(i + di + p[..., 0] - x, j + dj + p[..., 1] - y)
            d2 = np.where(d < d1, d1, np.minimum(d2, d)); d1 = np.minimum(d1, d)
    return d2 - d1

wx, wy = (fbm(4, 5) - 0.5) * 0.16, (fbm(4, 5) - 0.5) * 0.16
big, mid, small = cells(7, wx, wy, 1), cells(17, wx * 0.7, wy * 0.7, 2), cells(44, wx * 0.3, wy * 0.3, 5)
lace = np.minimum(big * 1.25, 0.16 + mid * 0.95)
lace = np.minimum(lace, 0.34 + small * 0.75)
v = lace * 0.72 + fbm(6, 6) * 0.42 + rng.random((S, S)) * 0.03
rank = np.empty(S * S); rank[np.argsort(v.ravel())] = np.linspace(0, 1, S * S)  # value = share of area covered
img = 1 - rank.reshape(S, S)
Image.fromarray((img * 255).astype('uint8')).save(Path(__file__).parent.parent / 'public/foam.webp', quality=82)
