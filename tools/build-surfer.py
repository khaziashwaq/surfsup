"""Builds public/surfer.glb, public/skin.jpg and public/surfer.json.

Source: MakeHuman / MPFB2 (CC0). Usage:
  python3 tools/build-surfer.py <mpfb2>/src/mpfb/data <young_lightskinned_male_diffuse.png>
Needs numpy and pillow. Output is committed, so this only runs to change the character.
"""
import gzip, json, struct, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

DATA, SKIN = Path(sys.argv[1]), sys.argv[2]
OUT = Path(__file__).parent.parent / 'public'
rng = np.random.default_rng(7)

# ---- base mesh ----
verts, uvs, faces, group = [], [], {}, None
for line in open(DATA / '3dobjs/base.obj'):
    p = line.split()
    if not p: continue
    if p[0] == 'v': verts.append([float(a) for a in p[1:4]])
    elif p[0] == 'vt': uvs.append([float(a) for a in p[1:3]])
    elif p[0] == 'g': group = p[1]
    elif p[0] == 'f': faces.setdefault(group, []).append([[int(b) - 1 for b in a.split('/')[:2]] for a in p[1:]])
V, UV = np.array(verts), np.array(uvs)

def target(name):
    d = np.zeros_like(V)
    for line in gzip.open(DATA / 'targets' / f'{name}.target.gz', 'rt'):
        p = line.split()
        if len(p) == 4 and p[0][0] != '#': d[int(p[0])] = [float(a) for a in p[1:]]
    return d

M = 'macrodetails/'
SHAPE = {
    M + 'caucasian-male-young': 0.62, M + 'asian-male-young': 0.2, M + 'african-male-young': 0.18,
    M + 'universal-male-young-maxmuscle-minweight': 0.5,
    M + 'universal-male-young-maxmuscle-averageweight': 0.3,
    M + 'universal-male-young-averagemuscle-averageweight': 0.12,
    M + 'universal-male-young-averagemuscle-minweight': 0.08,
    M + 'height/male-young-maxmuscle-averageweight-maxheight': 0.18,
    M + 'proportions/male-young-maxmuscle-averageweight-idealproportions': 0.6,
}
# His own face: strong jaw and cheekbones, eyes relaxed rather than wide.
FACE = {'chin/chin-width-incr': 0.2, 'chin/chin-bones-incr': 0.3, 'chin/chin-prominent-incr': 0.15, 'mouth/mouth-scale-horiz-incr': 0.2}
for s in 'lr':
    FACE |= {f'eyes/{s}-eye-height2-decr': 0.3, f'eyes/{s}-eye-scale-decr': 0.2, f'cheek/{s}-cheek-bones-incr': 0.45, f'cheek/{s}-cheek-volume-decr': 0.4}
SHAPE |= FACE
for name, k in SHAPE.items(): V = V + target(name) * k

U = 'expression/units/caucasian/'
smile = sum(target(U + n) * k for n, k in {
    'mouth-corner-puller': 1.15, 'mouth-part-later': 0.45, 'mouth-retraction': 0.3, 'mouth-upward-retraction': 0.25,
    'eye-left-slit': 0.65, 'eye-right-slit': 0.65, 'eyebrows-left-extern-up': 0.2, 'eyebrows-right-extern-up': 0.2}.items())
blink = target(U + 'eye-left-closure') + target(U + 'eye-right-closure')
# At rest: lips together, corners lifted, eyes a little narrowed against the sun.
warm = sum(target(U + n) * k for n, k in {
    'mouth-corner-puller': 0.55, 'eye-left-slit': 0.3, 'eye-right-slit': 0.3, 'eyebrows-left-down': 0.15, 'eyebrows-right-down': 0.15}.items())
MORPHS = {'smile': smile * 0.1, 'blink': blink * 0.1, 'warm': warm * 0.1}

V *= 0.1  # decimetres to metres
floor = V[:13380, 1].min()
V[:, 1] -= floor
print('height', V[:13380, 1].max())

