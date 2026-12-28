"""Builds one of the surfers in src/character/people.json into public/surfers/<number>/: surfer.glb, surfer.json,
face.webp, skin.webp and, for one in a wetsuit, suit.webp. Number 1 also makes what they share: face-relief.webp and pores.webp.

Body: MakeHuman / MPFB2 (CC0). Skin photographs: MakeHuman's, 2048 px, CC0, from the npm package ara3d-data. Skin relief:
"Infinite, 3D Head Scan" by Lee Perry-Smith (CC BY 3.0), the 4096 px maps in github.com/iryoku/separable-sss. Usage:
  python3 tools/build-surfer.py <mpfb2>/src/mpfb/data <ara3d-data>/assets/textures <separable-sss>/Demo/Media/Head <number>
Needs numpy, scipy and pillow. Output is committed, so this only runs to change a character.
"""
import gzip, json, struct, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
from scipy.interpolate import RBFInterpolator
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter, map_coordinates

DATA, SCAN, WHO = Path(sys.argv[1]), Path(sys.argv[3]), int(sys.argv[4])
ME = json.load(open(Path(__file__).parent.parent / 'src/character/people.json'))[WHO - 1]
SKIN = Path(sys.argv[2]) / f"skin_{ME['skin']}.jpg"
Image.MAX_IMAGE_PIXELS = None
SHARED = Path(__file__).parent.parent / 'public'; OUT = SHARED / 'surfers' / str(WHO); OUT.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(6 + WHO)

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
SHAPE = {}
for age, share in (('young', 1 - ME['age']), ('old', ME['age'])):
    for race, k in zip(('caucasian', 'asian', 'african'), ME['race']): SHAPE[M + f'{race}-male-{age}'] = k * share
    for build, k in zip(('minweight', 'averageweight', 'maxweight'), ME['muscle']): SHAPE[M + f'universal-male-{age}-maxmuscle-{build}'] = k * share
SHAPE |= {M + 'height/male-young-maxmuscle-averageweight-maxheight': ME['height'], M + 'proportions/male-young-maxmuscle-averageweight-idealproportions': 0.6}
for name, k in ME['face'].items():
    for side in 'lr' if '*' in name else ' ': SHAPE[name.replace('*', side)] = k
SHAPE = {n: k for n, k in SHAPE.items() if k}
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
# Muscles stand out: whatever rises above the smoothed body rises further. Hands, feet, face and joints stay as they are.
pulls = json.load(open(DATA / 'rigs/standard/weights.mixamo.json'))['weights']; still = np.zeros(len(V))
for b, ws in pulls.items():
    if any(k in b for k in ('Hand', 'Foot', 'Toe', 'Head', 'Neck')):
        for v, w in ws: still[v] += w
quads = [[c[0] for c in f] for f in faces['body']]; ring = np.array([(q[i], q[(i + 1) % len(q)]) for q in quads for i in range(len(q))]); ring = np.unique(np.sort(ring, 1), axis=0)
count = np.maximum(np.bincount(ring.reshape(-1), minlength=len(V)), 1)[:, None]; low = V.copy()
def ease(P): return np.stack([np.bincount(ring[:, 0], P[ring[:, 1], c], len(V)) + np.bincount(ring[:, 1], P[ring[:, 0], c], len(V)) for c in range(3)], 1) / count
for _ in range(9): low = low * 0.4 + 0.6 * ease(low)
lift = (V - low) * np.isin(np.arange(len(V)), ring)[:, None] * 1.7 * (1 - np.clip(still, 0, 1))[:, None]
far = np.linalg.norm(lift, axis=1, keepdims=True); lift *= np.minimum(1, 0.012 / np.maximum(far, 1e-9))
for _ in range(2): lift = lift * 0.5 + 0.5 * ease(lift)
skinned = np.unique(ring); V = V + lift[skinned[cKDTree(V[skinned]).query(V)[1]]] * ME['cut']  # clothes, teeth and all go with the skin nearest them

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

def split(P, N, tris, uvs=UV, bend=None):
    """Unique (position, uv) pairs, as glTF needs."""
    pairs, idx = np.unique(tris.reshape(-1, 2), axis=0, return_inverse=True)
    top = np.argsort(-W[pairs[:, 0]], axis=1)[:, :4]
    w = np.take_along_axis(W[pairs[:, 0]], top, 1)
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    return dict(src=pairs[:, 0], pos=P[pairs[:, 0]], nrm=N[pairs[:, 0]], uv=uvs[pairs[:, 1]], joints=top, weights=w, idx=idx.reshape(-1), bend=None if bend is None else bend[pairs[:, 0]])

hip_y = head['mixamorig:Hips'][1]
knee_y = head['mixamorig:LeftLeg'][1]
WAIST, HEM = hip_y + 0.095, knee_y + ME['shorts']['hem']

# ---- body ----
body = triangles(faces['body'])
bn = smooth_normals(V, body[:, :, 0])
arm_x = 0.3
# How tightly the skin curves at each point (1 / radius in metres): light shines through a nose, not through a chest.
bend = np.zeros(len(V)); cnt = np.zeros(len(V)); bt = body[:, :, 0]; edges = np.concatenate([bt[:, [0, 1]], bt[:, [1, 2]], bt[:, [2, 0]]])
ev, en = V[edges[:, 1]] - V[edges[:, 0]], bn[edges[:, 1]] - bn[edges[:, 0]]
turn = np.maximum((ev * en).sum(1), 0) / np.maximum((ev ** 2).sum(1), 1e-10)
for k in (0, 1): np.add.at(bend, edges[:, k], turn); np.add.at(cnt, edges[:, k], 1)
bend = np.minimum(bend / np.maximum(cnt, 1), 160)
for _ in range(5):
    m = np.zeros(len(V))
    for k in (0, 1): np.add.at(m, edges[:, k], bend[edges[:, 1 - k]])
    bend = bend * 0.4 + 0.6 * m / np.maximum(cnt, 1)
cy = V[body[:, :, 0], 1]
cx = np.abs(V[body[:, :, 0], 0])
hidden = ((cy < WAIST - 0.012) & (cy > max(HEM + 0.06, head['mixamorig:LeftUpLeg'][1] - 0.17)) & (cx < arm_x)).all(1)  # thighs stay whole: you can see up a trouser leg when he is thrown about
# The head has a map of its own, laid out like the scan with most of the room given to the face.
nb = {}
for f in faces['body']:
    t = [c[1] for c in f]
    for a, b in zip(t, t[1:] + t[:1]): nb.setdefault(a, set()).add(b); nb.setdefault(b, set()).add(a)
nose = min(nb, key=lambda t: np.hypot(*(UV[t] - [0.8675, 0.4833])))
island, todo = {nose}, [nose]
while todo:
    for n in nb[todo.pop()] - island: island.add(n); todo.append(n)
island = np.array(sorted(island))
fit = json.load(open(Path(__file__).parent / 'face-fit.json'))
to_scan = RBFInterpolator(np.array(fit['uv']) * 5200, np.array(fit['scan']), kernel='thin_plate_spline', smoothing=np.r_[np.zeros(40), np.full(len(fit['uv']) - 40, 2e4)])
SCAN_UV = np.zeros_like(UV); SCAN_UV[island] = to_scan(UV[island] * 5200)
grid = np.arange(-300, 4400.0)
def room(mid, half):  # map position of each scan pixel, 0 to 1, roomier inside the window
    d = 0.24 + 0.76 / (1 + np.exp((np.abs(grid - mid) - half) / 60))
    return d
