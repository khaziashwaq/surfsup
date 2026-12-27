"""Packs a Poly Haven sky (.hdr, CC0) into a small image. Usage: python3 -I build-sky.py sky_4k.hdr
Stores sqrt(v / (1 + v)) per channel, sun centred, upper half only; src/sky.ts undoes this."""
import sys
import numpy as np
from PIL import Image

data = open(sys.argv[1], 'rb').read()
i = data.index(b'\n\n') + 2
j = data.index(b'\n', i)
size = data[i:j].split()
h, w = int(size[1]), int(size[3])
buf = data[j + 1:]
rgbe = np.zeros((h, 4, w), np.uint8)
k = 0
for y in range(h):
    k += 4
    for c in range(4):
        x = 0
        while x < w:
            n = buf[k]
            if n > 128:
                n -= 128
                rgbe[y, c, x:x + n] = buf[k + 1]
                k += 2
            else:
                rgbe[y, c, x:x + n] = np.frombuffer(buf, np.uint8, n, k + 1)
                k += n + 1
            x += n
rgbe = rgbe.transpose(0, 2, 1).astype(np.float32)
sky = rgbe[..., :3] * np.exp2(rgbe[..., 3:] - 136)
light = sky.sum(2)
sy, sx = np.unravel_index(light.argmax(), light.shape)
elevation = np.pi / 2 - np.pi * (sy + 0.5) / h
rows = np.pi / 2 - np.pi * (np.arange(h) + 0.5) / h
area = (np.cos(rows) * (np.pi / h) * (2 * np.pi / w))[:, None, None]
disc = sky * (light > light.max() * 0.02)[..., None]
sun = (disc * area).sum((0, 1))
up = np.clip(np.sin(rows), 0, 1)[:, None, None]
rest = ((sky - disc) * area * up).sum((0, 1))
print('sun elevation', np.degrees(elevation), 'sun light', sun, 'sky light', rest)
sky = np.roll(sky, w // 2 - sx, 1)[: h // 2] / np.median(sky[: h // 2].mean(2)) * 0.5
packed = np.sqrt(sky / (1 + sky)) * 255 + np.random.default_rng(1).uniform(-0.5, 0.5, sky.shape)
Image.fromarray(np.clip(packed + 0.5, 0, 255).astype(np.uint8)).save('public/sky.webp', quality=94, method=5)
print('median scale', np.median((rgbe[..., :3] * np.exp2(rgbe[..., 3:] - 136))[: h // 2].mean(2)))
