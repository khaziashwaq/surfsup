"""Packs Poly Haven (CC0) scans into small web files. Usage: python3 -I build-nature.py folder
folder/tex holds 1k jpgs named <asset>_diff.jpg and <asset>_nor_gl.jpg; folder/trees.png and
folder/trees-tilt.png are the two pictures drawn by bake-trees.html. Models go through build-props.mjs."""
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
relief('palm_tree_bark', 'bark-relief.jpg', 130, 512)
for name, out in (('palm_tree_bark', 'bark'), ('shell_floor_01', 'shells'), ('leafy_grass', 'leaves'), ('rock_face_03', 'cliff')):
    picture(f'{name}_diff').resize((512, 512), Image.LANCZOS).save(OUT / f'{out}.webp', quality=78, method=6)

# Trees: spread leaf colour into the empty surroundings so edges do not go dark when shrunk.
colour, tilt = read('trees.png', 'RGBA'), read('trees-tilt.png', 'RGBA')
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

Image.fromarray(np.dstack([spread(colour), colour[..., 3].astype(np.uint8)])).save(OUT / 'forest.webp', quality=82, method=6, exact=True)
Image.fromarray(spread(tilt)).save(OUT / 'forest-tilt.webp', quality=80, method=6)
