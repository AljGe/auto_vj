"""Bake the walk cycle of Quaternius' CC0 Stag (Ultimate Animated Animal Pack, Stag.glb) into the sprite sheet the stag shaders read.

Usage: uv run python bake_stag.py path/to/Stag.glb ../../apps/web/public/models/stag-walk.png

FRAMES poses of the Walk clip, seen from the stag's left side, orthographic,
facing +x, feet on the bottom row of each cell. Cells run left to right, then
bottom to top in GL texture rows (the PNG is stored flipped, as the renderer
uploads with UNPACK_FLIP_Y). Red and green are the view-space normal's x and
y (z towards the viewer is implied). Blue is EDGE + (1 - EDGE) * near inside
the stag, where near is 1 at the near side of the body and 0 at the far side,
and EDGE * (1 - d / REACH) outside it, d being the distance to the outline in
cell heights, so the outline is blue = EDGE under linear filtering.
"""

import sys

import numpy as np

from bake_rex import load, quat, write_png

FRAMES = 16
COLS = 4
CELL = (256, 192)
SS = 2
MARGIN = 0.1
EDGE = 0.3
REACH = 0.12
DEPTH = 0.6
FEET = 0.04
CLIP = 'Walk'


def sample(times, values, t, rotation):
    if t <= times[0]:
        return values[0]
    if t >= times[-1]:
        return values[-1]
    i = int(np.searchsorted(times, t)) - 1
    f = (t - times[i]) / max(times[i + 1] - times[i], 1e-9)
    a, b = values[i], values[i + 1]
    if rotation:
        if np.dot(a, b) < 0:
            b = -b
        q = a * (1 - f) + b * f
        return q / np.linalg.norm(q)
    return a * (1 - f) + b * f


def pose_matrices(j, acc, clip, t):
    trs = []
    for n in j['nodes']:
        trs.append([np.array(n.get('translation', [0, 0, 0]), float), np.array(n.get('rotation', [0, 0, 0, 1]), float), np.array(n.get('scale', [1, 1, 1]), float)])
    for ch in clip['channels']:
        s = clip['samplers'][ch['sampler']]
        path = ch['target']['path']
        k = {'translation': 0, 'rotation': 1, 'scale': 2}.get(path)
        if k is None:
            continue
        times = acc(s['input'])[:, 0]
        values = acc(s['output']).astype(float)
        trs[ch['target']['node']][k] = sample(times, values, t, k == 1)
    parent = {c: i for i, n in enumerate(j['nodes']) for c in n.get('children', [])}
    out = [None] * len(j['nodes'])

    def get(i):
        if out[i] is None:
            tr, r, s = trs[i]
            m = np.eye(4)
            m[:3, :3] = quat(r) * s
            m[:3, 3] = tr
            out[i] = (get(parent[i]) if i in parent else np.eye(4)) @ m
        return out[i]

    for i in range(len(out)):
        get(i)
    return out


def mesh_parts(j, acc):
    """Per mesh node: positions, normals, triangles, joints and weights (None for rigid meshes)."""
    parts = []
    for ni, n in enumerate(j['nodes']):
        if 'mesh' not in n:
            continue
        for prim in j['meshes'][n['mesh']]['primitives']:
            a = prim['attributes']
            part = {
                'node': ni,
                'skin': n.get('skin'),
                'pos': acc(a['POSITION']).astype(float),
                'nor': acc(a['NORMAL']).astype(float),
                'tri': acc(prim['indices']).reshape(-1, 3).astype(int),
            }
            if 'JOINTS_0' in a:
                part['jn'] = acc(a['JOINTS_0']).astype(int)
                part['wt'] = acc(a['WEIGHTS_0']).astype(float)
            parts.append(part)
    return parts


def posed(j, acc, parts, world):
    verts, nors, tris = [], [], []
    base = 0
    for part in parts:
        p = np.c_[part['pos'], np.ones(len(part['pos']))]
        if part['skin'] is not None and 'jn' in part:
            skin = j['skins'][part['skin']]
            inv = acc(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
            jm = np.stack([world[k] @ inv[i] for i, k in enumerate(skin['joints'])])
            m = np.einsum('nc,ncij->nij', part['wt'], jm[part['jn']])
        else:
            m = np.repeat(world[part['node']][None], len(p), 0)
        v = np.einsum('nij,nj->ni', m, p)[:, :3]
        nn = np.einsum('nij,nj->ni', m[:, :3, :3], part['nor'])
        verts.append(v)
        nors.append(nn / np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-9))
        tris.append(part['tri'] + base)
        base += len(p)
    return np.concatenate(verts), np.concatenate(nors), np.concatenate(tris)


def smooth_normals(v, t):
    """Area-weighted normals averaged over vertices that share a position (the model is flat shaded)."""
    key = {}
    weld = np.array([key.setdefault(tuple(np.round(p, 4)), len(key)) for p in v])
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    acc_n = np.zeros((len(key), 3))
    for c in range(3):
        np.add.at(acc_n, weld[t[:, c]], fn)
    n = acc_n[weld]
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def raster(sv, sn, t, w, h):
    """Screen-space vertices (x, y in pixels, z towards the viewer): normal (h,w,3), depth (h,w), mask (h,w)."""
    nor = np.zeros((h, w, 3))
    zb = np.full((h, w), -np.inf)
    for tri in t:
        p = sv[tri]
        x0, x1 = int(max(np.floor(p[:, 0].min()), 0)), int(min(np.ceil(p[:, 0].max()) + 1, w))
        y0, y1 = int(max(np.floor(p[:, 1].min()), 0)), int(min(np.ceil(p[:, 1].max()) + 1, h))
        if x0 >= x1 or y0 >= y1:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        (ax, ay, az), (bx, by, bz), (cx, cy, cz) = p
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-12:
            continue
        l0 = ((by - cy) * (gx - cx) + (cx - bx) * (gy - cy)) / d
        l1 = ((cy - ay) * (gx - cx) + (ax - cx) * (gy - cy)) / d
        l2 = 1 - l0 - l1
        m = (l0 >= 0) & (l1 >= 0) & (l2 >= 0)
        z = l0 * az + l1 * bz + l2 * cz
        sub = zb[y0:y1, x0:x1]
        m &= z > sub
        sub[m] = z[m]
        n = l0[..., None] * sn[tri[0]] + l1[..., None] * sn[tri[1]] + l2[..., None] * sn[tri[2]]
        nor[y0:y1, x0:x1][m] = n[m]
    mask = np.isfinite(zb)
    return nor, np.where(mask, zb, 0.0), mask


