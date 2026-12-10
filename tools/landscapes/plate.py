# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["pillow==11.3.0", "numpy==2.2.6", "scipy==1.15.3", "torch==2.5.1+cu124"]
#
# [tool.uv.sources]
# torch = { index = "pytorch-cu124" }
#
# [[tool.uv.index]]
# name = "pytorch-cu124"
# url = "https://download.pytorch.org/whl/cu124"
# explicit = true
# ///
"""Make the background plate of a prepared landscape: what lies behind its near edges.

A camera move reveals a strip behind every near edge (up to about 128 px at 1920 wide, scaled with the width)
that a single photo never saw. This finds the near side of each depth edge within that
distance (including middle-layer trees and trunks), paints the background into it with LaMa
(big-lama, Apache-2.0; the TorchScript export from the simple-lama-inpainting release, fetched
once into the torch hub cache), and writes `<id>-plate.jpg`. The plate's depth goes into the
blue channel of `<id>-depth.png` (8 bits): either aligned from a real Depth Pro 2 16-bit depth
map of the plate (`--plate-depth DEPTH16`, best for multi-layer scenes) or filled locally from
the far side of each edge in float64 without leaking sky behind land. The shader shows the
plate wherever the parallax would otherwise stretch the photo across a revealed gap. Run after
prepare.py (and beams.py, if the photo has painted beams):

    uv run tools/landscapes/plate.py ID [--mask] [--plate-depth DEPTH16] [--depth-only] [--clamp] [--lift] [--registered]

`--mask` also writes `<id>-mask.png` to the current directory for checking.
`--depth-only` keeps an existing `<id>-plate.jpg` (e.g. a Flux Fill plate) and updates only
the blue channel of `<id>-depth.png`.
`--registered` depths a plate that keeps the photo's layout (an edit.py plate): the photo's
depth wherever the plate shows the photo, the far side wherever something was removed.
`--clamp` changes nothing but the blue channel already there: it holds the plate's depth in
the hole to the far side of each edge (what `--plate-depth` now does itself).
`--lift` changes only the blue channel too: plate pixels that Depth Pro 2 called sky but that
are much darker than the photo's sky nearby (tree crowns along a treeline) get the depth of
the land around them.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[2] / "apps/web/public/landscapes"
LAMA_URL = "https://github.com/enesmsahin/simple-lama-inpainting/releases/download/v0.1.0/big-lama.pt"
REACH = 128
STEP = 0.08
FAR_SLACK = 0.02
SAME_TOL = 0.05
SAME_DEPTH = 0.03
DARK_SKY = 0.6
SKY_REACH = 48


def shifted(a: np.ndarray, dy: int, dx: int) -> np.ndarray:
    h, w = a.shape[:2]
    ys = np.clip(np.arange(h) + dy, 0, h - 1)
    xs = np.clip(np.arange(w) + dx, 0, w - 1)
    return a[ys][:, xs]


def window_min(a: np.ndarray, reach: int) -> np.ndarray:
    """Minimum over a (2*reach+1)^2 window, by doubling shifts."""
    m = a.copy()
    s = 1
    while s <= reach:
        m = np.minimum(m, np.minimum(shifted(m, 0, s), shifted(m, 0, -s)))
        m = np.minimum(m, np.minimum(shifted(m, s, 0), shifted(m, -s, 0)))
        s *= 2
    return m


def grow(mask: np.ndarray, px: int) -> np.ndarray:
    """Rounded dilation by `px` pixels using fast slice views."""
    out = mask.copy()
    for step in range(px):
        n = out.copy()
        n[:, 1:] |= out[:, :-1]
        n[:, :-1] |= out[:, 1:]
        n[1:, :] |= out[:-1, :]
        n[:-1, :] |= out[1:, :]
        if step % 2 == 1:
            n[1:, 1:] |= out[:-1, :-1]
            n[1:, :-1] |= out[:-1, 1:]
            n[:-1, 1:] |= out[1:, :-1]
            n[:-1, :-1] |= out[1:, 1:]
        out = n
    return out


def box(a: np.ndarray, r: int) -> np.ndarray:
    a64 = np.asarray(a, dtype=np.float64)
    c = np.cumsum(np.cumsum(np.pad(a64, ((r + 1, r), (r + 1, r)), mode="edge"), 0), 1)
    k = 2 * r + 1
    return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k)


def fill_far(near: np.ndarray, hole: np.ndarray) -> np.ndarray:
    """Fill the hole from its surroundings in float64, preferring the local far side without leaking sky into land."""
    near64 = near.astype(np.float64)
    out = near64.copy()
    todo = hole.copy()
    valid = (~hole).astype(np.float64)
    sky = (~hole) & (near64 < 0.01)
    land = (~hole) & ~sky
    # Prefer the local far side gently (scale 0.14 instead of 0.04) so nearby midground
    # land is never drowned out by distant sky pixels, and compute in float64 to avoid cancellation.
    land_w = np.where(land, np.exp(-near64 / 0.14), 0.0)
    sky_f = sky.astype(np.float64)
    for r in (4, 8, 16, 32, 64, 128, 256, 512):
        if not todo.any():
            break
        v_cnt = box(valid, r)
        s_cnt = box(sky_f, r)
        l_num = box(near64 * land_w, r)
        l_den = box(land_w, r)
        ok = todo & (v_cnt > 1e-7)
        # Only assign sky (0.0) where sky clearly dominates the immediate local boundary (> 65% of valid border).
        is_sky = s_cnt > 0.65 * v_cnt
        land_val = l_num / np.maximum(l_den, 1e-12)
        out[ok] = np.where(is_sky[ok] | (l_den[ok] <= 1e-12), 0.0, land_val[ok])
        todo &= ~ok
    if todo.any():
        fallback = float(np.median(near64[land])) if land.any() else 0.0
        out[todo] = fallback
    return np.minimum(out, near64).astype(np.float32)


def align_plate_depth(near: np.ndarray, hole: np.ndarray, depth16_path: Path, same: np.ndarray) -> np.ndarray:
    """Align a real Depth Pro 2 16-bit depth map of the plate onto the photo's depth scale."""
    d_img = Image.open(depth16_path)
    inv = np.asarray(d_img, dtype=np.float32)
    h, w = near.shape
    if inv.shape != (h, w):
        inv = np.asarray(Image.fromarray(inv).resize((w, h), Image.BOX), dtype=np.float32)
    p_sky = inv <= 0
    # Match the plate's inverse-depth distribution to the photo's toned `near` on non-hole land pixels.
    ref = (~hole) & (near > 0.02) & (~p_sky)
    aligned = np.zeros_like(near, dtype=np.float32)
    if ref.sum() > 256:
        qs = np.linspace(0.0, 100.0, 257)
        src_q = np.percentile(inv[ref], qs)
        dst_q = np.percentile(near[ref], qs)
        # Ensure strictly non-decreasing source knots for np.interp.
        src_q = np.maximum.accumulate(src_q)
        p_land = ~p_sky
        aligned[p_land] = np.interp(inv[p_land], src_q, dst_q).astype(np.float32)
    else:
        top = float(np.percentile(inv[~p_sky], 99.9)) if (~p_sky).any() else 1.0
        aligned[~p_sky] = np.clip(inv[~p_sky] / max(top, 1e-6), 0.0, 1.0)
    # Keep photo depth outside the hole; inside the hole, use the plate's true depth clamped behind the photo.
    return clamp_far(near, hole, np.where(hole, np.minimum(near, aligned), near), same)


