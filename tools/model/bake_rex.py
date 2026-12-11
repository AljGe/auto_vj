"""Bake the T-rex head of Quaternius' CC0 Animated Dinosaur Pack (Trex.glb) into the signed distance atlas the dino shaders read.

Usage: uv run python bake_rex.py path/to/Trex.glb ../../apps/web/public/models/rex-head.png

The rest-pose mesh is moved into head space (snout tip towards -z, the mouth
corner at DN_HINGE, see packages/visuals/src/scenes/dino.ts) and sampled on a
VOXEL grid over BOX_LO..BOX_HI. Each z slice is one tile of an RGB PNG, tiles
left to right then bottom to top in GL texture rows (the PNG is stored flipped,
as the renderer uploads with UNPACK_FLIP_Y). Red is the signed distance over
+-RANGE, green marks teeth, blue the red inside of the mouth. Teeth are thin
slivers in the model (all of its cream material); they are thickened by TOOTH so the grid keeps them.
"""

import json
import struct
import sys
import zlib

import numpy as np

SCALE = 0.42
HINGE_MODEL = np.array([0.0, 12.75, 10.03])
HINGE_LOCAL = np.array([0.0, -0.1, 0.6])
BOX_LO = np.array([-0.75, -1.1, -1.35])
BOX_HI = np.array([0.75, 1.0, 1.65])
VOXEL = 0.025
RANGE = 0.12
TOOTH = 0.012
COLS = 12


def load(path):
    b = open(path, 'rb').read()
    if b[:4] != b'glTF':
        raise SystemExit('not a binary glTF')
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    off = 20 + jl
    bl = struct.unpack('<I', b[off:off + 4])[0]
    data = np.frombuffer(b[off + 8: off + 8 + bl], np.uint8)
    types = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
    comps = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

    def acc(i):
        a = j['accessors'][i]
        bv = j['bufferViews'][a['bufferView']]
        o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        dt = np.dtype(types[a['componentType']])
        n = comps[a['type']]
        es = n * dt.itemsize
        stride = bv.get('byteStride', 0) or es
        rows = np.stack([data[o + i * stride: o + i * stride + es] for i in range(a['count'])])
        out = rows.copy().view(dt).reshape(a['count'], n)
        if a.get('normalized') and dt.kind == 'u':
            out = out / float(np.iinfo(dt).max)
        return out

    return j, acc