def outside_distance(mask):
    """Distance in pixels from each pixel centre to the nearest inside pixel, and that pixel's index."""
    h, w = mask.shape
    pad = np.pad(mask, 1)
    border = mask & ~(pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:])
    ey, ex = np.nonzero(border)
    oy, ox = np.nonzero(~mask)
    dist = np.zeros((h, w))
    near = np.zeros((h, w, 2), int)
    for s in range(0, len(oy), 4096):
        dy = oy[s:s + 4096, None] - ey[None]
        dx = ox[s:s + 4096, None] - ex[None]
        d2 = dy * dy + dx * dx
        k = d2.argmin(1)
        dist[oy[s:s + 4096], ox[s:s + 4096]] = np.sqrt(d2[np.arange(len(k)), k])
        near[oy[s:s + 4096], ox[s:s + 4096]] = np.c_[ey[k], ex[k]]
    return dist, near


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src, out = sys.argv[1], sys.argv[2]
    j, acc = load(src)
    clip = next(a for a in j['animations'] if a['name'] == CLIP)
    end = max(acc(clip['samplers'][c['sampler']]['input'])[:, 0].max() for c in clip['channels'])
    parts = mesh_parts(j, acc)
    poses = []
    names = [n.get('name') for n in j['nodes']]
    for f in range(FRAMES):
        world = pose_matrices(j, acc, clip, end * f / FRAMES)
        if f == 0:
            heading = world[names.index('Head')][:3, 3] - world[names.index('Tail1')][:3, 3]
        v, _, t = posed(j, acc, parts, world)
        poses.append((v, smooth_normals(v, t), t))

    # Side view: forward is the long horizontal axis of the cycle, pointing from the tail to the head.
    allv = np.concatenate([p[0] for p in poses])
    ext = allv.max(0) - allv.min(0)
    fwd = np.zeros(3)
    fwd[0 if ext[0] > ext[2] else 2] = 1.0
    if np.dot(heading, fwd) < 0:
        fwd = -fwd
    up = np.array([0.0, 1.0, 0.0])
    side = np.cross(fwd, up)
    basis = np.stack([fwd, up, side])
    lo = np.min([(p[0] @ basis.T).min(0) for p in poses], 0)
    hi = np.max([(p[0] @ basis.T).max(0) for p in poses], 0)
    W, H = CELL
    scale = min((W * (1 - 2 * MARGIN)) / (hi[0] - lo[0]), (H * (1 - 2 * MARGIN)) / (hi[1] - lo[1]))
    mid = 0.5 * (lo + hi)
    print(f'{CLIP}: {end:.2f} s, {FRAMES} frames; stag {hi - lo} model units, {scale:.1f} px a unit')

    rows = -(-FRAMES // COLS)
    atlas = np.zeros((rows * H, COLS * W, 3), np.uint8)
    for f, (v, n, t) in enumerate(poses):
        q = v @ basis.T
        sv = np.c_[(q[:, 0] - mid[0]) * scale * SS + W * SS / 2, (q[:, 1] - lo[1]) * scale * SS + FEET * H * SS, (q[:, 2] - mid[2]) * scale]
        sn = n @ basis.T
        nor, depth, mask = raster(sv, sn, t, W * SS, H * SS)
        cov = mask.reshape(H, SS, W, SS).mean((1, 3))
        nsum = (nor * mask[..., None]).reshape(H, SS, W, SS, 3).sum((1, 3))
        dsum = (depth * mask).reshape(H, SS, W, SS).sum((1, 3))
        inside = cov >= 0.5
        cnt = np.maximum(cov * SS * SS, 1)
        nn = nsum / np.maximum(np.linalg.norm(nsum, axis=2, keepdims=True), 1e-9)
        near_side = np.clip(0.5 + (dsum / cnt) / (2 * DEPTH * H), 0.0, 1.0)
        dist, nearest = outside_distance(inside)
        dil = nn[nearest[..., 0], nearest[..., 1]]
        nn = np.where(inside[..., None], nn, dil)
        blue = np.where(inside, EDGE + (1 - EDGE) * near_side, EDGE * (1 - np.clip((dist - 0.5) / (REACH * H), 0, 1)))
        cell = np.stack([nn[..., 0] * 0.5 + 0.5, nn[..., 1] * 0.5 + 0.5, blue], -1)
        r, c = divmod(f, COLS)
        atlas[r * H:(r + 1) * H, c * W:(c + 1) * W] = np.clip(np.round(cell * 255), 0, 255).astype(np.uint8)
    write_png(out, atlas[::-1].copy())
    print(f'wrote {out}: {atlas.shape[1]}x{atlas.shape[0]}, {COLS} cells a row, cell {W}x{H}')


if __name__ == '__main__':
    main()
