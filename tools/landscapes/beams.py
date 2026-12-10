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
"""Lift the laser beams painted into a landscape photo onto their own layer.

A depth map gives a beam in the air the depth of whatever lies behind it, so under
parallax the beam slides with the background while the spot it hits moves with the
subject. This finds the beam pixels by their colour (a hue near the scene's laser
colour, clearly stronger than the grey around it), paints them out of the photo with
LaMa (see plate.py) into `<id>-clean.jpg`, and writes the light they added (photo
minus clean; what stands alone in it is left out) to `<id>-beams.jpg`.
The scene draws the clean photo and adds the
beams back at one depth, the subject's, given by `beams` in its `depthscape(...)` line;
this prints a suggestion (the depth where the beam cores land). Run after prepare.py and
before plate.py, which then paints its plate from the clean photo:

    uv run tools/landscapes/beams.py ID R,G,B [--mask] [--light-only]

R,G,B is the beam colour 0..1 (the scene's laser colour). `--mask` writes `<id>-beams-mask.png`
to the current directory for checking. `--light-only` keeps `<id>-clean.jpg` and writes
`<id>-beams.jpg` again: after fill.py has repainted a haze out of the clean photo, so that
the haze rides the beam layer too.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parent))
from plate import OUT, box, grow, inpaint  # noqa: E402


def lifted(rgb: np.ndarray, clean: np.ndarray) -> np.ndarray:
    """The light the beams added: the photo minus the clean photo, less what stands alone (a speck a repainted clean photo does not reproduce)."""
    light = np.clip(rgb - clean, 0, 255)
    around = box(box(light.mean(-1), 12), 12)
    return (light * np.clip((around - 3) / 9, 0, 1)[..., None]).round().astype(np.uint8)


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 2:
        sys.exit(__doc__)
    scene_id = args[0]
    key = np.array([float(v) for v in args[1].split(",")], dtype=np.float32)
    key /= np.linalg.norm(key)
    rgb = np.asarray(Image.open(OUT / f"{scene_id}.jpg").convert("RGB")).astype(np.float32)
    if "--light-only" in sys.argv:
        clean = np.asarray(Image.open(OUT / f"{scene_id}-clean.jpg").convert("RGB")).astype(np.float32)
        Image.fromarray(lifted(rgb, clean)).save(OUT / f"{scene_id}-beams.jpg", quality=90, optimize=True)
        return
    depth = np.asarray(Image.open(OUT / f"{scene_id}-depth.png").convert("RGB")).astype(np.float32)
    near = (depth[..., 0] * 256 + depth[..., 1]) / 65535

    # How much of the pixel is beam: its excess along the key colour over its grey.
    grey = rgb.mean(-1, keepdims=True)
    chroma = rgb - grey
    along = (chroma * (key - key.mean())).sum(-1) / np.linalg.norm(key - key.mean())
    off = np.linalg.norm(chroma - along[..., None] * (key - key.mean()) / np.linalg.norm(key - key.mean()), axis=-1)
    # Beam cores are bright; their haze is grown from them through connected,
    # faintly keyed pixels, so green foliage elsewhere stays. What lies on the
    # subject (the hit marks, the spill) stays in the photo: it already has
    # the right depth.
    # Measured against the tint of the surroundings (a teal sky, bright fog).
    local = box(box(along, 96), 96)
    excess = along - local
    core = (excess > 18) & (along > 1.5 * off)
    haze = excess > 3
    landing = float(np.percentile(near[core & (near > 0)], 90)) if (core & (near > 0)).any() else 0.0
    air = near < landing - 0.06
    beam = core & air
    for _ in range(400):
        grown = grow(beam, 1) & haze & air
        if (grown == beam).all():
            break
        beam = grown
    hole = grow(beam, 20) & air
    if "--mask" in sys.argv:
        Image.fromarray((hole * 255).astype(np.uint8)).save(Path.cwd() / f"{scene_id}-beams-mask.png")

    clean = inpaint(rgb.astype(np.uint8), hole).astype(np.float32)
    # LaMa tends to carry the surrounding glow on into the fill: take the key
    # colour's excess over the tint just outside the hole back out of it.
    ring = grow(hole, 48) & ~hole
    ref = box(box(np.where(ring, along, 0.0), 48), 48) / np.maximum(box(box(ring.astype(np.float32), 48), 48), 1e-4)
    tint = np.maximum(((clean - clean.mean(-1, keepdims=True)) * kd).sum(-1) - ref, 0.0)
    clean = np.clip(clean - tint[..., None] * kd, 0, 255)
    clean = np.where(hole[..., None], clean, rgb)
    Image.fromarray(clean.astype(np.uint8)).save(OUT / f"{scene_id}-clean.jpg", quality=84, optimize=True, progressive=True)
    Image.fromarray(lifted(rgb, clean)).save(OUT / f"{scene_id}-beams.jpg", quality=90, optimize=True)
    print(scene_id, "beam %.1f %%" % (100 * beam.mean()), "suggested beams depth %.2f" % landing)


if __name__ == "__main__":
    main()