# ---- skeleton: every bone rests unrotated, so poses are plain world rotations ----
rig = json.load(open(DATA / 'rigs/standard/rig.mixamo.json'))['bones']
weights = json.load(open(DATA / 'rigs/standard/weights.mixamo.json'))['weights']
order = []
def visit(b):
    order.append(b)
    for c in rig:
        if rig[c]['parent'] == b: visit(c)
visit('mixamorig:Hips')
obj_groups = {g: np.unique([c[0] for f in fs for c in f]) for g, fs in faces.items()}
def joint(spec):
    if spec['strategy'] == 'CUBE': return V[obj_groups[spec['cube_name']]].mean(0)
    return V[spec['vertex_indices']].mean(0)
head = {b: joint(rig[b]['head']) for b in order}
tail = {b: joint(rig[b]['tail']) for b in order}
W = np.zeros((len(V), len(order)))
for i, b in enumerate(order):
    for v, w in weights.get(b, []): W[v, i] = w

def triangles(fs):
    return np.array([[f[0], f[i], f[i + 1]] for f in fs for i in range(1, len(f) - 1)])

def smooth_normals(P, tris):
    n = np.zeros_like(P)
    a, b, c = (P[tris[:, i]] for i in range(3))
    fn = np.cross(b - a, c - a)
    for i in range(3): np.add.at(n, tris[:, i], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)

def split(P, N, tris):
    """Unique (position, uv) pairs, as glTF needs."""
    pairs, idx = np.unique(tris.reshape(-1, 2), axis=0, return_inverse=True)
    top = np.argsort(-W[pairs[:, 0]], axis=1)[:, :4]
    w = np.take_along_axis(W[pairs[:, 0]], top, 1)
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    return dict(src=pairs[:, 0], pos=P[pairs[:, 0]], nrm=N[pairs[:, 0]], uv=UV[pairs[:, 1]], joints=top, weights=w, idx=idx.reshape(-1))

hip_y = head['mixamorig:Hips'][1]
knee_y = head['mixamorig:LeftLeg'][1]
WAIST, HEM = hip_y + 0.095, knee_y + 0.085

# ---- body ----
body = triangles(faces['body'])
bn = smooth_normals(V, body[:, :, 0])
arm_x = 0.3
cy = V[body[:, :, 0], 1]
cx = np.abs(V[body[:, :, 0], 0])
hidden = ((cy < WAIST - 0.012) & (cy > HEM + 0.06) & (cx < arm_x)).all(1)
bodymesh = split(V, bn, body[~hidden])
teeth = triangles(faces['helper-upper-teeth'] + faces['helper-lower-teeth'])
teethmesh = split(V, smooth_normals(V, teeth[:, :, 0]), teeth)

# How boxed-in each point is by the rest of the body: eye sockets, nostrils, under the jaw, armpits.
bv = np.unique(body[:, :, 0])
area_v = np.zeros(len(V)); tri = V[body[:, :, 0]]
np.add.at(area_v, body[:, :, 0].reshape(-1), np.repeat(np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1) / 6, 3))
boxed = np.zeros(len(V))
for part in np.array_split(bv, 60):
    d = V[bv][None] - V[part][:, None]
    r2 = (d ** 2).sum(-1) + 1e-9
    near = np.clip(np.einsum('ijk,ik->ij', d, bn[part]) / np.sqrt(r2), 0, 1) * np.clip(-np.einsum('ijk,jk->ij', d, bn[bv]) / np.sqrt(r2), 0, 1)
    a = area_v[bv][None] / np.pi
    boxed[part] = (near * a / (r2 + a) * (r2 < 0.3 ** 2)).sum(1)
boxed = np.clip(boxed, 0, 1)

# ---- boardshorts: the clothing shell, loosened towards the hem ----
tights = triangles(faces['helper-tights'])
ty = V[tights[:, :, 0], 1]
tights = tights[(ty < WAIST).any(1) & (ty > HEM).any(1) & (np.abs(V[tights[:, :, 0], 0]) < arm_x).all(1)]
P = V.copy()
sn = smooth_normals(V, tights[:, :, 0])
used = np.unique(tights[:, :, 0])
adj = {v: set() for v in used}
for t in tights[:, :, 0]:
    for a in range(3): adj[t[a]] |= {t[(a + 1) % 3], t[(a + 2) % 3]}