def quat(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def world_matrices(j):
    parent = {c: i for i, n in enumerate(j['nodes']) for c in n.get('children', [])}
    out = [None] * len(j['nodes'])

    def get(i):
        if out[i] is None:
            n = j['nodes'][i]
            m = np.eye(4)
            if 'matrix' in n:
                m = np.array(n['matrix']).reshape(4, 4).T
            else:
                m[:3, :3] = quat(n.get('rotation', [0, 0, 0, 1])) * np.array(n.get('scale', [1, 1, 1]))
                m[:3, 3] = n.get('translation', [0, 0, 0])
            out[i] = (get(parent[i]) if i in parent else np.eye(4)) @ m
        return out[i]

    for i in range(len(out)):
        get(i)
    return out


def rest_mesh(path):
    """Skinned rest-pose vertices, triangles, material index and material names."""
    j, acc = load(path)
    world = world_matrices(j)
    skin = j['skins'][0]
    inv = acc(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
    joint = np.stack([world[k] @ inv[i] for i, k in enumerate(skin['joints'])])
    verts, tris, mats = [], [], []
    base = 0
    for prim in j['meshes'][0]['primitives']:
        a = prim['attributes']
        p = acc(a['POSITION']).astype(np.float64)
        jn = acc(a['JOINTS_0']).astype(int)
        wt = acc(a['WEIGHTS_0']).astype(np.float64)
        ph = np.c_[p, np.ones(len(p))]
        sk = np.zeros((len(p), 4))
        for c in range(4):
            sk += wt[:, c:c + 1] * np.einsum('nij,nj->ni', joint[jn[:, c]], ph)
        idx = acc(prim['indices']).reshape(-1, 3).astype(int)
        verts.append(sk[:, :3])
        tris.append(idx + base)
        mats += [prim.get('material', 0)] * len(idx)
        base += len(p)
    names = [m.get('name', '') for m in j['materials']]
    return np.concatenate(verts), np.concatenate(tris), np.array(mats), names


def to_local(v):
    d = v - HINGE_MODEL
    return np.c_[-d[:, 0], d[:, 1], -d[:, 2]] * SCALE + HINGE_LOCAL


def tri_distance(p, a, b, c):
    """Unsigned distance from points p (N,3) to triangles (M,3 each): (N,M)."""
    ba, cb, ac = b - a, c - b, a - c
    nor = np.cross(ba, ac)
    pa = p[:, None, :] - a[None]
    pb = p[:, None, :] - b[None]
    pc = p[:, None, :] - c[None]

    def side(e, q):
        return np.einsum('mk,nmk->nm', np.cross(e, nor), q)

    outside = (np.sign(side(ba, pa)) + np.sign(side(cb, pb)) + np.sign(side(ac, pc))) < 2.0

    def seg(e, q):
        h = np.clip(np.einsum('mk,nmk->nm', e, q) / np.maximum(np.einsum('mk,mk->m', e, e), 1e-12), 0.0, 1.0)
        r = e[None] * h[..., None] - q
        return np.einsum('nmk,nmk->nm', r, r)

    edge = np.minimum(np.minimum(seg(ba, pa), seg(cb, pb)), seg(ac, pc))
    plane = np.einsum('mk,nmk->nm', nor, pa) ** 2 / np.maximum(np.einsum('mk,mk->m', nor, nor), 1e-12)
    return np.sqrt(np.where(outside, edge, plane))


def winding(p, a, b, c):
    """Generalized winding number of points p (N,3) for the triangle soup."""
    ra, rb, rc = a[None] - p[:, None], b[None] - p[:, None], c[None] - p[:, None]
    la, lb, lc = (np.linalg.norm(r, axis=2) for r in (ra, rb, rc))
    det = np.einsum('nmk,nmk->nm', ra, np.cross(rb, rc))
    den = la * lb * lc + np.einsum('nmk,nmk->nm', ra, rb) * lc + np.einsum('nmk,nmk->nm', rb, rc) * la + np.einsum('nmk,nmk->nm', rc, ra) * lb
    return np.arctan2(det, den).sum(1) / (2.0 * np.pi)


def write_png(path, rgb):
    h, w = rgb.shape[:2]
    raw = b''.join(b'\x00' + rgb[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))

    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)))
        f.write(chunk(b'IDAT', zlib.compress(raw, 9)))
        f.write(chunk(b'IEND', b''))


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src, out = sys.argv[1], sys.argv[2]
    v, t, mat, names = rest_mesh(src)
    v = to_local(v)
    red = names.index('Red')
    cream = names.index('LightYellow')
    is_tooth = mat == cream
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    tri_lo = np.minimum(np.minimum(a, b), c)
    tri_hi = np.maximum(np.maximum(a, b), c)
    near = np.all(tri_hi > BOX_LO - 2 * RANGE, 1) & np.all(tri_lo < BOX_HI + 2 * RANGE, 1)
    na, nb, nc = a[near], b[near], c[near]
    ntooth, nred = is_tooth[near], (mat == red)[near]

    dims = np.round((BOX_HI - BOX_LO) / VOXEL).astype(int)
    gx, gy, gz = (BOX_LO[i] + (np.arange(dims[i]) + 0.5) * VOXEL for i in range(3))
    zz, yy, xx = np.meshgrid(gz, gy, gx, indexing='ij')
    pts = np.c_[xx.ravel(), yy.ravel(), zz.ravel()]
    dist = np.empty(len(pts))
    tooth = np.zeros(len(pts))
    mouth = np.zeros(len(pts))
    chunk = 512
    print(f'{len(t)} triangles, {near.sum()} near the head, {is_tooth.sum()} in teeth; grid {dims.tolist()}', flush=True)
    for s in range(0, len(pts), chunk):
        p = pts[s:s + chunk]
        ud = tri_distance(p, na, nb, nc)
        solid = np.where(ntooth[None], np.inf, ud).min(1)
        inside = winding(p, a, b, c) > 0.5
        d = np.where(inside, -solid, solid)
        dt = np.where(ntooth[None], ud, np.inf).min(1) - TOOTH
        nearest = np.where(ntooth[None], np.inf, ud).argmin(1)
        tooth[s:s + chunk] = dt < d
        mouth[s:s + chunk] = (dt >= d) & nred[nearest]
        dist[s:s + chunk] = np.minimum(d, dt)
        if (s // chunk) % 150 == 0:
            print(f'  {s / len(pts):.0%}', flush=True)

    enc = lambda x: np.clip(np.round(x * 255.0), 0, 255).astype(np.uint8)
    vol = np.stack([enc(np.clip(dist / RANGE, -1, 1) * 0.5 + 0.5), enc(tooth), enc(mouth)], -1).reshape(dims[2], dims[1], dims[0], 3)
    rows = -(-dims[2] // COLS)
    atlas = np.zeros((rows * dims[1], COLS * dims[0], 3), np.uint8)
    for k in range(dims[2]):
        r, cidx = divmod(k, COLS)
        atlas[r * dims[1]:(r + 1) * dims[1], cidx * dims[0]:(cidx + 1) * dims[0]] = vol[k]
    write_png(out, atlas[::-1].copy())
    print(f'wrote {out}: {atlas.shape[1]}x{atlas.shape[0]}, {COLS} tiles a row, tile {dims[0]}x{dims[1]}, {dims[2]} slices')


if __name__ == '__main__':
    main()