gx = np.cumsum(room(2048, 900) * ((grid > -60) & (grid < 4160))); gy = np.cumsum(room(1640, 820) * ((grid > -60) & (grid < 2700)))
gx /= gx[-1]; gy /= gy[-1]
HEAD_UV = np.stack([np.interp(SCAN_UV[:, 0], grid, gx), 1 - np.interp(SCAN_UV[:, 1], grid, gy)], 1)
on_head = np.isin(body[:, :, 1], island).all(1)
SUIT = bool(ME.get('suit'))
if SUIT:  # skin only where the suit ends
    inside = np.ones(len(V), bool)
    inside &= V[:, 1] < head['mixamorig:Neck'][1] - 0.01; inside &= V[:, 1] > head['mixamorig:LeftFoot'][1] + 0.10
    for k in ('LeftHand', 'RightHand'): inside &= np.linalg.norm(V - head['mixamorig:' + k], axis=1) > 0.085
    inside &= np.abs(V[:, 0]) < np.abs(head['mixamorig:LeftHand'][0]) + 0.01
    hidden = inside[body[:, :, 0]].all(1)
tuck = np.clip((V[:, 1] - HEM - 0.02) / 0.06, 0, 1) * (V[:, 1] < WAIST - 0.03) * (np.abs(V[:, 0]) < arm_x) * (0 if SUIT else 0.010)  # drawn in where cloth covers it
bodymesh = split(V - bn * tuck[:, None], bn, body[~hidden & ~on_head], bend=bend)
headmesh = split(V, bn, body[on_head], HEAD_UV, bend)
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
# Shorts follow thighs and hips only.
keep = [i for i, b in enumerate(order) if b.split(':')[1] in ('Hips', 'LeftUpLeg', 'RightUpLeg', 'Spine')]
vid, ct = np.unique(tights[:, :, 0], return_inverse=True); ct = ct.reshape(-1, 3)
cp, cw = P[vid], W[vid][:, keep]
for _ in range(2):  # finer cloth, so that it can fold
    e = np.sort(np.concatenate([ct[:, [0, 1]], ct[:, [1, 2]], ct[:, [2, 0]]]), 1); eu, ei = np.unique(e, axis=0, return_inverse=True)
    m = len(cp) + ei.reshape(3, -1).T; cp = np.concatenate([cp, cp[eu].mean(1)]); cw = np.concatenate([cw, cw[eu].mean(1)])
    ct = np.concatenate([np.stack([ct[:, 0], m[:, 0], m[:, 2]], 1), np.stack([m[:, 0], ct[:, 1], m[:, 1]], 1), np.stack([m[:, 2], m[:, 1], ct[:, 2]], 1), m])
cw /= np.maximum(cw.sum(1, keepdims=True), 1e-9)
flat = cp.copy()  # the print is laid on before it creases
e = np.unique(np.sort(np.concatenate([ct[:, [0, 1]], ct[:, [1, 2]], ct[:, [2, 0]]]), 1), axis=0)
# Pairs across each shared edge hold the cloth's stiffness.
side = {}
for t in ct:
    for i in range(3): side.setdefault(tuple(sorted((t[i], t[(i + 1) % 3]))), []).append(t[(i + 2) % 3])
fold = np.array([v for v in side.values() if len(v) == 2])
loose = lambda i: 1 + 0.085 * np.clip((WAIST - 0.03 - flat[i, 1]) / 0.12, 0, 1)  # cut wider than he is, so it has cloth to spare
def rest(p):
    d = flat[p[:, 0]] - flat[p[:, 1]]; d = d * np.stack([loose(p[:, 0]), np.full(len(p), 1.025), loose(p[:, 0])], 1); return np.linalg.norm(d, axis=1)
rl, fl = rest(e), rest(fold)
deg = np.zeros(len(cp)); np.add.at(deg, e.reshape(-1), 1); fdeg = np.zeros(len(cp)); np.add.at(fdeg, fold.reshape(-1), 1)
held = flat[:, 1] > WAIST - 0.028
under = np.unique(body[:, :, 0]); under = under[(V[under, 1] < WAIST + 0.05) & (V[under, 1] > HEM - 0.1) & (np.abs(V[under, 0]) < arm_x)]; near = cKDTree(V[under])
for _ in range(3):  # the waistband sits on him, never in him
    d, i = near.query(cp[held]); gap = 0.0055 - ((cp[held] - V[under[i]]) * bn[under[i]]).sum(1); cp[held] += bn[under[i]] * [1, 0, 1] * np.clip(gap, 0, 0.03)[:, None]
cp += rng.normal(0, 0.0012, cp.shape) * ~held[:, None]; last = cp.copy()
# No thread can hang further from the waistband than it is long.
top = np.where(held)[0]; reach, anchor = cKDTree(flat[top]).query(flat); anchor = top[anchor]; reach = reach * 1.03
def pull(pairs, length, n, k):
    d = cp[pairs[:, 0]] - cp[pairs[:, 1]]; r = np.linalg.norm(d, axis=1) + 1e-9; c = (d * ((r - length) / r * 0.5 * k)[:, None])
    m = np.stack([np.bincount(pairs[:, 0], -c[:, i], len(cp)) + np.bincount(pairs[:, 1], c[:, i], len(cp)) for i in range(3)], 1)
    cp[~held] += (m / np.maximum(n, 1)[:, None] * 1.6)[~held]
for step in range(0 if SUIT else 200):
    v = (cp - last) * 0.96; last = cp.copy(); cp[~held] += v[~held] + np.array([0, -9.8 * 0.006 ** 2, 0])
    for _ in range(12): pull(e, rl, deg, 1.0)
    pull(fold, fl, fdeg, 0.10)
    d = cp - cp[anchor]; r = np.linalg.norm(d, axis=1) + 1e-9; cp = np.where((r > reach)[:, None] & ~held[:, None], cp[anchor] + d * (reach / r)[:, None], cp)
    d, i = near.query(cp); out = ((cp - V[under[i]]) * bn[under[i]]).sum(1); push = np.maximum(0.006 - out, 0) * (d < 0.05); push[held] = 0
    cp += bn[under[i]] * push[:, None]
print('cloth', len(cp), 'moved', np.abs(cp - flat).max(), 'hem', cp[:, 1].min() - HEM)
cn = smooth_normals(cp, ct)
# The print goes twice round him, measured along the cloth, starting at the drawstring. It meets itself up the back.
zc, ra, rb = (flat[:, 2].max() + flat[:, 2].min()) / 2, np.abs(flat[:, 0]).max(), np.ptp(flat[:, 2]) / 2
th = np.linspace(-np.pi, np.pi, 721); arc = np.r_[0, np.cumsum(np.hypot(np.diff(ra * np.sin(th)), np.diff(rb * np.cos(th))))]
print('round the shorts', arc[-1], 'm')
across = 0.5 + 2 * (np.interp(np.arctan2(flat[:, 0] / ra, (flat[:, 2] - zc) / rb), th, arc) / arc[-1] - 0.5)
wide = np.ptp(across[ct], axis=1) > 1; low = np.unique(ct[wide][across[ct[wide]] < 0.5]); twin = np.arange(len(cp)); twin[low] = len(cp) + np.arange(len(low))
ct = ct.copy(); ct[wide] = np.where(across[ct[wide]] < 0.5, twin[ct[wide]], ct[wide]); across = np.r_[across, across[low] + 2]
cp, cn, cw, flat = np.r_[cp, cp[low]], np.r_[cn, cn[low]], np.r_[cw, cw[low]], np.r_[flat, flat[low]]
if SUIT:
    shorts = split(V + bn * 0.0028, bn, body[~on_head & (V[body[:, :, 0], 1] > head['mixamorig:LeftFoot'][1] + 0.02).all(1)], bend=bend)
