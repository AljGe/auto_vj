# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow==11.3.0", "numpy==2.2.6"]
# ///
"""Turn a photo and its depth map into the two files a landscape scene loads.

The depth map is either a 16-bit grayscale PNG of inverse depth, white nearest and 0 for
sky (Depth Pro 2's `--save-png16`), or a matplotlib `Spectral` rendering (Apple Depth
Pro's demo output): the first colour (#9e0142) is nearest, the last (#5e4fa2) farthest,
and pure white is sky with no depth. The output, in apps/web/public/landscapes, is `<id>.jpg` (the photo, 1920 wide)
and `<id>-depth.png`: nearness 0..1 (1 nearest, 0 sky) at the photo's size, as 16 bits
packed into red (high byte) and green (low byte); blue repeats red so the file previews
as grey. The renderer unpacks it into a half-float texture (`encoding: 'depth16'`).

Grayscale maps are already at full resolution and sharp: they are resized, toned, and
their edges snapped (each edge texel takes the depth of one side).
Colours are decoded continuously along the colour scale. The 8-bit source still comes in
small steps, so the depth is smoothed with an edge-preserving filter (steps become ramps,
object edges stay), spread with a smooth tone curve, and upsampled guided by the photo so
its edges land on the photo's edges.

    uv run tools/landscapes/prepare.py PHOTO DEPTH ID [--width N]

`--width` (default 1920, at most the photo's) keeps more of a large photo: the camera
magnifies the picture up to about 2x, so a texel then stays under two screen pixels.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

SPECTRAL = np.array(
    [
        (158, 1, 66), (213, 62, 79), (244, 109, 67), (253, 174, 97), (254, 224, 139), (255, 255, 191),
        (230, 245, 152), (171, 221, 164), (102, 194, 165), (50, 136, 189), (94, 79, 162),
    ],
    dtype=np.float32,
)
OUT = Path(__file__).resolve().parents[2] / "apps/web/public/landscapes"
PHOTO_WIDTH = 1920


def decode(depth: Image.Image) -> tuple[np.ndarray, np.ndarray]:
    """Nearness 0..1 per pixel (1 nearest) by projection onto the colour scale, and the sky mask."""
    rgb = np.asarray(depth.convert("RGB"), dtype=np.float32)
    flat = rgb.reshape(-1, 3)
    best = np.full(len(flat), np.inf, np.float32)
    far = np.zeros(len(flat), np.float32)
    segments = len(SPECTRAL) - 1
    for i in range(segments):
        a, b = SPECTRAL[i], SPECTRAL[i + 1]
        ab = b - a
        t = np.clip(((flat - a) @ ab) / (ab @ ab), 0.0, 1.0)
        d = np.linalg.norm(flat - (a + t[:, None] * ab), axis=1)
        closer = d < best
        best[closer] = d[closer]
        far[closer] = (i + t[closer]) / segments
    sky = (flat.min(1) > 245).reshape(rgb.shape[:2])
    return (1.0 - far).reshape(rgb.shape[:2]), sky


def decode16(depth: Image.Image, size: tuple[int, int]) -> tuple[np.ndarray, np.ndarray]:
    """Nearness 0..1 from 16-bit inverse depth (0 is sky), resized to the photo, and the sky mask."""
    inv = np.asarray(depth, dtype=np.float32)
    sky = inv <= 0
    top = np.percentile(inv[~sky], 99.9) if (~sky).any() else 1.0
    near = np.clip(inv / top, 0.0, 1.0)
    resized = np.asarray(Image.fromarray(near).resize(size, Image.BOX), dtype=np.float32)
    land = np.asarray(Image.fromarray((~sky).astype(np.float32)).resize(size, Image.BOX), dtype=np.float32)
    sky_small = land < 0.5
    return np.where(sky_small, 0.0, resized / np.maximum(land, 1e-6)), sky_small


def window(a: np.ndarray, r: int, op) -> np.ndarray:
    out = a.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            out = op(out, shifted(a, dy, dx))
    return out


def snap_edges(near: np.ndarray, r: int = 2, jump: float = 0.08) -> np.ndarray:
    """Give every texel on a depth edge the near or the far side's depth, never one between.

    The network draws silhouettes as a ramp a few texels wide; under parallax those
    in-between texels float on their own, apart from both sides, as blocks and specks.
    """
    lo = window(near, r, np.minimum)
    hi = window(near, r, np.maximum)
    snapped = np.where(near - lo < hi - near, lo, hi)
    return np.where(hi - lo > jump, snapped, near)


def shifted(a: np.ndarray, dy: int, dx: int) -> np.ndarray:
    h, w = a.shape[:2]
    ys = np.clip(np.arange(h) + dy, 0, h - 1)
    xs = np.clip(np.arange(w) + dx, 0, w - 1)
    return a[ys][:, xs]


def smooth_steps(near: np.ndarray, land: np.ndarray, radius: int = 4, sigma_range: float = 0.025, passes: int = 3) -> np.ndarray:
    """Bilateral passes over land pixels: quantisation steps become ramps, real edges stay."""
    out = near.copy()
    landf = land.astype(np.float32)
    for _ in range(passes):
        total = np.zeros_like(out)
        weight = np.zeros_like(out)
        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                v = shifted(out, dy, dx)
                m = shifted(landf, dy, dx)
                wgt = np.exp(-(dy * dy + dx * dx) / (2 * (radius / 2) ** 2)) * np.exp(-((v - out) ** 2) / (2 * sigma_range**2)) * m
                total += wgt * v
                weight += wgt
        out = np.where(land, total / np.maximum(weight, 1e-6), 0.0).astype(np.float32)
    return out


def tone(near: np.ndarray, land: np.ndarray) -> np.ndarray:
    """Spread the land values over 0.1..1 with a smooth, monotonic curve (a softened equalisation)."""
    out = np.zeros_like(near)
    if not land.any():
        return out
    values = near[land]
    bins = 2048
    hist, edges = np.histogram(values, bins=bins, range=(0.0, 1.0))
    kernel = np.exp(-np.linspace(-3, 3, 61) ** 2 / 2)
    hist = np.convolve(hist.astype(np.float64), kernel / kernel.sum(), mode="same")
    cdf = np.cumsum(hist)
    cdf = (cdf - cdf[0]) / max(cdf[-1] - cdf[0], 1e-9)
    curve = 0.75 * cdf + 0.25 * np.linspace(0.0, 1.0, bins)
    centres = (edges[:-1] + edges[1:]) / 2
    out[land] = 0.1 + 0.9 * np.interp(values, centres, curve)
    return out


def guided_upsample(depth: np.ndarray, guide: np.ndarray, radius: int = 2) -> np.ndarray:
    """Joint bilateral upsampling of `depth` (h x w) to the size of `guide` (H x W x 3, 0..1)."""
    h, w = depth.shape
    H, W = guide.shape[:2]
    small = np.asarray(Image.fromarray((guide * 255).astype(np.uint8)).resize((w, h), Image.BOX), dtype=np.float32) / 255
    ys = (np.arange(H) + 0.5) * h / H - 0.5
    xs = (np.arange(W) + 0.5) * w / W - 0.5
    y0 = np.floor(ys).astype(int)[:, None]
    x0 = np.floor(xs).astype(int)[None, :]
    fy = ys[:, None] - y0
    fx = xs[None, :] - x0
    total = np.zeros((H, W), np.float32)
    weight = np.zeros((H, W), np.float32)
    for dy in range(-radius + 1, radius + 1):
        for dx in range(-radius + 1, radius + 1):
            yy = np.clip(y0 + dy, 0, h - 1)
            xx = np.clip(x0 + dx, 0, w - 1)
            spatial = np.exp(-((dy - fy) ** 2 + (dx - fx) ** 2) / (2 * 0.9**2))
            diff = ((small[yy, xx] - guide) ** 2).sum(-1)
            wgt = spatial * np.exp(-diff / (2 * 0.06**2)) + 1e-6
            total += wgt * depth[yy, xx]
            weight += wgt
    return total / weight


def pack16(near: np.ndarray) -> Image.Image:
    v = np.round(np.clip(near, 0.0, 1.0) * 65535).astype(np.uint32)
    hi = (v >> 8).astype(np.uint8)
    lo = (v & 255).astype(np.uint8)
    return Image.fromarray(np.stack([hi, lo, hi], axis=-1))


def main() -> None:
    width = PHOTO_WIDTH
    if "--width" in sys.argv:
        i = sys.argv.index("--width")
        width = int(sys.argv[i + 1])
        del sys.argv[i : i + 2]
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    photo_path, depth_path, scene_id = sys.argv[1:]
    OUT.mkdir(parents=True, exist_ok=True)

    photo = Image.open(photo_path).convert("RGB")
    width = min(width, photo.width)
    h = round(photo.height * width / photo.width)
    small = photo.resize((width, h), Image.LANCZOS)
    small.save(OUT / f"{scene_id}.jpg", quality=84, optimize=True, progressive=True)

    depth = Image.open(depth_path)
    if depth.mode in ("I;16", "I;16B", "I"):
        near, sky = decode16(depth, small.size)
        full = snap_edges(tone(near, ~sky))
    else:
        near, sky = decode(depth)
        land = ~sky
        near = tone(smooth_steps(near, land), land)
        guide = np.asarray(small.filter(ImageFilter.GaussianBlur(0.8)), dtype=np.float32) / 255
        full = guided_upsample(near, guide)
    pack16(full).save(OUT / f"{scene_id}-depth.png", optimize=True)
    print(scene_id, photo.size, "->", small.size, "depth", full.shape[::-1])

if __name__ == "__main__":
    main()
