# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["pillow==11.3.0", "numpy==2.2.6"]
# ///
"""Generate pruned 3D Gaussian Splat (.spz) scenes from Inner Landscape photos with Apple SHARP.

Runs Apple's `ml-sharp` model inside the local `comfyui` Docker container (reusing its
CUDA PyTorch + timm environment without modifying or rebuilding the image), prunes low-value
splats to a real-time WebGL2 budget, converts RDF -> RUB coordinates, and packs standard
Niantic SPZ v2 (.spz) + camera metadata (.json) into `apps/web/public/scenes3d/`.

Usage:
    uv run tools/landscapes/sharp.py forest-moon ashen-grove fallen-rex
    uv run tools/landscapes/sharp.py forest-moon --max-splats 300000 --focal-mm 30
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LANDSCAPES = ROOT / "apps" / "web" / "public" / "landscapes"
DEFAULT_OUT = ROOT / "apps" / "web" / "public" / "scenes3d"
COMFY = Path.home() / "comfy"
SHARP_REPO_HOST = COMFY / "models" / "torch" / "ml-sharp"
SHARP_REPO_CONT = "/opt/ComfyUI/models/torch/ml-sharp"
CKPT_HOST = COMFY / "models" / "torch" / "hub" / "checkpoints" / "sharp_2572gikvuh.pt"
CKPT_CONT = "/opt/ComfyUI/models/torch/hub/checkpoints/sharp_2572gikvuh.pt"
SHARP_URL = "https://ml-site.cdn-apple.com/models/sharp/sharp_2572gikvuh.pt"
SHARP_GIT = "https://github.com/apple/ml-sharp.git"

# Inline script executed inside the `comfyui` container's /opt/venv/bin/python.
CONTAINER_RUNNER = r"""
import gzip
import json
import math
import struct
import sys
import time
import types
from pathlib import Path

import numpy as np
from PIL import Image
import torch
import torch.nn.functional as F

sys.path.insert(0, "/opt/ComfyUI/models/torch/ml-sharp/src")

# Stub plyfile so sharp.utils.gaussians imports cleanly without extra wheels.
if "plyfile" not in sys.modules:
    stub = types.ModuleType("plyfile")
    stub.PlyData = object
    stub.PlyElement = object
    sys.modules["plyfile"] = stub

from sharp.models import PredictorParams, create_predictor
from sharp.utils import color_space as cs_utils
from sharp.utils.gaussians import unproject_gaussians

ckpt_path = Path(sys.argv[1])
in_dir = Path(sys.argv[2])
out_dir = Path(sys.argv[3])
max_splats = int(sys.argv[4])
focal_mm = float(sys.argv[5])
scene_ids = sys.argv[6:]

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
t0 = time.perf_counter()
state_dict = torch.load(ckpt_path, map_location="cpu", weights_only=True)
predictor = create_predictor(PredictorParams())
predictor.load_state_dict(state_dict)
predictor.eval().to(device)
print(f"loaded SHARP on {device} in {time.perf_counter() - t0:.2f}s", flush=True)

SH_C0 = math.sqrt(1.0 / (4.0 * math.pi))
COLOR_SCALE = 0.15