else: shorts = dict(pos=cp, nrm=cn, uv=np.stack([across, (WAIST - flat[:, 1]) / (WAIST - HEM)], 1), joints=np.tile(keep, (len(cp), 1)), weights=cw, idx=ct.reshape(-1))

# ---- skin: where every texel sits on him, so features are painted in 3D ----
S = 2048
ss = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
eyeL = V[obj_groups['helper-l-eye']]; eye_c = eyeL.mean(0); eye_r = (eyeL.max(0) - eyeL.min(0)).mean() / 2
chin = head['mixamorig:Head'][1]
top_y = V[:13380, 1].max()
hc = head['mixamorig:Head']

def raster(tris, uvs, *attrs):
    """Spreads per-corner values over a map. attrs: arrays indexed by vertex, or (array, 1) indexed by uv."""
    out = [np.zeros((S, S, (a[0] if isinstance(a, tuple) else a).shape[-1])) for a in attrs]; hit = np.zeros((S, S), bool)
    for t in tris:
        q = uvs[t[:, 1]] * [S, -S] + [0, S] - 0.5
        x0, y0 = np.floor(q.min(0)).astype(int) - 1; x1, y1 = np.ceil(q.max(0)).astype(int) + 1
        X, Y = np.meshgrid(np.arange(max(x0, 0), min(x1, S - 1) + 1), np.arange(max(y0, 0), min(y1, S - 1) + 1))
        (ax, ay), (bx, by), (cx_, cy_) = q
        den = (by - cy_) * (ax - cx_) + (cx_ - bx) * (ay - cy_)
        if abs(den) < 1e-9 or not X.size: continue
        l0 = ((by - cy_) * (X - cx_) + (cx_ - bx) * (Y - cy_)) / den
        l1 = ((cy_ - ay) * (X - cx_) + (ax - cx_) * (Y - cy_)) / den
        l2 = 1 - l0 - l1
        m = (l0 > -0.02) & (l1 > -0.02) & (l2 > -0.02)
        L = np.stack([l0[m], l1[m], l2[m]], 1)
        for o, a in zip(out, attrs): o[Y[m], X[m]] = L @ (a[0][t[:, 1]] if isinstance(a, tuple) else a[t[:, 0]])
        hit[Y[m], X[m]] = True
    return out, hit

def spread(img, hit, n=24):
    """Carries colour past the edges of each piece, so nothing bleeds in when it is drawn small."""
    img, hit = img.copy(), hit.copy()
    for _ in range(n):
        w = hit.astype(float); near = sum(np.roll(w, d, (0, 1)) for d in ((0, 1), (0, -1), (1, 0), (-1, 0)))
        c = sum(np.roll(img * w[..., None], d, (0, 1)) for d in ((0, 1), (0, -1), (1, 0), (-1, 0)))
        new = ~hit & (near > 0); img[new] = c[new] / near[new][:, None]; hit |= new
    return np.where(hit[..., None], img, img[hit].mean(0))