P[used] = V[used] + sn[used] * 0.008
for _ in range(14):  # relax, so it hangs like cloth rather than clinging
    Q = P.copy()
    for v in used: Q[v] = P[v] * 0.5 + P[list(adj[v])].mean(0) * 0.5
    P = Q
leg = {s: (head[f'mixamorig:{s}UpLeg'], head[f'mixamorig:{s}Leg']) for s in ('Left', 'Right')}
for v in used:
    t = np.clip((WAIST - P[v, 1]) / (WAIST - HEM), 0, 1)
    a, b = leg['Left' if P[v, 0] > 0 else 'Right']
    k = np.clip((P[v, 1] - a[1]) / (b[1] - a[1]), 0, 1)
    axis = a + (b - a) * k
    out = np.array([P[v, 0] - axis[0], 0, P[v, 2] - axis[2]])
    out /= np.linalg.norm(out) + 1e-9
    n = sn[v]
    P[v] += n * (0.007 + 0.011 * min(1, t * 3)) + out * 0.022 * t ** 1.5
    ang = np.arctan2(out[2], out[0])
    P[v] += out * 0.005 * t * np.sin(ang * 5 + P[v, 1] * 18)
P[used, 1] = np.clip(P[used, 1], HEM, WAIST)
rim = used[V[used, 1] >= WAIST - 0.02]
P[rim] += np.array([1, 0, 1]) * sn[rim] * 0.005
P[used[V[used, 1] >= WAIST], 1] = WAIST  # straight waistband and hem
P[used[V[used, 1] <= HEM], 1] = HEM
sn2 = smooth_normals(P, tights[:, :, 0])
shorts = split(P, sn2, tights)
sp = shorts['pos']
shorts['uv'] = np.stack([sp[:, 0] / 0.5 + 0.5 + sp[:, 2] * 0.4, (WAIST - sp[:, 1]) / (WAIST - HEM)], 1)
# Shorts follow thighs and hips only.
keep = [i for i, b in enumerate(order) if b.split(':')[1] in ('Hips', 'LeftUpLeg', 'RightUpLeg', 'Spine')]
sw = W[shorts['src']][:, keep]
sw /= np.maximum(sw.sum(1, keepdims=True), 1e-9)
shorts['joints'], shorts['weights'] = np.tile(keep, (len(sw), 1)), sw

# ---- skin texture: position map in UV space, so features are painted in 3D ----
S = 2048
pos_map = np.zeros((S, S, 3)); nrm_map = np.zeros((S, S, 3)); box_map = np.zeros((S, S)); covered = np.zeros((S, S), bool)
for t in body:
    p, q = V[t[:, 0]], UV[t[:, 1]] * [S, -S] + [0, S]
    nn = bn[t[:, 0]]
    x0, y0 = np.floor(q.min(0)).astype(int); x1, y1 = np.ceil(q.max(0)).astype(int)
    X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
    X, Y = X.clip(0, S - 1), Y.clip(0, S - 1)
    (ax, ay), (bx, by), (cx_, cy_) = q
    den = (by - cy_) * (ax - cx_) + (cx_ - bx) * (ay - cy_)
    if abs(den) < 1e-9: continue
    l0 = ((by - cy_) * (X - cx_) + (cx_ - bx) * (Y - cy_)) / den
    l1 = ((cy_ - ay) * (X - cx_) + (ax - cx_) * (Y - cy_)) / den
    l2 = 1 - l0 - l1
    m = (l0 > -0.02) & (l1 > -0.02) & (l2 > -0.02)
    L = np.stack([l0[m], l1[m], l2[m]], 1)
    pos_map[Y[m], X[m]] = L @ p; nrm_map[Y[m], X[m]] = L @ nn; box_map[Y[m], X[m]] = L @ boxed[t[:, 0]]; covered[Y[m], X[m]] = True

