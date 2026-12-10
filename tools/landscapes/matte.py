# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow==11.3.0", "numpy==2.2.6"]
# ///
"""Make the soft sky matte of a prepared landscape: how much of each pixel is sky.

The depth map says sky or not per texel, so a scene that paints a new sky by depth cuts
the photo's soft edges into steps and breaks thin wires into dashes. Near the sky's edge
this measures instead how far a pixel's colour lies from the local sky colour, against the
strongest contrast within 3 px (the core of a wire or the body of a tree), so an edge that
is half tree keeps half of the new sky. Where the contrast is too low to tell (a dark tree
against a dark sky) it falls back to the depth edge, softened by a pixel. Writes
`<id>-matte.png` (grey, 1 = sky), and redraws the sky's edge in `<id>-depth.png` along the
matte (every pixel with some land in it takes the nearest depth within 3 texels) so mixed
edge pixels move with their edge. Run once, after prepare.py and
plate.py (run prepare.py again to start over):

    uv run tools/landscapes/matte.py ID
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[2] / "apps/web/public/landscapes"
SKY = 0.004
NOISE = 0.012
REACH = 3


def shifted(a: np.ndarray, dy: int, dx: int) -> np.ndarray:
    h, w = a.shape[:2]
    ys = np.clip(np.arange(h) + dy, 0, h - 1)
    xs = np.clip(np.arange(w) + dx, 0, w - 1)
    return a[ys][:, xs]


def box(a: np.ndarray, r: int) -> np.ndarray:
    pad = ((r + 1, r), (r + 1, r)) + ((0, 0),) * (a.ndim - 2)
    c = np.cumsum(np.cumsum(np.pad(a, pad, mode="edge"), 0), 1)
    k = 2 * r + 1
    return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k)


def erode(mask: np.ndarray, px: int) -> np.ndarray:
    out = mask.copy()
    for _ in range(px):
        out = out & shifted(out, 0, 1) & shifted(out, 0, -1) & shifted(out, 1, 0) & shifted(out, -1, 0)
    return out


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    scene_id = sys.argv[1]
    rgb = np.asarray(Image.open(OUT / f"{scene_id}.jpg").convert("RGB"), dtype=np.float32) / 255
    d = np.asarray(Image.open(OUT / f"{scene_id}-depth.png").convert("RGB"), dtype=np.float32)
    near = (d[..., 0] * 256 + d[..., 1]) / 65535
    sky = near < SKY
    sure_sky = erode(sky, 3)

    # The sky's colour everywhere: sure-sky pixels spread outwards (normalised box blur).
    sky_col = np.zeros_like(rgb)
    todo = np.ones(sky.shape, bool)
    for r in (4, 8, 16, 32, 64, 128, 256):
        num = box(rgb * sure_sky[..., None], r)
        den = box(sure_sky.astype(np.float32), r)
        ok = todo & (den > 1e-3)
        sky_col[ok] = num[ok] / den[ok][:, None]
        todo &= ~ok
        if not todo.any():
            break

    # A pixel's distance from the sky colour, above the photo's grain.
    diff = np.maximum(np.linalg.norm(rgb - sky_col, axis=-1) - NOISE, 0.0)
    # The strongest contrast among nearby non-sky texels: what a fully covered pixel looks like here.
    ground = ~sky
    peak = np.zeros_like(diff)
    for dy in range(-3, 4):
        for dx in range(-3, 4):
            peak = np.maximum(peak, np.where(shifted(ground, dy, dx), shifted(diff, dy, dx), 0.0))
    colour = 1.0 - np.clip(diff / np.maximum(peak, 1e-4), 0.0, 1.0)
    soft = box(sky.astype(np.float32), 1)
    sure = np.clip((peak - 0.03) / 0.05, 0.0, 1.0)
    matte = soft + (colour - soft) * sure
    # Only near the sky: deep in the land and deep in the sky the depth is right.
    band = box(sky.astype(np.float32), 4)
    matte = np.where((band > 0) & (band < 1), matte, sky.astype(np.float32))
    matte = np.where(sure_sky, 1.0, matte)

    # Pack the soft sky matte into the alpha channel of <id>-depth.png (RGBA) so
    # the shader reads depth + plate depth + matte from one texture without an extra
    # 16 MB texture bind, and still save <id>-matte.png for inspection.
    Image.fromarray(np.round(matte * 255).astype(np.uint8)).save(OUT / f"{scene_id}-matte.png", optimize=True)

    # The land ends where the matte says (a pixel with any land in it is land), and
    # takes the nearest depth around it there: an edge's mixed pixels move with the
    # edge under parallax, and the texels a move stretches at the depth edge are pure
    # sky in the matte, which the scene covers with its own sky.
    packed = (d[..., 0].astype(np.int32) << 8) | d[..., 1].astype(np.int32)
    nearest = packed.copy()
    for dy in range(-REACH, REACH + 1):
        for dx in range(-REACH, REACH + 1):
            nearest = np.maximum(nearest, shifted(packed, dy, dx))
    edge = (band > 0) & (band < 1)
    land = matte < 0.98
    packed = np.where(edge, np.where(land, nearest, 0), packed)
    out = np.zeros((d.shape[0], d.shape[1], 4), dtype=np.uint8)
    out[..., 0] = packed >> 8
    out[..., 1] = packed & 255
    out[..., 2] = d[..., 2].astype(np.uint8)
    out[..., 3] = np.round(np.clip(matte, 0.0, 1.0) * 255).astype(np.uint8)
    Image.fromarray(out, mode="RGBA").save(OUT / f"{scene_id}-depth.png", optimize=True)
    print(scene_id, "sky %.1f %%, soft %.1f %%" % (100 * matte.mean(), 100 * ((matte > 0.02) & (matte < 0.98)).mean()))


if __name__ == "__main__":
    main()