def noise(cell):
    n = rng.random((S // cell[0] + 2, S // cell[1] + 2))
    return np.asarray(Image.fromarray((n * 255).astype('uint8')).resize((S, S), Image.BICUBIC)) / 255.0

def dots(count, where, size):
    """Soft round spots, scattered where the weight map allows."""
    m = np.zeros((S, S)); p = where.reshape(-1) / where.sum()
    for i in rng.choice(S * S, count, p=p): m[i // S, i % S] += 1
    m = gaussian_filter(m, size); return np.clip(m * 2 * np.pi * size ** 2, 0, 1)

TONE = np.array(ME['tone']) / 255
old = np.asarray(Image.open(SKIN).convert('RGB').resize((S, S), Image.BICUBIC)) / 255.0
old_mean = old[300:700, 500:1000].mean((0, 1))

def body_tone(pos, nrm, box, base):
    """The broad colour of his skin at any place on him, without fine detail."""
    X, Y, Z = pos[..., 0], pos[..., 1], pos[..., 2]
    t = TONE * (base / old_mean)
    # The sun has reached the shoulders, the tops of the arms and the back most.
    sun = ss(0.0, 0.9, nrm[..., 1]) * ss(hip_y + 0.1, hip_y + 0.45, Y)
    t = t * (1 - sun[..., None] * np.array([0.07, 0.13, 0.15]))
    pale = ss(0.1, -0.7, nrm[..., 1]) * 0.6
    t = t * (1 + pale[..., None] * np.array([0.04, 0.07, 0.08]))
    # Blood shows at knees, elbows, knuckles and feet.
    for j, r in (('LeftLeg', 0.075), ('RightLeg', 0.075), ('LeftForeArm', 0.05), ('RightForeArm', 0.05), ('LeftHandMiddle1', 0.05), ('RightHandMiddle1', 0.05), ('LeftToeBase', 0.07), ('RightToeBase', 0.07)):
        d = np.linalg.norm(pos - head['mixamorig:' + j], axis=-1); k = np.exp(-(d / r) ** 2)
        t = t * (1 - k[..., None] * np.array([0.03, 0.11, 0.10]))
    return t * (1 - ss(0.2, 1.0, box)[..., :1] * np.array([0.30, 0.42, 0.46])) if box.ndim == 3 else t

# --- the scan ---
scan = np.asarray(Image.open(SCAN / 'DiffuseMap.dds').convert('RGB')).astype('float32') / 255
bump = np.asarray(Image.open(SCAN / 'NormalMap.dds').convert('RGB')).astype('float32')[..., :2] / 127.5 - 1
bump -= bump.mean((0, 1))
shine = np.asarray(Image.open(SCAN / 'SpecularAOMap.dds').convert('RGB').resize((4096, 4096), Image.BICUBIC)).astype('float32')[..., 0] / 100
fx = (np.fft.rfftfreq(4096) * 2j * np.pi)[None].astype('complex64'); fy = (np.fft.fftfreq(4096) * 2j * np.pi)[:, None].astype('complex64')
relief = np.fft.irfft2((np.conj(fx) * np.fft.rfft2(-bump[..., 0]) + np.conj(fy) * np.fft.rfft2(-bump[..., 1])) / (abs(fx) ** 2 + abs(fy) ** 2 + 2e-3), s=(4096, 4096)).astype('float32')
relief -= gaussian_filter(relief, 6); relief /= relief.std()  # pores and lines are below zero

# --- face ---

(pos, nrm, box, uvm, at), hit = raster(body[on_head], HEAD_UV, V, bn, boxed[:, None], (UV, 1), (SCAN_UV, 1))
take = lambda a, k=1: np.stack([map_coordinates(a[..., c], [at[..., 1], at[..., 0]], order=k, mode='nearest') for c in range(a.shape[-1])], -1)
soft = np.stack([gaussian_filter(scan[..., c], 1.0) for c in range(3)], -1)  # what a texel here can hold
real = take(soft)
X, Y, Z = pos[..., 0], pos[..., 1], pos[..., 2]
base = np.stack([map_coordinates(old[..., c], [(1 - uvm[..., 1]) * S - 0.5, uvm[..., 0] * S - 0.5], order=1, mode='nearest') for c in range(3)], -1)
plain = body_tone(pos, nrm, box, base)
# The scan's own light and dark, moved to his tan.
front = np.array([0.733, 0.560, 0.473])
real = np.clip(real, 0.02, 1); tanned = TONE * (real / front) ** np.array([0.98, 1.0, 1.02])
broad = 0.35 * np.stack([gaussian_filter(tanned[..., c] * hit, 40) for c in range(3)], -1) / np.maximum(gaussian_filter(hit.astype(float), 40), 1e-3)[..., None] + 0.65 * plain
w = ss(chin - 0.055, chin - 0.005, Y) * ss(hc[2] - 0.045, hc[2] + 0.02, Z)  # his face and jaw; fades into the neck and behind the ears
face = np.where(w[..., None] > 0, plain * (1 - w[..., None]) + broad * w[..., None], plain) * np.clip(tanned / np.maximum(broad, 0.05), 0, 2.2) ** (0.25 + 0.75 * w)[..., None]
# The scan's stubble, more or less of it; and where a beard grows.
upper, lower = (np.abs(target(f'mouth/mouth-{lip}lip-volume-incr')).sum(1) for lip in ('upper', 'lower'))
mouth = np.array([0, (upper @ V[:, 1] / upper.sum() + lower @ V[:, 1] / lower.sum()) / 2, 0]); print('mouth', mouth[1] - eye_c[1]); mouth[2] = V[np.unique(body[on_head][:, :, 0])][:, 2].max()
ear_front = 0.052
def whiskers(p, cheeks=0.0, only=None):
    x, y, z = np.abs(p[..., 0]), p[..., 1], p[..., 2]
    phi = np.degrees(np.arctan2(x, z - 0.045))
    edge = np.interp(phi, [0, 14, 24, 38, 52, 64, 74, 84], np.array([0.024, 0.021, 0.013, 0.004, 0.010, 0.026, 0.050, 0.056])) + cheeks * ss(14, 30, phi)
    m = ss(0.004, -0.004, y - mouth[1] - edge) * ss(-0.078, -0.060, y - mouth[1] + 0.030 * ss(30, 80, phi) * -1) * ss(88, 78, phi)
    lips = (x / 0.0275) ** 2 + ((y - mouth[1]) / np.where(y > mouth[1], 0.0080, 0.0105)) ** 2
    m = m * ss(0.85, 1.25, lips)
    tash = ss(0.0, 0.004, y - mouth[1] + 0.002) * ss(0.036, 0.030, x)
    return m * tash if only == 'moustache' else m
grows = whiskers(pos) * hit
dull = (1 - np.clip(ME['stubble'], 0, 1)) * gaussian_filter(grows, 6)
detail = np.clip(tanned / np.maximum(np.stack([gaussian_filter(tanned[..., c] * hit, 9) for c in range(3)], -1) / np.maximum(gaussian_filter(hit.astype(float), 9), 1e-3)[..., None], 0.05), 0.8, 1.2)
face = face * (1 - dull[..., None]) + plain * (0.65 + 0.35 * detail) * dull[..., None]
# The scan's brows come off, for his own: many fine strokes, fanning up at the nose and lying flat at the ends.
ax = np.abs(X)
browy = np.exp(-(((Y - eye_c[1] - 0.021) / 0.0165) ** 6)) * ss(0.073, 0.064, ax) * (Z > eye_c[2] - 0.06)
face = face * (1 - browy[..., None]) + plain * (0.97 + 0.06 * noise((3, 3)))[..., None] * browy[..., None]
t = (ax - (eye_c[0] - 0.0165)) / 0.047
mid = eye_c[1] + 0.0195 + 0.005 * np.sin(np.clip(t, 0, 1) * 2.1) - 0.005 * np.clip(t, 0, 1) ** 3
half = 0.0052 * ME['brow']['weight'] ** 0.6 * (1 - 0.62 * np.clip(t, 0, 1))
inside = ss(-0.04, 0.12, t) * (1 - ss(0.84, 1.03, t)) * (1 - ss(0.45, 1.3, np.abs(Y - mid) / half)) * (Z > eye_c[2] - 0.06)
gyx, gxx = np.gradient(ax); gyy, gxy = np.gradient(Y); brow = np.zeros((S, S)); ys, xs = np.where((inside > 0.03) & hit)
for i in rng.choice(len(ys), 3600, p=inside[ys, xs] / inside[ys, xs].sum()):
    y, x = float(ys[i]), float(xs[i]); tt = float(np.clip(t[ys[i], xs[i]], 0, 1)); k = 0.25 + 0.42 * rng.random(); n = int(15 + 13 * rng.random())
    want = np.array([0.35 + 0.9 * tt, 0.95 - 1.25 * tt + (mid[ys[i], xs[i]] - Y[ys[i], xs[i]]) * 90]) + rng.normal(0, 0.16, 2)
    J = np.array([[gxx[ys[i], xs[i]], gyx[ys[i], xs[i]]], [gxy[ys[i], xs[i]], gyy[ys[i], xs[i]]]])
    if abs(np.linalg.det(J)) < 1e-12: continue
    d = np.linalg.solve(J, want); d /= np.hypot(*d) + 1e-9
    for j in range(n):
        yi, xi = int(y), int(x); u_, v_ = x - xi, y - yi; q = k * (1 - 0.8 * j / n)
        for dy, dx, ww in ((0, 0, (1 - u_) * (1 - v_)), (0, 1, u_ * (1 - v_)), (1, 0, (1 - u_) * v_), (1, 1, u_ * v_)): brow[yi + dy, xi + dx] = max(brow[yi + dy, xi + dx], q * ww)
        x += d[0]; y += d[1]
brow = np.clip((brow + inside * 0.12) * ME['brow']['weight'], 0, 0.88)
face = face * (1 - brow[..., None]) + np.array(ME['brow']['colour']) * brow[..., None]
# The scan's eyes were shut and touched up in red: his lids take the colour round them.
lid = np.exp(-(((ax - eye_c[0]) / 0.021) ** 4) - ((Y - eye_c[1]) / 0.0125) ** 4) * (Z > eye_c[2] - 0.05)
face = face * (1 - 0.8 * lid[..., None]) + plain * np.array([0.93, 0.87, 0.86]) * 0.8 * lid[..., None]
nose_c = np.exp(-(((X / 0.018) ** 2) + ((Y - eye_c[1] + 0.035) / 0.02) ** 2)) * (Z > eye_c[2])
cheek = np.exp(-(((np.abs(X) - 0.042) / 0.024) ** 2) - ((Y - eye_c[1] + 0.03) / 0.02) ** 2) * (Z > eye_c[2] - 0.05)
burn = np.clip(nose_c * 0.45 + cheek * 0.25, 0, 1)
face *= 1 - burn[..., None] * np.array([0.03, 0.12, 0.12])
fre = dots(int(2600 * max(1, ME['freckles'])), (burn + 0.02) * hit, 0.9) * 0.8
face *= 1 - (fre * np.clip((burn * 1.3 + 0.15) * ME['freckles'], 0, 1))[..., None] * np.array([0.13, 0.22, 0.26])
face *= 1 - (ss(0.55, 1.0, box[..., 0]) * 0.35)[..., None] * np.array([0.6, 0.85, 0.9])  # nostrils, ears, corners of the eyes

ear_v = V[np.unique(body[on_head][:, :, 0])]; ear_v = ear_v[np.abs(ear_v[:, 0]) > np.abs(ear_v[:, 0]).max() - 0.012]
ear_x, EARS = np.abs(ear_v[:, 0]).max(), 0.0185  # how far the ears stand off his head
print('ear x', ear_x)
ear_top, ear_z = ear_v[:, 1].max(), (ear_v[:, 2].min() + ear_v[:, 2].max()) / 2
def hairline(p):
    """Height of the edge of his hair: round the forehead, down a short sideburn, over the ear and down to the nape."""
    phi = np.degrees(np.arctan2(np.abs(p[:, 0]), p[:, 2] - ear_z))  # 0 = face, 90 = ear, 180 = back
    ear = ear_top - eye_c[1]; off, back = ME['hairline']
    y = np.interp(phi, [0, 28, 46, 56, 64, 70, 78, 90, 104, 118, 140, 180], [0.072 + off, 0.070 + off + back * 0.020, 0.055 + back * 0.016, 0.040, 0.012, -0.012, -0.010, ear + 0.004, ear - 0.004, -0.032, -0.052, -0.056])
    return eye_c[1] + y + 0.003 * np.sin(p[:, 0] * 420 + 1) + 0.002 * np.sin(p[:, 0] * 1130 + p[:, 2] * 700)
print('ear top above the eye', ear_top - eye_c[1], 'ear z', ear_z, 'neck joint z', hc[2])
above = (Y.reshape(-1) - hairline(pos.reshape(-1, 3))).reshape(S, S)
scalp = np.where(hit & (Y > chin), ss(-0.004, 0.009, above) * ss(ear_x - EARS + 0.0015, ear_x - EARS - 0.0015, np.abs(X)), 0)
HAIR = np.array(ME['hair']['root']) ** (1 / 2.2)
CLOSE = 0.95 if ME['hair']['top'] < 0.03 else 0.45
# Shaved-close roots: many short dark strokes, thinning out over the hairline.
strokes = np.clip(gaussian_filter((rng.random((S, S)) < 0.16 * scalp ** 1.5).astype(float), (1.3, 0.55)) * 3.2, 0, 1)
face = face * (1 - (scalp * ME['scalp'])[..., None]) + (HAIR * CLOSE + (1 - CLOSE) * TONE * 0.6) * (scalp * ME['scalp'])[..., None]
face = face * (1 - (strokes * 0.85)[..., None]) + HAIR * 0.8 * (strokes * 0.85)[..., None]

if ME['beard']:
    b = ME['beard']; under = whiskers(pos, b['cheeks'], b.get('only')) * hit * b['density']; ink = np.array(b['colour']) ** (1 / 2.2)
    spots = np.clip(gaussian_filter((rng.random((S, S)) < 0.20 * under).astype(float), (0.7, 0.7)) * 2.6, 0, 1)
    k = under * (0.30 + 0.35 * min(1, b['length'] / 0.012)); face = face * (1 - k[..., None]) + (0.5 * face + 0.5 * ink) * k[..., None]
    face = face * (1 - spots[..., None] * 0.8) + ink * spots[..., None] * 0.8
def even(img):
    """Skin differs far more in lightness than in redness; the photographs were lit warmer in places."""
    lum = img @ [0.3, 0.59, 0.11]; tint = TONE / (TONE @ [0.3, 0.59, 0.11]); c = img / np.maximum(lum, 0.02)[..., None]
    skinlike = ss(0.35, 0.7, lum / (TONE @ [0.3, 0.59, 0.11]))[..., None]; return lum[..., None] * (c * (1 - 0.45 * skinlike) + tint * 0.45 * skinlike)
nx = take(bump); cav = np.clip(1 + take(relief[..., None])[..., 0] * 0.22, 0.25, 1.25); sh = take(shine[..., None])[..., 0]
keep = ((0.35 + 0.65 * w) * (1 - 0.85 * browy))[..., None]
rel = np.dstack([nx * keep * 0.5 + 0.5, np.clip(cav * sh * 0.62, 0, 1)])
webp = lambda a, name, q, to=OUT: Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype('uint8')).save(to / name, quality=q, method=6)
webp(spread(even(face), hit), 'face.webp', 88)
if WHO == 1: webp(spread(rel, hit), 'face-relief.webp', 86, SHARED)

# --- pores for the rest of him: a patch of the scan's clear skin, grown into a seamless tile ---
def quilt(src, N=1024, B=112, O=44):
    out = np.zeros((N, N, src[0].shape[-1]), 'float32'); step = B - O; n = N // step
    step = N / n
    ramp = np.clip((np.arange(B) + 0.5) / O, 0, 1); ramp = np.minimum(ramp, ramp[::-1]); ramp = np.sin(ramp * np.pi / 2)
    win = np.outer(ramp, ramp)[..., None]; tot = np.zeros((N, N, 1), 'float32')
    for j in range(n):
        for i in range(n):
            yy = (int(j * step) + np.arange(B)) % N; xx = (int(i * step) + np.arange(B)) % N; sel = np.ix_(yy, xx)
            best = None
            for _ in range(60):
                p = src[rng.integers(len(src))]; a, b = rng.integers(0, p.shape[0] - B), rng.integers(0, p.shape[1] - B); c = p[a:a + B, b:b + B]
                e = ((c - out[sel] / np.sqrt(np.maximum(tot[sel], 1e-6))) ** 2 * (tot[sel] > 0)).sum()
                if best is None or e < best[0]: best = (e, c)
            out[sel] += best[1] * win; tot[sel] += win ** 2
    return out / np.sqrt(np.maximum(tot, 1e-6))
def clear_skin(y0, y1, x0, x1):  # a cheek, turned every way round so that no direction shows
    lum = scan[y0:y1, x0:x1].mean(-1); lum = lum - gaussian_filter(lum, 7)
    q = np.dstack([bump[y0:y1, x0:x1], relief[y0:y1, x0:x1], lum / lum.std()]); q[..., :2] -= np.dstack([gaussian_filter(q[..., c], 10) for c in (0, 1)])
    for k in range(4):
        yield q; yield q[:, ::-1] * [-1, 1, 1, 1]
        q = np.rot90(q)[..., [1, 0, 2, 3]] * [1, -1, 1, 1]
if WHO == 1:
    patch = [p.astype('float32') for r in ((1470, 1700, 1610, 1840), (1400, 1630, 2250, 2480)) for p in clear_skin(*r)]
    tile = quilt(patch)
    webp(np.dstack([tile[..., :2] * 0.5 * 1.6 + 0.5, np.clip(0.62 + tile[..., 2] * 0.13 + tile[..., 3] * 0.03, 0, 1)]), 'pores.webp', 86, SHARED)

# --- body ---
(pos, nrm, box), hit = raster(body[~on_head], UV, V, bn, boxed[:, None])
X, Y, Z = pos[..., 0], pos[..., 1], pos[..., 2]
skin = body_tone(pos, nrm, box, old)
mott = noise((90, 90)) * 0.4 + noise((34, 34)) * 0.35 + noise((12, 12)) * 0.25 - 0.5  # uneven blood under the skin
mott *= ss(chin - 0.02, chin - 0.10, Y)  # none where the face map takes over
skin *= 1 + mott[..., None] * np.array([0.07, 0.17, 0.16])
fine = noise((4, 4)) - 0.5; skin *= 1 + fine[..., None] * np.array([0.05, 0.07, 0.07])
upper = hit & (Y > hip_y + 0.1)
fre = dots(5200, upper * (0.08 + ss(0.1, 0.8, nrm[..., 1])), 0.8) * 0.7
skin *= 1 - fre[..., None] * np.array([0.13, 0.22, 0.26]) * min(1.6, ME['freckles'])
mole = np.clip(dots(26, upper * 1.0, 1.1) * 1.1 + dots(4, upper * 1.0, 1.8), 0, 1)
skin = skin * (1 - mole[..., None] * 0.62) + np.array([0.22, 0.12, 0.08]) * mole[..., None] * 0.62

# Fine dark hairs on forearms and shins, each drawn along the limb.
def limb_hair(img, a, b, count, length, dark):
    count = int(count * max(0.05, ME['fuzz'])); dark *= min(1.5, 0.5 + 0.5 * ME['fuzz'])
    A, B_ = head[a], head[b]; ax_ = (B_ - A) / np.linalg.norm(B_ - A); L_ = np.linalg.norm(B_ - A)
    d = pos - A; t = d @ ax_; r = np.linalg.norm(d - t[..., None] * ax_, axis=-1)
    m = hit & (t > L_ * 0.02) & (t < L_ * 0.99) & (r < 0.09)
    thick = np.where(m, ss(0.02, 0.45, t / L_) * (0.35 + 0.65 * ss(0.99, 0.85, t / L_)), 0) ** 1.3
    ys, xs = np.where(m); gy_, gx_ = np.gradient(t); lay = np.zeros((S, S))
    for i in rng.choice(len(ys), count, p=thick[ys, xs] / thick[ys, xs].sum()):
        y, x = float(ys[i]), float(xs[i]); lean = rng.normal(0, 0.45); n = int(length * (0.5 + rng.random())); k = 0.5 + 0.5 * rng.random()
        for j in range(n):
            yi, xi = int(y), int(x)
            if not (1 < yi < S - 2 and 1 < xi < S - 2 and m[yi, xi]): break
            g = np.array([gx_[yi, xi], gy_[yi, xi]]); g = g / (np.hypot(*g) + 1e-9)
            u_, v_ = x - xi, y - yi; q = k * (1 - 0.7 * j / n)
            for dy, dx, ww in ((0, 0, (1 - u_) * (1 - v_)), (0, 1, u_ * (1 - v_)), (1, 0, (1 - u_) * v_), (1, 1, u_ * v_)): lay[yi + dy, xi + dx] = max(lay[yi + dy, xi + dx], q * ww)
            c, s_ = np.cos(lean + j * 0.03), np.sin(lean + j * 0.03); x += g[0] * c - g[1] * s_; y += g[0] * s_ + g[1] * c
    return img * (1 - lay[..., None] * dark) + np.array([0.13, 0.08, 0.05]) * lay[..., None] * dark
for side in ('Left', 'Right'):
    skin = limb_hair(skin, f'mixamorig:{side}ForeArm', f'mixamorig:{side}Hand', 560, 11, 0.26)
    skin = limb_hair(skin, f'mixamorig:{side}Leg', f'mixamorig:{side}Foot', 800, 12, 0.26)
if ME['fuzz'] >= 1 and not ME.get('suit'):  # chest and belly
    chest = hit * ss(0.25, 0.7, nrm[..., 2]) * (np.exp(-(X / 0.075) ** 2 - ((Y - head['mixamorig:Spine2'][1] - 0.03) / 0.075) ** 2) + 0.8 * np.exp(-(X / 0.014) ** 2) * ss(head['mixamorig:Spine2'][1], hip_y + 0.1, Y) * (Y > hip_y))
    gy_, gx_ = np.gradient(-Y - 0.7 * np.abs(X)); lay = np.zeros((S, S)); ys, xs = np.where(chest > 0.03); p = chest[ys, xs]
    for i in rng.choice(len(ys), int(1500 * (ME['fuzz'] - 0.6)), p=p / p.sum()):
        y, x = float(ys[i]), float(xs[i]); lean = rng.normal(0, 0.6); bendy = rng.normal(0, 0.07); n = int(9 + 9 * rng.random()); k = 0.35 + 0.5 * rng.random()
        for j in range(n):
            yi, xi = int(y), int(x)
            if not (1 < yi < S - 2 and 1 < xi < S - 2): break
            g = np.array([gx_[yi, xi], gy_[yi, xi]]); g = g / (np.hypot(*g) + 1e-9); u_, v_ = x - xi, y - yi; q = k * (1 - 0.7 * j / n)
            for dy, dx, ww in ((0, 0, (1 - u_) * (1 - v_)), (0, 1, u_ * (1 - v_)), (1, 0, (1 - u_) * v_), (1, 1, u_ * v_)): lay[yi + dy, xi + dx] = max(lay[yi + dy, xi + dx], q * ww)
            c, s_ = np.cos(lean + j * bendy), np.sin(lean + j * bendy); x += g[0] * c - g[1] * s_; y += g[0] * s_ + g[1] * c
    skin = skin * (1 - lay[..., None] * 0.5) + np.array([0.13, 0.08, 0.05]) * lay[..., None] * 0.5
webp(spread(skin, hit), 'skin.webp', 88)
if ME.get('suit'):
    # Neoprene: black, with panels at the knees, sides and shoulders, joined by flat seams. Cut off at neck, wrists and ankles.
    sc = [np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)]) / 255 for c in ME['suit']['colours']]; suit = np.broadcast_to(sc[0], (S, S, 3)).copy()
    J = lambda b: head['mixamorig:' + b]
    knee = np.minimum(*[np.hypot((X - J(k)[0]) / 0.062, (Y - J(k)[1] - 0.01) / 0.105) for k in ('LeftLeg', 'RightLeg')]) - 1 + 4 * (nrm[..., 2] < 0.0)
    flank = np.where((np.abs(X) < J('LeftArm')[0] + 0.03) & (Y > hip_y - 0.35), np.abs(Z - J('Spine1')[2] - 0.01) - 0.034 - 0.14 * np.clip(Y - hip_y, 0, 1) ** 2 + 0.8 * (np.abs(nrm[..., 0]) < 0.25), 1) * 8
    yoke = (J('Spine2')[1] + 0.115 - Y - 0.10 * np.abs(X)) * 12
    for f in (knee, flank, yoke): suit = np.where((f < 0)[..., None], sc[1], suit)
    for f in (knee, flank, yoke):
        g = np.hypot(*np.gradient(f)) + 1e-6; d = np.abs(f) / g * (np.abs(f) < 0.5); seam = np.where(np.abs(f) < 0.5, np.exp(-(d / 1.6) ** 2), 0) * (g < 0.2)
        suit = suit * (1 - 0.55 * seam[..., None]) + sc[2] * 0.55 * seam[..., None]
    suit *= (0.92 + 0.16 * noise((60, 60)) * noise((9, 9)))[..., None]
    cut = np.minimum.reduce([(J('Neck')[1] + 0.052 - 0.35 * (Z - J('Neck')[2]) - Y) * 30] + [(np.linalg.norm(pos - J(k), axis=-1) - 0.03) * 30 + 9 * (((pos - J(k)) * (J(k) - J(u))).sum(-1) < -0.0) for k, u in (('LeftHand', 'LeftForeArm'), ('RightHand', 'RightForeArm'))] + [(Y - J('LeftFoot')[1] - 0.045) * 30])
    beyond = np.zeros((S, S), bool)
    for k, u in (('LeftHand', 'LeftForeArm'), ('RightHand', 'RightForeArm')): beyond |= (((pos - J(k)) * (J(k) - J(u))).sum(-1) > -0.03 * np.linalg.norm(J(k) - J(u))) & (np.linalg.norm(pos - J(k), axis=-1) < 0.25)
    alpha = np.where(hit & ~beyond, np.clip(cut + 0.5, 0, 1), 0); hem = np.exp(-((cut - 0.3) / 0.12) ** 2); suit = suit * (1 - 0.5 * hem[..., None])
    webp(np.dstack([spread(suit, hit), np.maximum(gaussian_filter(alpha, 0.8), 0.004)]), 'suit.webp', 88)