def clamp_far(near: np.ndarray, hole: np.ndarray, plate_near: np.ndarray, same: np.ndarray) -> np.ndarray:
    """Hold the plate's depth in the hole to the far side of its edge.

    Depth Pro 2 reads a plate's clouds and repaint patches as land, and quantile matching
    can lift a plate's background to the depth of the object it hides: shaded by that depth,
    the strip a move uncovers comes out darker than its surroundings. Where the plate shows
    what the photo shows (`same`, e.g. a ridge kept under its own edge) and its own depth
    agrees (or calls it sky: Depth Pro 2 puts a far ridge at infinity), it is that surface
    and takes the photo's depth. Where something was removed, the plate is never nearer
    than the far side (plus FAR_SLACK), and is sky where the far side is sky.
    """
    far = fill_far(near, hole)
    held = np.minimum(plate_near, far + FAR_SLACK)
    held = np.where(far < 0.004, 0.0, held)
    agrees = (np.abs(plate_near - near) < SAME_DEPTH) | ((plate_near < 0.004) & (near > 0.004))
    held = np.where(same & agrees, near, held)
    return np.where(hole, held, plate_near).astype(np.float32)


def lift_dark_sky(near: np.ndarray, hole: np.ndarray, plate_near: np.ndarray, photo: Image.Image, plate: Image.Image) -> np.ndarray:
    """Give land depth to hole pixels the plate depth calls sky though the plate there is far
    darker than the photo's sky around it: sky paint and fog would wash a tree crown pale.
    The reference is local, so a vignetted corner of sky stays sky."""
    h, w = near.shape
    weights = np.array([0.2126, 0.7152, 0.0722], np.float32)
    luma_photo = np.asarray(photo.resize((w, h), Image.BOX), np.float32) @ weights / 255
    luma_plate = np.asarray(plate.convert("RGB").resize((w, h), Image.BOX), np.float32) @ weights / 255
    sky = (near < 0.004).astype(np.float64)
    count = box(sky, SKY_REACH)
    local = box(luma_photo * sky, SKY_REACH) / np.maximum(count, 1e-9)
    dark = hole & (plate_near < 0.004) & (near >= 0.004) & (count > 0.02) & (luma_plate < DARK_SKY * local)
    land = fill_far(near, hole | (near < 0.004))
    return np.where(dark, np.maximum(land, 0.004), plate_near).astype(np.float32)