def noise(shape, cell):
    n = rng.random((shape[0] // cell[0] + 2, shape[1] // cell[1] + 2))
    im = Image.fromarray((n * 255).astype('uint8')).resize((shape[1], shape[0]), Image.BICUBIC)
    return np.asarray(im) / 255.0
ss = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))

img = np.asarray(Image.open(SKIN).convert('RGB').resize((S, S), Image.LANCZOS)) / 255.0
img = np.where(covered[..., None], img, img)
lum = img.mean(-1, keepdims=True)
tan = img * np.array([0.80, 0.665, 0.545]) * (0.9 + 0.25 * (lum - 0.7))
X, Y, Z = pos_map[..., 0], pos_map[..., 1], pos_map[..., 2]
up = nrm_map[..., 1]
eyeL = V[obj_groups['helper-l-eye']]; eye_c = eyeL.mean(0); eye_r = (eyeL.max(0) - eyeL.min(0)).mean() / 2
chin = head['mixamorig:Head'][1]
face_front = (Y > chin - 0.03) & (Z > eye_c[2] - 0.055)
top_y = V[:13380, 1].max()
# Sun-weathered: warmer on shoulders, nose and cheekbones, with freckles.
sun = ss(0.2, 0.9, up) * (Y > hip_y) + ss(0.075, 0.115, Z - head['mixamorig:Head'][2]) * face_front * 0.7
tan *= 1 - sun[..., None] * np.array([0.05, 0.14, 0.16])
mott = noise((S, S), (40, 40)) * 0.5 + noise((S, S), (13, 13)) * 0.3 + noise((S, S), (5, 5)) * 0.2 - 0.5
tan *= 1 + mott[..., None] * np.array([0.10, 0.15, 0.16])
fre = np.asarray(Image.fromarray(((rng.random((S, S)) > 0.9975) * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(1.3))) / 255.0
tan *= 1 - np.clip(fre * 5, 0, 1)[..., None] * sun[..., None] * np.array([0.22, 0.32, 0.36])
pores = rng.normal(0, 1, (S, S))
tan *= 1 + pores[..., None] * 0.018

# Eyebrows and stubble.
ax = np.abs(X)
t = (ax - (eye_c[0] - 0.0165)) / 0.047
brow_y = eye_c[1] + 0.019 + 0.005 * np.sin(np.clip(t, 0, 1) * 2.1) - 0.005 * np.clip(t, 0, 1) ** 3
half = 0.0044 * (1 - 0.6 * np.clip(t, 0, 1))
inside = ss(-0.03, 0.1, t) * (1 - ss(0.86, 1.02, t)) * (1 - ss(0.4, 1.25, np.abs(Y - brow_y) / half)) * face_front * 0.62
streak = noise((S, S), (3, 9)) * 0.6 + rng.random((S, S)) * 0.4
brow = np.clip(inside * (0.55 + streak * 0.75), 0, 0.93)
hair_col = np.array([0.20, 0.125, 0.07])
tan = tan * (1 - brow[..., None]) + hair_col * brow[..., None]
mouth_y = eye_c[1] - 0.068
beard = (1 - ss(mouth_y + 0.012, mouth_y + 0.03, Y + np.maximum(0, 0.05 - ax) * 0.0 - np.maximum(0, ax - 0.03) * 1.1)) * ss(chin - 0.035, chin + 0.0, Y) * (Z > head['mixamorig:Head'][2] + 0.0)
lip = (np.abs(Y - mouth_y) < 0.012) & (ax < 0.029)
stub = np.clip(beard * (0.25 + 0.75 * (rng.random((S, S)) > 0.72)) * 0.42, 0, 1) * ~lip
stub = np.asarray(Image.fromarray((stub * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(0.8))) / 255.0
tan = tan * (1 - stub[..., None]) + np.array([0.24, 0.15, 0.09]) * stub[..., None]

# Creases go warm and dark, as they do in real skin.
tan *= 1 - ss(0.12, 0.95, box_map)[..., None] * (1 - 0.7 * ss(eye_c[1] - 0.09, eye_c[1] - 0.12, pos_map[..., 1]))[..., None] * np.array([0.52, 0.70, 0.74])

# ---- hair roots ----
hc = head['mixamorig:Head']
def hairline(p):
    phi = np.degrees(np.arctan2(np.abs(p[:, 0]), p[:, 2] - (hc[2] + 0.005)))  # 0 = face, 180 = back
    y = np.interp(phi, [0, 28, 48, 62, 78, 96, 115, 140, 180], [0.080, 0.079, 0.064, 0.042, 0.018, 0.004, -0.03, -0.055, -0.062])
    y = y + 0.0035 * np.sin(p[:, 0] * 420 + 1) + 0.002 * np.sin(p[:, 0] * 1130)
    return eye_c[1] + y * 0.92
scalp3d = pos_map.reshape(-1, 3)
is_scalp = (covered.reshape(-1) & (scalp3d[:, 1] > hairline(scalp3d)) & (scalp3d[:, 1] > chin)).reshape(S, S)
sm = np.asarray(Image.fromarray((is_scalp * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(9))) / 255.0
sm = np.clip(sm * 1.2 - 0.1, 0, 1)[..., None] * 0.8
tan = tan * (1 - sm) + np.array([0.17, 0.105, 0.06]) * (0.8 + 0.4 * streak[..., None]) * sm
Image.fromarray((np.clip(tan, 0, 1) * 255).astype('uint8')).save(OUT / 'skin.jpg', quality=84)

bt = body[:, :, 0]
a, b, c = V[bt[:, 0]], V[bt[:, 1]], V[bt[:, 2]]
area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
cen = (a + b + c) / 3
ok = (cen[:, 1] > hairline(cen)) & (cen[:, 1] > chin)
outward = ((np.cross(b - a, c - a)) * (cen - (hc + [0, 0.09, 0.01]))).sum(1) > 0
ear = (np.abs(cen[:, 0]) > np.percentile(np.abs(cen[ok & (cen[:, 1] > eye_c[1] + 0.03)][:, 0]), 99.5) + 0.002)
area_all = area.copy()
area = area * (ok & outward & ~ear)
roots, normals = [], []
cand = rng.choice(len(bt), 9000, p=area / area.sum())
for i in cand:  # rejection sampling keeps the strands evenly spread
    r = np.sort(rng.random(2)); w = np.array([r[0], r[1] - r[0], 1 - r[1]])
    p = w @ V[bt[i]]
    if roots and np.min(np.sum((np.array(roots) - p) ** 2, 1)) < 0.0066 ** 2: continue
    n = w @ bn[bt[i]]
    roots.append(p); normals.append(n / np.linalg.norm(n))
print('hair roots', len(roots))

# ---- lashes and brows: real hairs, each a thin tapered ribbon that moves with the skin under it ----
hairs = []  # (vertex ids, weights, offsets from that skin point, widths)
def ribbon(ids, w, path, width):
    hairs.append((np.asarray(ids), np.asarray(w, float), np.asarray(path), width))
for s in 'lr':
    for which, n, length in ((2, 70, 0.0092), (1, 40, 0.005)):
        f = np.array(faces[f'helper-{s}-eyelashes-{which}']).reshape(-1, 2)
        pairs = np.unique(f, axis=0)
        u, v = UV[pairs[:, 1]].T
        v = v if which == 2 else -v
        columns = [np.where(np.abs(u - c) < 0.0008)[0] for c in np.unique(np.round(u, 3))]
        rootv = np.array([pairs[c[np.argmin(v[c])], 0] for c in columns if len(c) > 1])
        tipv = np.array([pairs[c[np.argmax(v[c])], 0] for c in columns if len(c) > 1])
        o = np.argsort(np.abs(V[rootv, 0])); rootv, tipv = rootv[o], tipv[o]
        for k in range(n):
            t = (k + rng.random()) / n * (len(rootv) - 1.001); i = int(t); fr = t - i
            root = V[rootv[i]] * (1 - fr) + V[rootv[i + 1]] * fr
            tip = V[tipv[i]] * (1 - fr) + V[tipv[i + 1]] * fr
            d = tip - root; d[0] += (V[rootv].mean(0)[0] - root[0]) * -0.25; d += rng.normal(0, 0.0008, 3); d /= np.linalg.norm(d)
            L_ = length * (0.7 + 0.5 * rng.random()) * (0.6 + 0.4 * np.sin(np.pi * min(1, t / len(rootv) * 0.8 + 0.25)))
            curl = np.array([0, 1 if which == 2 else -0.6, 0])
            ribbon([rootv[i], rootv[i + 1]], [1 - fr, fr], [d * L_ * q + curl * L_ * 0.35 * q * q for q in (0, 0.35, 0.7, 1)], 0.00042)
face_t = np.where((np.abs(cen[:, 1] - eye_c[1] - 0.022) < 0.02) & (cen[:, 2] > eye_c[2] - 0.05))[0]
for i in rng.choice(face_t, 9000, p=area_all[face_t] / area_all[face_t].sum()):
    q = np.sort(rng.random(2)); w = np.array([q[0], q[1] - q[0], 1 - q[1]]); p = w @ V[bt[i]]
    t = (abs(p[0]) - (eye_c[0] - 0.0165)) / 0.047
    if not 0 < t < 1: continue
    mid = eye_c[1] + 0.019 + 0.005 * np.sin(t * 2.1) - 0.005 * t ** 3
    if rng.random() > (1 - abs(p[1] - mid) / (0.0044 * (1 - 0.6 * t))) * 1.3 * min(1, t * 6 + 0.3): continue
    n = w @ bn[bt[i]]; sx = np.sign(p[0])
    d = np.array([sx * (0.35 + 0.9 * t), 0.95 - 1.25 * t + (mid - p[1]) * 90, 0]) + rng.normal(0, 0.15, 3)
    d -= n * (d @ n); d /= np.linalg.norm(d); L_ = 0.0058 * (0.7 + 0.5 * rng.random())
    ribbon(bt[i], w, [n * 0.0002 + d * L_ * q + n * L_ * 0.55 * q * (1 - q * 0.8) for q in (0, 0.5, 1)], 0.0003)
lp, ln, li, lsrc = [], [], [], []
for h, (ids, w, path, width) in enumerate(hairs):
    base = w @ V[ids]; n = w @ bn[ids] if np.linalg.norm(bn[ids]) > 0 else np.array([0, 0, 1.0]); n = n / (np.linalg.norm(n) + 1e-9)
    side = np.cross(path[-1] - path[0], n + [0, 0, 0.5]); side /= np.linalg.norm(side) + 1e-9
    k0 = len(lp)
    for j, q in enumerate(path):
        ww = width * (1 - 0.85 * j / (len(path) - 1))
        for sgn in (-0.5, 0.5): lp.append(base + q + side * ww * sgn); ln.append(n); lsrc.append(h)
        if j: a_ = k0 + j * 2; li += [a_ - 2, a_ - 1, a_, a_ - 1, a_ + 1, a_]
lsrc = np.array(lsrc)
headj = [b.split(':')[1] for b in order].index('Head')
print('lash and brow hairs', len(hairs))
lashes = dict(pos=np.array(lp), nrm=np.array(ln), uv=np.zeros((len(lp), 2)), joints=np.tile([headj, 0, 0, 0], (len(lp), 1)),
              weights=np.tile([1.0, 0, 0, 0], (len(lp), 1)), idx=np.array(li),
              morph=lambda d: np.array([w @ d[ids] for ids, w, _, _ in hairs])[lsrc])

# ---- glb ----
blob, views, accs = bytearray(), [], []
def acc(arr, kind, ctype, tgt=None, minmax=False):
    raw = arr.tobytes()
    while len(blob) % 4: blob.append(0)
    views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(raw), **({'target': tgt} if tgt else {})})
    blob.extend(raw)
    e = {'bufferView': len(views) - 1, 'componentType': ctype, 'count': len(arr) if kind != 'SCALAR' else arr.size, 'type': kind}
    if minmax: e['min'], e['max'] = arr.min(0).tolist(), arr.max(0).tolist()
    accs.append(e); return len(accs) - 1
f32 = lambda a: np.asarray(a, '<f4')
meshes, nodes = [], []
nodes_of = {b: i for i, b in enumerate(order)}
for b in order:
    par = rig[b]['parent']
    nodes.append({'name': b.split(':')[1], 'translation': (head[b] - (head[par] if par else 0)).tolist(),
                  'children': [nodes_of[c] for c in order if rig[c]['parent'] == b]})
    if not nodes[-1]['children']: del nodes[-1]['children']
for name, m in {'body': bodymesh, 'shorts': shorts, 'teeth': teethmesh, 'lashes': lashes}.items():
    prim = {'attributes': {
        'POSITION': acc(f32(m['pos']), 'VEC3', 5126, 34962, True), 'NORMAL': acc(f32(m['nrm']), 'VEC3', 5126, 34962),
        'TEXCOORD_0': acc(f32(m['uv'] * [1, -1] + [0, 1]) if name != 'shorts' else f32(m['uv']), 'VEC2', 5126, 34962),
        'JOINTS_0': acc(np.asarray(m['joints'], '<u1'), 'VEC4', 5121, 34962), 'WEIGHTS_0': acc(f32(m['weights']), 'VEC4', 5126, 34962)},
        'indices': acc(np.asarray(m['idx'], '<u2'), 'SCALAR', 5123, 34963), 'material': len(meshes)}
    mesh = {'name': name, 'primitives': [prim]}
    if name != 'shorts':
        prim['targets'] = [{'POSITION': acc(f32(m['morph'](d) if 'morph' in m else d[m['src']]), 'VEC3', 5126, 34962, True)} for d in MORPHS.values()]
        mesh['extras'] = {'targetNames': list(MORPHS)}; mesh['weights'] = [0] * len(MORPHS)
    meshes.append(mesh)
    nodes.append({'name': name, 'mesh': len(meshes) - 1, 'skin': 0})
ibm = np.tile(np.eye(4), (len(order), 1, 1))
for i, b in enumerate(order): ibm[i, 3, :3] = -head[b]
gltf = {'asset': {'version': '2.0', 'copyright': 'CC0, based on MakeHuman (makehumancommunity.org)'}, 'scene': 0,
        'scenes': [{'nodes': [0] + list(range(len(order), len(nodes)))}], 'nodes': nodes, 'meshes': meshes,
        'materials': [{'name': n} for n in ('body', 'shorts', 'teeth', 'lashes')],
        'skins': [{'joints': list(range(len(order))), 'inverseBindMatrices': acc(f32(ibm.reshape(-1, 16)), 'MAT4', 5126), 'skeleton': 0}],
        'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': 0}]}
while len(blob) % 4: blob.append(0)
gltf['buffers'][0]['byteLength'] = len(blob)
js = json.dumps(gltf, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
with open(OUT / 'surfer.glb', 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(blob)))
    f.write(struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + bytes(blob))
r4 = lambda a: np.round(np.asarray(a), 4).tolist()
json.dump({'eyes': [r4(eye_c), r4(eye_c * [-1, 1, 1])], 'eyeRadius': round(float(eye_r), 4), 'head': r4(hc), 'top': round(float(top_y), 4),
           'tips': {b.split(':')[1]: r4(tail[b]) for b in order if not any(rig[c]['parent'] == b for c in rig)},
           'roots': r4(roots), 'rootNormals': r4(normals)}, open(OUT / 'surfer.json', 'w'), separators=(',', ':'))
print('verts', len(bodymesh['pos']), len(shorts['pos']), 'glb', len(blob) // 1024, 'KB')