t = body[~on_head]; ea = np.linalg.norm(UV[t[:, 0, 1]] - UV[t[:, 1, 1]], axis=1); eb = np.linalg.norm(V[t[:, 0, 0]] - V[t[:, 1, 0]], axis=1)
print('metres across the body map', np.median(eb / ea))

# ---- hair roots ----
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
hairs = []  # (vertex ids, weights, offsets from that skin point, widths, colour)
def ribbon(ids, w, path, width, colour=(0.023, 0.010, 0.005)):
    hairs.append((np.asarray(ids), np.asarray(w, float), np.asarray(path), width, colour))
for s in 'lr':
    for which, n, length in ((2, 90, 0.0060), (1, 26, 0.0026)):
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
            ribbon([rootv[i], rootv[i + 1]], [1 - fr, fr], [d * L_ * q + curl * L_ * 0.35 * q * q for q in (0, 0.35, 0.7, 1)], 0.00019)
face_t = np.where((np.abs(cen[:, 1] - eye_c[1] - 0.022) < 0.02) & (cen[:, 2] > eye_c[2] - 0.05))[0]
for i in rng.choice(face_t, 2200, p=area_all[face_t] / area_all[face_t].sum()):
    q = np.sort(rng.random(2)); w = np.array([q[0], q[1] - q[0], 1 - q[1]]); p = w @ V[bt[i]]
    t = (abs(p[0]) - (eye_c[0] - 0.0165)) / 0.047
    if not 0 < t < 1: continue
    mid = eye_c[1] + 0.019 + 0.005 * np.sin(t * 2.1) - 0.005 * t ** 3
    if rng.random() > (1 - abs(p[1] - mid) / (0.0044 * (1 - 0.6 * t))) * 1.3 * min(1, t * 6 + 0.3): continue
    n = w @ bn[bt[i]]; sx = np.sign(p[0])
    d = np.array([sx * (0.35 + 0.9 * t), 0.95 - 1.25 * t + (mid - p[1]) * 90, 0]) + rng.normal(0, 0.15, 3)
    d -= n * (d @ n); d /= np.linalg.norm(d); L_ = 0.0058 * (0.7 + 0.5 * rng.random())
    ribbon(bt[i], w, [n * 0.0002 + d * L_ * q + n * L_ * 0.55 * q * (1 - q * 0.8) for q in (0, 0.5, 1)], 0.0002, tuple(np.array(ME['brow']['colour']) ** 2.2))