def pack_spz_v2(xyz_rub, rgb_srgb, opacity, scales_lin, quat_xyzw_rub, path: Path) -> None:
    n = len(xyz_rub)
    frac_bits = 12
    pos_scale = float(1 << frac_bits)

    # 24-bit signed little-endian fixed-point positions.
    fixed = np.rint(xyz_rub * pos_scale).astype(np.int32)
    fixed = np.clip(fixed, -(1 << 23), (1 << 23) - 1)
    pos_bytes = np.empty((n, 3, 3), dtype=np.uint8)
    pos_bytes[..., 0] = fixed & 0xFF
    pos_bytes[..., 1] = (fixed >> 8) & 0xFF
    pos_bytes[..., 2] = (fixed >> 16) & 0xFF

    alphas = np.clip(np.rint(opacity * 255.0), 0, 255).astype(np.uint8)

    # SPZ stores SH DC scaled by colorScale=0.15 around 0.5.
    sh_dc = (rgb_srgb - 0.5) / SH_C0
    colors = np.clip(np.rint(sh_dc * (COLOR_SCALE * 255.0) + 127.5), 0, 255).astype(np.uint8)

    log_scales = np.log(np.maximum(scales_lin, 1e-6))
    scales = np.clip(np.rint((log_scales + 10.0) * 16.0), 0, 255).astype(np.uint8)

    # SPZ v2 rotation: normalize xyzw, ensure w >= 0, pack xyz as uint8 in [0, 255].
    q = quat_xyzw_rub / np.maximum(np.linalg.norm(quat_xyzw_rub, axis=-1, keepdims=True), 1e-8)
    neg = q[:, 3:4] < 0.0
    q = np.where(neg, -q, q)
    rots = np.clip(np.rint(q[:, :3] * 127.5 + 127.5), 0, 255).astype(np.uint8)

    header = struct.pack("<IIIBBBB", 0x5053474E, 2, n, 0, frac_bits, 0, 0)
    payload = b"".join(
        [
            header,
            pos_bytes.tobytes(),
            alphas.tobytes(),
            colors.tobytes(),
            scales.tobytes(),
            rots.tobytes(),
        ]
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wb", compresslevel=6) as f:
        f.write(payload)


for sid in scene_ids:
    img_path = in_dir / f"{sid}.jpg"
    img = np.asarray(Image.open(img_path).convert("RGB"))
    height, width = img.shape[:2]
    f_px = focal_mm * math.sqrt(width * width + height * height) / math.sqrt(36.0 * 36.0 + 24.0 * 24.0)

    t1 = time.perf_counter()
    with torch.no_grad():
        image_pt = torch.from_numpy(img.copy()).float().to(device).permute(2, 0, 1) / 255.0
        disparity_factor = torch.tensor([f_px / width], dtype=torch.float32, device=device)
        internal_shape = (1536, 1536)
        resized = F.interpolate(image_pt[None], size=internal_shape, mode="bilinear", align_corners=True)
        gaussians_ndc = predictor(resized, disparity_factor)
        intrinsics = torch.tensor(
            [
                [f_px * internal_shape[0] / width, 0.0, internal_shape[0] * 0.5, 0.0],
                [0.0, f_px * internal_shape[1] / height, internal_shape[1] * 0.5, 0.0],
                [0.0, 0.0, 1.0, 0.0],
                [0.0, 0.0, 0.0, 1.0],
            ],
            dtype=torch.float32,
            device=device,
        )
        g = unproject_gaussians(gaussians_ndc, torch.eye(4, device=device), intrinsics, internal_shape)

        xyz = g.mean_vectors.flatten(0, 1).float().cpu().numpy()
        sv = g.singular_values.flatten(0, 1).float().cpu().numpy()
        quat_wxyz = g.quaternions.flatten(0, 1).float().cpu().numpy()
        opacity = g.opacities.flatten(0, 1).float().cpu().numpy()
        rgb_lin = g.colors.flatten(0, 1).float()
        rgb_srgb = cs_utils.linearRGB2sRGB(rgb_lin).clamp(0.0, 1.0).cpu().numpy()

    infer_s = time.perf_counter() - t1
    raw_n = len(xyz)

    # Filter invalid / transparent / extreme floaters in SHARP RDF space (+Z forward).
    z = xyz[:, 2]
    valid = (
        np.isfinite(xyz).all(axis=1)
        & np.isfinite(sv).all(axis=1)
        & np.isfinite(quat_wxyz).all(axis=1)
        & np.isfinite(opacity)
        & (z > 0.08)
        & (z < 600.0)
        & (opacity > 0.015)
        & (sv.max(axis=1) > 1e-5)
    )
    xyz = xyz[valid]
    sv = sv[valid]
    quat_wxyz = quat_wxyz[valid]
    opacity = opacity[valid]
    rgb_srgb = rgb_srgb[valid]
    z = xyz[:, 2]

    # Importance score: opacity * projected disc radius (preserves fine high-frequency textures
    # alongside larger background splats when pruning is enabled).
    sv_sorted = np.sort(sv, axis=1)
    disc_rad = np.sqrt(np.maximum(sv_sorted[:, 1] * sv_sorted[:, 2], 1e-12))
    score = opacity * (disc_rad / np.maximum(z, 0.2))
    if len(xyz) > max_splats:
        keep = np.argpartition(score, -max_splats)[-max_splats:]
        keep = keep[np.argsort(z[keep])]
        xyz = xyz[keep]
        sv = sv[keep]
        quat_wxyz = quat_wxyz[keep]
        opacity = opacity[keep]
        rgb_srgb = rgb_srgb[keep]
        z = xyz[:, 2]

    # Convert SHARP RDF (+X right, +Y down, +Z forward) -> SPZ/OpenGL RUB (+X right, +Y up, +Z back).
    xyz_rub = xyz.copy()
    xyz_rub[:, 1] = -xyz_rub[:, 1]
    xyz_rub[:, 2] = -xyz_rub[:, 2]

    # SHARP quat is [w, x, y, z]; SPZ uses [x, y, z, w] with RDF->RUB flipQ = [+1, -1, -1].
    quat_xyzw_rub = np.stack([quat_wxyz[:, 1], -quat_wxyz[:, 2], -quat_wxyz[:, 3], quat_wxyz[:, 0]], axis=1)

    q05, q25, q50, q75, q95 = [float(v) for v in np.quantile(z, [0.05, 0.25, 0.50, 0.75, 0.95])]
    fov_y_deg = math.degrees(2.0 * math.atan(height / (2.0 * f_px)))

    spz_path = out_dir / f"{sid}.spz"
    pack_spz_v2(xyz_rub, rgb_srgb, opacity, sv, quat_xyzw_rub, spz_path)

    meta = {
        "id": sid,
        "format": "spz-v2",
        "coord": "RUB",
        "colorSpace": "sRGB",
        "rawCount": int(raw_n),
        "count": int(len(xyz_rub)),
        "bytes": int(spz_path.stat().st_size),
        "width": int(width),
        "height": int(height),
        "focalPx": round(float(f_px), 2),
        "fovYDeg": round(float(fov_y_deg), 2),
        "depth": {
            "q05": round(q05, 3),
            "q25": round(q25, 3),
            "q50": round(q50, 3),
            "q75": round(q75, 3),
            "q95": round(q95, 3),
        },
        "focusDepth": round(min(q50, max(q05 * 2.4, 1.5)), 3),
        "inferSeconds": round(infer_s, 2),
    }
    (out_dir / f"{sid}.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(
        f"{sid}: {raw_n:,} -> {len(xyz_rub):,} splats, {spz_path.stat().st_size / 1e6:.2f} MB, "
        f"depth q05/q50/q95={q05:.2f}/{q50:.2f}/{q95:.2f}m, infer {infer_s:.2f}s",
        flush=True,
    )
"""


def run(cmd: list[str]) -> None:
    res = subprocess.run(cmd, check=False)
    if res.returncode != 0:
        sys.exit(f"command failed ({res.returncode}): {' '.join(cmd)}")


def ensure_sharp_assets() -> None:
    if not (SHARP_REPO_HOST / "src" / "sharp" / "models").exists():
        SHARP_REPO_HOST.parent.mkdir(parents=True, exist_ok=True)
        run(["git", "clone", "--depth", "1", SHARP_GIT, str(SHARP_REPO_HOST)])
    if not CKPT_HOST.exists() or CKPT_HOST.stat().st_size < 100_000_000:
        CKPT_HOST.parent.mkdir(parents=True, exist_ok=True)
        run(["curl", "-fsSL", "-o", str(CKPT_HOST), SHARP_URL])


def main() -> None:
    parser = argparse.ArgumentParser(description="Bake SHARP 3D Gaussian Splats (.spz) via local ComfyUI container.")
    parser.add_argument("scenes", nargs="+", help="Landscape ids (e.g. forest-moon ashen-grove fallen-rex)")
    parser.add_argument("--max-splats", type=int, default=300_000, help="Target Gaussian count after pruning")
    parser.add_argument("--focal-mm", type=float, default=30.0, help="35mm-equivalent focal length for unposed stills")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT, help="Destination directory for .spz and .json")
    args = parser.parse_args()

    ensure_sharp_assets()

    in_host = COMFY / "input" / "autovj-sharp"
    out_host = COMFY / "output" / "autovj-sharp"
    in_host.mkdir(parents=True, exist_ok=True)
    out_host.mkdir(parents=True, exist_ok=True)

    for sid in args.scenes:
        src = LANDSCAPES / f"{sid}-clean.jpg"
        if not src.exists():
            src = LANDSCAPES / f"{sid}.jpg"
        if not src.exists():
            sys.exit(f"missing source photo for {sid} in {LANDSCAPES}")
        shutil.copy2(src, in_host / f"{sid}.jpg")

    cmd = [
        "docker",
        "exec",
        "comfyui",
        "/opt/venv/bin/python",
        "-c",
        CONTAINER_RUNNER,
        CKPT_CONT,
        "/opt/ComfyUI/input/autovj-sharp",
        "/opt/ComfyUI/output/autovj-sharp",
        str(args.max_splats),
        str(args.focal_mm),
        *args.scenes,
    ]
    run(cmd)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    for sid in args.scenes:
        shutil.copy2(out_host / f"{sid}.spz", args.out_dir / f"{sid}.spz")
        shutil.copy2(out_host / f"{sid}.json", args.out_dir / f"{sid}.json")
    print(f"copied {len(args.scenes)} scene(s) to {args.out_dir}")


if __name__ == "__main__":
    main()