def unchanged(photo: Image.Image, plate: Image.Image, shape: tuple[int, int]) -> np.ndarray:
    """Where the plate shows what the photo shows, at the depth map's size (a few pixels clear of any change)."""
    h, w = shape
    size = (max(1, w // 4), max(1, h // 4))
    a = np.asarray(photo.convert("RGB").resize(size, Image.BOX), dtype=np.float32) / 255
    b = np.asarray(plate.convert("RGB").resize(size, Image.BOX), dtype=np.float32) / 255
    changed = grow(np.abs(a - b).max(-1) > SAME_TOL, 2)
    full = np.asarray(Image.fromarray((changed * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR)) > 0
    return ~full


def registered_depth(near: np.ndarray, hole: np.ndarray, photo: Image.Image, plate: Image.Image) -> np.ndarray:
    """Plate depth for a plate that keeps the photo's layout (edit.py): the photo's own depth where
    the plate shows what the photo shows, the far side where something was removed.

    The hole peels the near side of every edge, a far ridge's top against the sky included, but
    an edit keeps that ridge: only what the edit changed is removed. A dark trunk foot can match
    the ridge behind it in colour, so every removed object grows over its own depth surface,
    over pixels well nearer than the land behind them (a trunk before the ridge, not the ridge
    before the sky).
    """
    removed = ~unchanged(photo, plate, near.shape)
    land = fill_far(near, hole | (near < 0.004))
    fg = hole & (near > land + 0.06)
    gone = removed | surface_of(removed & fg, fg, near)
    return row_fill(near, gone, fill_far(near, gone))


def surface_of(seed: np.ndarray, allowed: np.ndarray, near: np.ndarray) -> np.ndarray:
    """The allowed pixels joined to a seed through 4-neighbours whose depth steps stay under 0.032."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    h, w = near.shape
    index = np.arange(h * w).reshape(h, w)
    rows, cols = [], []
    for a, b, da, db in (
        (allowed[:, :-1], allowed[:, 1:], index[:, :-1], index[:, 1:]),
        (allowed[:-1], allowed[1:], index[:-1], index[1:]),
    ):
        n0 = near[: a.shape[0], : a.shape[1]]
        n1 = near[h - a.shape[0] :, w - a.shape[1] :]
        link = a & b & (np.abs(n1 - n0) < 0.032)
        rows.append(da[link])
        cols.append(db[link])
    r, c = np.concatenate(rows), np.concatenate(cols)
    graph = coo_matrix((np.ones(r.size, np.int8), (r, c)), shape=(h * w, h * w))
    _, label = connected_components(graph, directed=False)
    hit = np.zeros(label.max() + 1, bool)
    hit[label[seed.ravel()]] = True
    return (hit[label] & allowed.ravel()).reshape(h, w)


def row_fill(near: np.ndarray, gone: np.ndarray, far: np.ndarray) -> np.ndarray:
    """Refine a removed object's fill along its rows, where a landscape's horizon runs: sky where
    the kept pixels left and right are both sky (a head against the sky, though the ground below
    is nearer), else between them on land, never nearer than the far fill."""
    h, w = near.shape
    cols = np.broadcast_to(np.arange(w), (h, w))
    left = np.maximum.accumulate(np.where(gone, -1, cols), axis=1)
    right = np.minimum.accumulate(np.where(gone, w, cols)[:, ::-1], axis=1)[:, ::-1]
    rows = np.arange(h)[:, None]
    has_l, has_r = left >= 0, right < w
    d_l = near[rows, np.clip(left, 0, w - 1)]
    d_r = near[rows, np.clip(right, 0, w - 1)]
    sky = gone & np.where(has_l, d_l < 0.004, True) & np.where(has_r, d_r < 0.004, True) & (has_l | has_r)
    t = (cols - left) / np.maximum(right - left, 1)
    land = gone & has_l & has_r & (d_l >= 0.004) & (d_r >= 0.004)
    between = np.minimum(d_l + (d_r - d_l) * t, far)
    return np.where(sky, 0.0, np.where(land, between, far)).astype(np.float32)


def inpaint(rgb: np.ndarray, hole: np.ndarray) -> np.ndarray:
    import torch

    cache = Path(torch.hub.get_dir()) / "big-lama.pt"
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        torch.hub.download_url_to_file(LAMA_URL, str(cache))
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = torch.jit.load(str(cache), map_location=device).eval()
    h, w = hole.shape
    ph, pw = (-h) % 8, (-w) % 8
    img = np.pad(rgb.astype(np.float32) / 255, ((0, ph), (0, pw), (0, 0)), mode="symmetric")
    msk = np.pad(hole.astype(np.float32), ((0, ph), (0, pw)), mode="symmetric")
    with torch.inference_mode():
        out = model(torch.from_numpy(img).permute(2, 0, 1)[None].to(device), torch.from_numpy(msk)[None, None].to(device))
    out = out[0].permute(1, 2, 0).float().cpu().numpy()[:h, :w]
    print("lama on", device)
    return np.clip(out * 255, 0, 255).astype(np.uint8)


def hole_mask(near: np.ndarray) -> np.ndarray:
    """The near side of every depth edge within REACH, plus a few pixels of its halo."""
    reach = round(REACH * near.shape[1] / 1920)

    # A depth edge is a jump within 2 px (slopes are not edges). Lower threshold (0.06)
    # and slightly wider continuity (0.032) ensure middle-layer trees and trunks peel cleanly.
    lo = window_min(near, 2)
    hi = -window_min(-near, 2)
    seed = (hi - lo > 0.06) & (near > hi - 0.03)
    # A far horizon ridge meeting sky (near < 0.24, lo < 0.02) shifts only a few pixels
    # relative to the sky: cap its budget so the plate does not erase the distant ridge
    # behind nearer midground trunks.
    far_horizon = (near < 0.24) & (lo < 0.02)
    base_budget = np.minimum(1.0, (hi - lo) * 2.8) * reach
    horizon_cap = max(14.0, 14.0 * near.shape[1] / 1920)
    budget = np.where(seed, np.where(far_horizon, np.minimum(base_budget, horizon_cap), base_budget), 0.0).astype(np.float32)
    # Fast 8-neighbor Chamfer propagation using slice views (~15x faster than fancy indexing).
    for _ in range(reach):
        b = budget
        for dy, dx, cost in ((0, 1, 1.0), (0, -1, 1.0), (1, 0, 1.0), (-1, 0, 1.0), (1, 1, 1.414), (1, -1, 1.414), (-1, 1, 1.414), (-1, -1, 1.414)):
            sy_d = slice(max(0, dy), None if dy >= 0 else dy)
            sy_s = slice(max(0, -dy), None if -dy >= 0 else -dy)
            sx_d = slice(max(0, dx), None if dx >= 0 else dx)
            sx_s = slice(max(0, -dx), None if -dx >= 0 else -dx)
            ok = np.abs(near[sy_s, sx_s] - near[sy_d, sx_d]) < 0.032
            cand = np.where(ok, b[sy_s, sx_s] - cost, 0.0)
            np.maximum(b[sy_d, sx_d], cand, out=b[sy_d, sx_d])
    hole = (budget > 0) & (near > 0)
    return grow(hole, max(12, round(12 * near.shape[1] / 1920)))


def main() -> None:
    plate_depth_path: Path | None = None
    argv = list(sys.argv[1:])
    if "--plate-depth" in argv:
        i = argv.index("--plate-depth")
        plate_depth_path = Path(argv[i + 1])
        del argv[i : i + 2]
    depth_only = "--depth-only" in argv
    clamp_only = "--clamp" in argv
    registered = "--registered" in argv
    lift = "--lift" in argv
    write_mask = "--mask" in argv
    full_res = "--full-res" in argv
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 1:
        sys.exit(__doc__)
    scene_id = args[0]
    # With its beams lifted out (beams.py), the plate is painted from the clean photo.
    clean = OUT / f"{scene_id}-clean.jpg"
    photo = Image.open(clean if clean.exists() else OUT / f"{scene_id}.jpg").convert("RGB")
    depth_raw = Image.open(OUT / f"{scene_id}-depth.png")
    has_alpha = depth_raw.mode == "RGBA"
    depth_png = np.asarray(depth_raw.convert("RGBA" if has_alpha else "RGB")).copy()
    near = (depth_png[..., 0].astype(np.float32) * 256 + depth_png[..., 1]) / 65535
    hole = hole_mask(near)
    if write_mask:
        Image.fromarray((hole * 255).astype(np.uint8)).save(Path.cwd() / f"{scene_id}-mask.png")

    if registered:
        plate_near = registered_depth(near, hole, photo, Image.open(OUT / f"{scene_id}-plate.jpg"))
        depth_png[..., 2] = np.round(np.clip(plate_near, 0, 1) * 255).astype(np.uint8)
        Image.fromarray(depth_png, mode="RGBA" if has_alpha else "RGB").save(OUT / f"{scene_id}-depth.png", optimize=True)
        print(scene_id, "hole %.1f %%" % (100 * hole.mean()), "registered")
        return

    if lift:
        plate_near = depth_png[..., 2].astype(np.float32) / 255
        lifted = lift_dark_sky(near, hole, plate_near, photo, Image.open(OUT / f"{scene_id}-plate.jpg"))
        before = depth_png[..., 2].copy()
        depth_png[..., 2] = np.round(np.clip(lifted, 0, 1) * 255).astype(np.uint8)
        Image.fromarray(depth_png, mode="RGBA" if has_alpha else "RGB").save(OUT / f"{scene_id}-depth.png", optimize=True)
        print(scene_id, "lifted %.2f %% of the picture" % (100 * (before != depth_png[..., 2]).mean()))
        return

    if clamp_only:
        same = unchanged(photo, Image.open(OUT / f"{scene_id}-plate.jpg"), near.shape)
        plate_near = clamp_far(near, hole, depth_png[..., 2].astype(np.float32) / 255, same)
        before = depth_png[..., 2].copy()
        depth_png[..., 2] = np.round(np.clip(plate_near, 0, 1) * 255).astype(np.uint8)
        Image.fromarray(depth_png, mode="RGBA" if has_alpha else "RGB").save(OUT / f"{scene_id}-depth.png", optimize=True)
        print(scene_id, "hole %.1f %%" % (100 * hole.mean()), "clamped %.1f %% of it" % (100 * (before != depth_png[..., 2])[hole].mean()))
        return

    if not depth_only:
        plate = inpaint(np.asarray(photo), hole)
        # Keep the photo's own pixels outside the hole exactly; save at half-res by default to cut VRAM 4x.
        plate_img = Image.fromarray(np.where(hole[..., None], np.asarray(plate), np.asarray(photo)))
        if not full_res and plate_img.width > 1400:
            plate_img = plate_img.resize((plate_img.width // 2, plate_img.height // 2), Image.LANCZOS)
        plate_img.save(OUT / f"{scene_id}-plate.jpg", quality=88, optimize=True, progressive=True)

    if plate_depth_path is not None:
        same = unchanged(photo, Image.open(OUT / f"{scene_id}-plate.jpg"), near.shape)
        plate_near = align_plate_depth(near, hole, plate_depth_path, same)
    else:
        plate_near = fill_far(near, hole)
    depth_png[..., 2] = np.round(np.clip(plate_near, 0, 1) * 255).astype(np.uint8)
    Image.fromarray(depth_png, mode="RGBA" if has_alpha else "RGB").save(OUT / f"{scene_id}-depth.png", optimize=True)
    print(scene_id, "hole %.1f %%" % (100 * hole.mean()), "dp2-plate" if plate_depth_path else "fill-far")


if __name__ == "__main__":
    main()