if ME['beard']:
    b = ME['beard']; jaw = np.where((cen[:, 1] < eye_c[1]) & (cen[:, 1] > mouth[1] - 0.09) & (np.abs(cen[:, 0]) < ear_x - EARS + 0.004) & on_head)[0]
    for i in rng.choice(jaw, int(9000 * b['density']), p=area_all[jaw] / area_all[jaw].sum()):
        q = np.sort(rng.random(2)); w = np.array([q[0], q[1] - q[0], 1 - q[1]]); p = w @ V[bt[i]]; k = float(whiskers(p, b['cheeks'], b.get('only')))
        if rng.random() > k * 1.1: continue
        n = w @ bn[bt[i]]; n /= np.linalg.norm(n) + 1e-9; sx = np.sign(p[0]); upper = p[1] > mouth[1] - 0.001 and abs(p[0]) < 0.034
        d = np.array([sx * (1.1 if upper else 0.15), -1.0, 0.1]) + rng.normal(0, 0.28, 3); d -= n * (d @ n); d /= np.linalg.norm(d) + 1e-9
        L_ = b['length'] * (0.55 + 0.6 * rng.random()) * (0.5 + 0.5 * k) * (0.62 if upper and b['length'] > 0.01 else 1) * (0.55 + 0.45 * ss(0.035, -0.02, p[1] - mouth[1])); c = rng.normal(0, 0.22, 3)
        ribbon(bt[i], w, [d * L_ * q + n * L_ * (0.75 * q - 0.45 * q * q) + c * L_ * q * q for q in (0, 0.5, 1)], 0.00024 + 0.010 * b['length'], tuple(np.array(b['colour']) * (0.6 + 0.9 * rng.random())))
