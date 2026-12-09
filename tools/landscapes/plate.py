# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["pillow==11.3.0", "numpy==2.2.6", "torch==2.5.1+cu124"]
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
distance, paints the background into it with LaMa (big-lama, Apache-2.0; the TorchScript
export from the simple-lama-inpainting release, fetched once into the torch hub cache),
and writes `<id>-plate.jpg`. The
plate's depth, filled from the far side of each edge, goes into the blue channel of
`<id>-depth.png` (8 bits). The shader shows the plate wherever the parallax would
otherwise stretch the photo across a revealed gap. Run after prepare.py (and beams.py, if the photo has painted beams):

    uv run tools/landscapes/plate.py ID [--mask]

`--mask` also writes `<id>-mask.png` to the current directory for checking.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[2] / "apps/web/public/landscapes"
LAMA_URL = "https://github.com/enesmsahin/simple-lama-inpainting/releases/download/v0.1.0/big-lama.pt"
REACH = 128
STEP = 0.08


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
    out = mask.copy()
    for _ in range(px):
        out = out | shifted(out, 0, 1) | shifted(out, 0, -1) | shifted(out, 1, 0) | shifted(out, -1, 0)
    return out


def box(a: np.ndarray, r: int) -> np.ndarray:
    c = np.cumsum(np.cumsum(np.pad(a, ((r + 1, r), (r + 1, r)), mode="edge"), 0), 1)
    k = 2 * r + 1
    return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k)


def fill_far(near: np.ndarray, hole: np.ndarray) -> np.ndarray:
    """Fill the hole from its surroundings, preferring the far side of each edge."""
    out = near.copy()
    todo = hole.copy()
    weight = np.exp(-near / 0.04) * ~hole
    for r in (4, 8, 16, 32, 64, 128):
        if not todo.any():
            break
        num = box(box(near * weight, r), r)
        den = box(box(weight, r), r)
        ok = todo & (den > 1e-7)
        out[ok] = num[ok] / den[ok]
        todo &= ~ok
    out[todo] = 0.0
    return out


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


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        sys.exit(__doc__)
    scene_id = args[0]
    # With its beams lifted out (beams.py), the plate is painted from the clean photo.
    clean = OUT / f"{scene_id}-clean.jpg"
    photo = Image.open(clean if clean.exists() else OUT / f"{scene_id}.jpg").convert("RGB")
    depth_png = np.asarray(Image.open(OUT / f"{scene_id}-depth.png").convert("RGB")).copy()
    near = (depth_png[..., 0].astype(np.float32) * 256 + depth_png[..., 1]) / 65535
    reach = round(REACH * near.shape[1] / 1920)

    # The near side of every edge within REACH, plus a few pixels of its halo.
    # A depth edge is a jump within 2 px (slopes are not edges). From its near
    # side the hole grows across depth-continuous pixels (the occluding layer),
    # as far as a camera move can reveal behind it (REACH px from a jump of 0.4 up).
    lo = window_min(near, 2)
    hi = -window_min(-near, 2)
    seed = (hi - lo > 0.1) & (near > hi - 0.03)
    budget = np.where(seed, np.minimum(1.0, (hi - lo) * 2.5) * reach, 0.0).astype(np.float32)
    for _ in range(reach):
        best = budget
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            nb = shifted(budget, dy, dx) - 1.0
            ok = np.abs(shifted(near, dy, dx) - near) < 0.02
            best = np.maximum(best, np.where(ok, nb, 0.0))
        budget = best
    hole = (budget > 0) & (near > 0)
    hole = grow(hole, 12)
    if "--mask" in sys.argv:
        Image.fromarray((hole * 255).astype(np.uint8)).save(Path.cwd() / f"{scene_id}-mask.png")

    plate = inpaint(np.asarray(photo), hole)
    # Keep the photo's own pixels outside the hole exactly.
    plate = Image.fromarray(np.where(hole[..., None], np.asarray(plate), np.asarray(photo)))
    plate.save(OUT / f"{scene_id}-plate.jpg", quality=84, optimize=True, progressive=True)

    plate_near = fill_far(near, hole)
    depth_png[..., 2] = np.round(np.clip(plate_near, 0, 1) * 255).astype(np.uint8)
    Image.fromarray(depth_png).save(OUT / f"{scene_id}-depth.png", optimize=True)
    print(scene_id, "hole %.1f %%" % (100 * hole.mean()))


if __name__ == "__main__":
    main()