lp, ln, li, lsrc = [], [], [], []
for h, (ids, w, path, width, _) in enumerate(hairs):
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
              morph=lambda d: np.array([w @ d[ids] for ids, w, _, _, _ in hairs])[lsrc], colour=np.array([h[4] for h in hairs])[lsrc])

# ---- rounder outlines ----
def rounder(m, least):
    """Cuts the edges that stray more than `least` metres from the curve they stand for, and lifts the cuts onto it.
    A cut depends only on the edge's own two ends, so meshes that share an edge still meet."""
    P, N, tris = m['pos'], m['nrm'], m['idx'].reshape(-1, 3)
    e = np.sort(np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1)
    ue, back = np.unique(e, axis=0, return_inverse=True); back = back.reshape(3, -1).T
    a, b = ue.T; mid = (P[a] + P[b]) / 2
    lift = 0.25 * (((P[a] - mid) * N[a]).sum(1)[:, None] * N[a] + ((P[b] - mid) * N[b]).sum(1)[:, None] * N[b])
    cut = np.linalg.norm(lift, axis=1) > least
    new = np.full(len(ue), -1); new[cut] = len(P) + np.arange(cut.sum()); a, b = a[cut], b[cut]
    joints, weights = [], []
    for i, j in zip(a, b):
        w = {}
        for k in (i, j):
            for q, x in zip(m['joints'][k], m['weights'][k]): w[q] = w.get(q, 0) + x / 2
        top = (sorted(w.items(), key=lambda t: -t[1]) + [(0, 0)] * 4)[:4]; total = sum(x for _, x in top)
        joints.append([q for q, _ in top]); weights.append([x / total for _, x in top])
    out = []
    for t, c in zip(tris, new[back]):
        n = (c >= 0).sum()
        if n == 0: out.append(t); continue
        if n == 3: out += [(t[0], c[0], c[2]), (c[0], t[1], c[1]), (c[2], c[1], t[2]), tuple(c)]; continue
        k = int(np.argmax(c >= 0)) if n == 1 else (int(np.argmax(c < 0)) + 1) % 3
        t, c = np.roll(t, -k), np.roll(c, -k)
        if n == 1: out += [(t[0], c[0], t[2]), (c[0], t[1], t[2])]
        else: out += [(c[0], t[1], c[1]), (t[0], c[0], c[1]), (t[0], c[1], t[2])]
    n = N[a] + N[b]; n /= np.linalg.norm(n, axis=1, keepdims=True); old = m['morph']
    return dict(pos=np.r_[P, mid[cut] + lift[cut]], nrm=np.r_[N, n], uv=np.r_[m['uv'], (m['uv'][a] + m['uv'][b]) / 2], idx=np.array(out).reshape(-1),
                joints=np.r_[m['joints'], joints], weights=np.r_[m['weights'], weights], bend=np.r_[m['bend'], (m['bend'][a] + m['bend'][b]) / 2],
                morph=lambda d: (lambda o: np.r_[o, (o[a] + o[b]) / 2])(old(d)))
def refined(m):
    m = dict(m, morph=lambda d, s=m['src']: d[s])
    # Eyelids are thin but have the eye behind them, so they do not light up like an ear.
    eye = np.exp(-(((np.abs(m['pos'][:, 0]) - eye_c[0]) / 0.024) ** 4) - ((m['pos'][:, 1] - eye_c[1]) / 0.016) ** 4) * (m['pos'][:, 2] > eye_c[2] - 0.05)
    m['bend'] = m['bend'] * (1 - 0.7 * eye)
    return rounder(rounder(m, 0.00025), 0.00025)
bodymesh, headmesh = refined(bodymesh), refined(headmesh)
if SUIT: shorts = dict(refined(shorts), bend=None)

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
def part(a, top, kind, code):  # numbers from 0 to 1 as whole numbers. Joint weights need two bytes: one shows as steps along a shoulder
    n = acc(np.asarray(np.round(np.clip(a, 0, 1) * top), kind), 'VEC4', code, 34962); accs[n]['normalized'] = True; return n
def moved(d):  # only the points that move, under a tenth of a millimetre being none
    at = np.where(np.linalg.norm(d, axis=1) > 5e-5)[0]; at = at if len(at) else np.array([0]); v = f32(d[at]); i = acc(np.asarray(at, '<u2'), 'SCALAR', 5123); j = acc(v, 'VEC3', 5126)
    where, what = accs[i]['bufferView'], accs[j]['bufferView']; del accs[-2:]
    lo, hi = (v.min(0), v.max(0)) if len(at) == len(d) else (np.minimum(v.min(0), 0), np.maximum(v.max(0), 0))
    accs.append({'componentType': 5126, 'count': len(d), 'type': 'VEC3', 'min': lo.tolist(), 'max': hi.tolist(),
                 'sparse': {'count': len(at), 'indices': {'bufferView': where, 'componentType': 5123}, 'values': {'bufferView': what}}}); return len(accs) - 1
meshes, nodes = [], []
nodes_of = {b: i for i, b in enumerate(order)}
for b in order:
    par = rig[b]['parent']
    nodes.append({'name': b.split(':')[1], 'translation': (head[b] - (head[par] if par else 0)).tolist(),
                  'children': [nodes_of[c] for c in order if rig[c]['parent'] == b]})
    if not nodes[-1]['children']: del nodes[-1]['children']
for name, m in {'body': bodymesh, 'head': headmesh, 'shorts': shorts, 'teeth': teethmesh, 'lashes': lashes}.items():
    assert len(m['pos']) < 65536, name
    prim = {'attributes': {
        'POSITION': acc(f32(m['pos']), 'VEC3', 5126, 34962, True), 'NORMAL': acc(f32(m['nrm']), 'VEC3', 5126, 34962),
        'TEXCOORD_0': acc(f32(m['uv'] * [1, -1] + [0, 1]) if name != 'shorts' or SUIT else f32(m['uv']), 'VEC2', 5126, 34962),
        'JOINTS_0': acc(np.asarray(m['joints'], '<u1'), 'VEC4', 5121, 34962), 'WEIGHTS_0': part(m['weights'] / np.maximum(m['weights'].sum(1, keepdims=True), 1e-9), 65535, '<u2', 5123)},
        'indices': acc(np.asarray(m['idx'], '<u2'), 'SCALAR', 5123, 34963), 'material': len(meshes)}
    if m.get('colour') is not None: prim['attributes']['COLOR_0'] = part(np.c_[m['colour'], np.ones(len(m['colour']))], 255, '<u1', 5121)
    if m.get('bend') is not None: prim['attributes']['_BEND'] = acc(f32(m['bend']), 'SCALAR', 5126, 34962)
    mesh = {'name': name, 'primitives': [prim]}
    if name != 'shorts':
        prim['targets'] = [{'POSITION': moved(m['morph'](d) if 'morph' in m else d[m['src']])} for d in MORPHS.values()]
        mesh['extras'] = {'targetNames': list(MORPHS)}; mesh['weights'] = [0] * len(MORPHS)
    meshes.append(mesh)
    nodes.append({'name': name, 'mesh': len(meshes) - 1, 'skin': 0})
ibm = np.tile(np.eye(4), (len(order), 1, 1))
for i, b in enumerate(order): ibm[i, 3, :3] = -head[b]
gltf = {'asset': {'version': '2.0', 'copyright': 'CC0, based on MakeHuman (makehumancommunity.org)'}, 'scene': 0,
        'scenes': [{'nodes': [0] + list(range(len(order), len(nodes)))}], 'nodes': nodes, 'meshes': meshes,
        'materials': [{'name': n} for n in ('body', 'head', 'shorts', 'teeth', 'lashes')],
        'skins': [{'joints': list(range(len(order))), 'inverseBindMatrices': acc(f32(ibm.reshape(-1, 16)), 'MAT4', 5126), 'skeleton': 0}],
        'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': 0}]}
while len(blob) % 4: blob.append(0)
gltf['buffers'][0]['byteLength'] = len(blob)
js = json.dumps(gltf, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
with open(OUT / 'surfer.glb', 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(blob)))
    f.write(struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + bytes(blob))
# The shape of his skull without ears, as distances from its middle, so that hair can lie on it.
mid_h = np.array([0, eye_c[1] + 0.028, hc[2] + 0.012]); hv = np.unique(body[on_head][:, :, 0]); hv = hv[(V[hv, 1] > chin - 0.04) & (np.abs(V[hv, 0]) < ear_x - EARS)]
dv = V[hv] - mid_h; rv = np.linalg.norm(dv, axis=1); outer = (dv * bn[hv]).sum(1) / rv > 0.35; dv, rv = dv[outer] / rv[outer, None], rv[outer]
ROWS, COLS = 25, 48
la, lo = np.meshgrid(np.linspace(0, np.pi, ROWS), np.arange(COLS) / COLS * 2 * np.pi, indexing='ij')
dirs = np.stack([np.sin(la) * np.sin(lo), np.cos(la), np.sin(la) * np.cos(lo)], -1).reshape(-1, 3)
dd, di = cKDTree(dv).query(dirs, k=8); ww = 1 / (dd + 0.02) ** 2; skull = ((rv[di] * ww).sum(1) / ww.sum(1)).reshape(ROWS, COLS)
print('skull', skull[:15].min(), skull[:15].max())
r4 = lambda a: np.round(np.asarray(a), 4).tolist()
json.dump({'eyes': [r4(eye_c), r4(eye_c * [-1, 1, 1])], 'eyeRadius': round(float(eye_r), 4), 'head': r4(hc), 'top': round(float(top_y), 4),
           'tips': {b.split(':')[1]: r4(tail[b]) for b in order if not any(rig[c]['parent'] == b for c in rig)},
           'skull': {'at': r4(mid_h), 'rows': ROWS, 'cols': COLS, 'r': r4(skull.reshape(-1))}, 'roots': r4(roots), 'rootNormals': r4(normals)}, open(OUT / 'surfer.json', 'w'), separators=(',', ':'))
print('verts', len(bodymesh['pos']), len(headmesh['pos']), len(shorts['pos']), 'glb', len(blob) // 1024, 'KB')
