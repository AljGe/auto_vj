# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["pillow==11.3.0", "numpy==2.2.6"]
# ///
"""Repaint part of a landscape with Flux Fill through ComfyUI: its background plate, or a photo.

LaMa (plate.py) continues the foreground into a wide hole; FLUX.1-Fill-dev paints what a
prompt describes instead. The hole is the one plate.py computes (about a minute to find), or
`--mask`'s own (white is repainted); both are scaled down to `--width` (the plate's size),
where the photo is filled too (about 100 s an image on an RTX 3080, 200 s at 1920 wide). The
result is the fill inside the hole, its shading bent to meet the photo's at the hole's edge,
and the photo's own pixels elsewhere. Needs the ComfyUI stack up (`docker compose up -d` in
~/comfy) with `flux1-fill-dev-Q4_K.gguf`, `clip_l`, `t5xxl_fp8_e4m3fn_scaled` and `ae`. Run
after prepare.py (and beams.py):

    uv run tools/landscapes/fill.py ID "PROMPT" [--mask MASK.png] [--photo PHOTO]
        [--out FILE] [--seeds 7,8] [--steps 30] [--guidance 30] [--width N] [--near T] [--keep-size]

Without `--mask` the hole comes from the scene's depth map, so `--photo` then only changes
what is painted (a plate, a clean photo). `--out` writes elsewhere than `<id>-plate.jpg` (a
.png stays lossless); with several seeds each file gets `-sSEED` before its extension, for
picking one. `--near T` also masks everything nearer than T: the hole peels a strip from
each edge, so a wide object would leave its middle in the plate. `--keep-size` writes at
the photo's size, the fill scaled up into the hole, for repainting a photo. Flux Fill
follows what it sees around the hole: a glow left outside it comes back in, so mask the
whole of what should go (its reflection, its halo), and a hole shaped like the object gets
the object painted back. The prompt describes the scene without what the hole covers. After
a new plate, depth it with Depth Pro 2 and
`plate.py ID --plate-depth DEPTH16 --depth-only`. Every third image is followed by a 90 s
pause: this host resets under long FLUX load. `--fill FILE` composes again from a fill
ComfyUI already saved (`output/autovj-plates`), or from an edit.py image (any size, scaled
to the plate's), without running the model.
"""

import hashlib
import io
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
from plate import OUT, grow, hole_mask  # noqa: E402

COMFY = Path.home() / "comfy"
URL = "http://127.0.0.1:8188"
BURST = 3
COOLDOWN = 90


def option(argv: list[str], name: str, default: str) -> str:
    """Take `--name value` off `argv`, or leave it and return the default."""
    if name not in argv:
        return default
    at = argv.index(name)
    if at + 1 >= len(argv):
        sys.exit(__doc__)
    del argv[at]
    return argv.pop(at)


def comfy(path: str, graph: dict | None = None) -> bytes:
    """Fetch from ComfyUI, or queue `graph`; stops with a message when it is not listening."""
    request = urllib.request.Request(
        f"{URL}{path}",
        data=None if graph is None else json.dumps({"prompt": graph}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=60 if graph is not None else 120) as response:
            return response.read()
    except urllib.error.HTTPError as e:
        sys.exit(f"comfy rejected the prompt: {e.read().decode()[:2000]}")
    except urllib.error.URLError as e:
        sys.exit(f"comfy is not listening on {URL} (docker compose up -d in ~/comfy): {e.reason}")


def despeckle(fill: Image.Image, hole: np.ndarray) -> Image.Image:
    """Fill speckles a ragged hole's edge, white and black: a pixel that stands out of its median neighbourhood takes the median."""
    for size in (3, 5):
        values = np.asarray(fill, dtype=np.int16)
        median = np.asarray(fill.filter(ImageFilter.MedianFilter(size)), dtype=np.int16)
        speck = hole & (np.abs(values - median).max(-1) > 12)
        fill = Image.fromarray(np.where(speck[..., None], median, values).astype(np.uint8))
    return fill


def half(a: np.ndarray) -> np.ndarray:
    """The mean of each 2x2 block."""
    h, w = a.shape[:2]
    return a[: h // 2 * 2, : w // 2 * 2].reshape(h // 2, 2, w // 2, 2, *a.shape[2:]).mean((1, 3))


def bend(gap: np.ndarray, outside: np.ndarray) -> np.ndarray:
    """A gap measured outside a hole, carried into it scale by scale (a push-pull pyramid)."""
    gaps, weights = [gap], [outside]
    while min(weights[-1].shape) > 1:
        count = half(weights[-1])
        gaps.append(half(gaps[-1] * weights[-1][..., None]) / np.maximum(count, 1e-6)[..., None])
        weights.append(np.clip(4 * count, 0, 1))
    carried = gaps[-1]
    for gap_k, weight_k in zip(reversed(gaps[:-1]), reversed(weights[:-1])):
        up = np.stack(
            [
                np.asarray(
                    Image.fromarray(carried[..., c].astype(np.float32)).resize((gap_k.shape[1], gap_k.shape[0]), Image.BILINEAR)
                )
                for c in range(3)
            ],
            axis=-1,
        )
        w = np.clip(2 * weight_k, 0, 1)[..., None]
        carried = w * gap_k + (1 - w) * up
    return carried


def compose(fill: Image.Image, photo: Image.Image, hole: np.ndarray) -> Image.Image:
    """The fill inside the hole, its shading bent to meet the photo's at the hole's edge; the photo elsewhere."""
    f = np.asarray(fill, dtype=np.float64)
    p = np.asarray(photo, dtype=np.float64)
    h, w = hole.shape
    crop = (slice(0, h // 4 * 4), slice(0, w // 4 * 4))

    def blocks(a: np.ndarray) -> np.ndarray:
        return a[crop].reshape(h // 4, 4, w // 4, 4, *a.shape[2:]).mean((1, 3))

    # Where the photo is brighter than the fill outside the hole it is inside too, fading in from the edge.
    shift = np.repeat(np.repeat(bend(blocks(p) - blocks(f), blocks((~hole).astype(np.float64))), 4, 0), 4, 1)[:h, :w]
    if shift.shape[0] != h or shift.shape[1] != w:
        # A photo whose sides are not a multiple of 4 loses up to three rows/columns.
        shift = np.stack(
            [
                np.asarray(Image.fromarray(shift[..., c].astype(np.float32)).resize((w, h), Image.BILINEAR))
                for c in range(3)
            ],
            axis=-1,
        )
    alpha = Image.fromarray((hole * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2))
    return Image.composite(Image.fromarray(np.clip(f + shift, 0, 255).astype(np.uint8)), photo, alpha)


def run_fill(stem: str, prompt: str, seed: int, steps: int, guidance: float) -> Image.Image:
    """Queue one Flux Fill of `stem`'s photo and mask and return what ComfyUI saved."""
    graph = {
        "1": {"class_type": "UnetLoaderGGUF", "inputs": {"unet_name": "flux1-fill-dev-Q4_K.gguf"}},
        "2": {"class_type": "DualCLIPLoader", "inputs": {"clip_name1": "clip_l.safetensors", "clip_name2": "t5xxl_fp8_e4m3fn_scaled.safetensors", "type": "flux"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": "ae.safetensors"}},
        "4": {"class_type": "LoadImage", "inputs": {"image": f"autovj/{stem}-photo.png"}},
        "5": {"class_type": "LoadImageMask", "inputs": {"image": f"autovj/{stem}-mask.png", "channel": "red"}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["2", 0], "text": prompt}},
        "7": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["2", 0], "text": ""}},
        "8": {"class_type": "InpaintModelConditioning", "inputs": {"positive": ["6", 0], "negative": ["7", 0], "vae": ["3", 0], "pixels": ["4", 0], "mask": ["5", 0], "noise_mask": True}},
        "9": {"class_type": "FluxGuidance", "inputs": {"conditioning": ["8", 0], "guidance": guidance}},
        "10": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "positive": ["9", 0], "negative": ["8", 1], "latent_image": ["8", 2], "seed": seed, "steps": steps, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0}},
        "11": {"class_type": "VAEDecode", "inputs": {"samples": ["10", 0], "vae": ["3", 0]}},
        "12": {"class_type": "SaveImage", "inputs": {"images": ["11", 0], "filename_prefix": f"autovj-plates/{stem}-s{seed}"}},
    }
    prompt_id = json.loads(comfy("/prompt", graph))["prompt_id"]
    while True:
        time.sleep(2)
        history = json.loads(comfy(f"/history/{prompt_id}"))
        if prompt_id in history:
            break
        queue = json.loads(comfy("/queue"))
        if not queue.get("queue_running") and not queue.get("queue_pending"):
            sys.exit("comfy dropped the prompt without a result")
    done = history[prompt_id]
    if done.get("status", {}).get("status_str") == "error":
        sys.exit("comfy failed: " + json.dumps(done["status"].get("messages", []))[:2000])
    images = [i for node in done["outputs"].values() for i in node.get("images", [])]
    if not images:
        sys.exit("comfy returned no image")
    query = urllib.parse.urlencode({k: images[0][k] for k in ("filename", "subfolder", "type")})
    return Image.open(io.BytesIO(comfy(f"/view?{query}"))).convert("RGB")


def main() -> None:
    argv = list(sys.argv[1:])
    mask_path = Path(option(argv, "--mask", "")) if "--mask" in argv else None
    photo_path = Path(option(argv, "--photo", "")) if "--photo" in argv else None
    out_path = Path(option(argv, "--out", "")) if "--out" in argv else None
    fill_path = Path(option(argv, "--fill", "")) if "--fill" in argv else None
    seeds = [int(s) for s in option(argv, "--seeds", "7").split(",")]
    steps = int(option(argv, "--steps", "30"))
    guidance = float(option(argv, "--guidance", "30"))
    width = int(option(argv, "--width", "0"))
    near_cut = float(option(argv, "--near", "0"))
    keep_size = "--keep-size" in argv
    argv = [a for a in argv if a != "--keep-size"]
    if len(argv) != 2:
        sys.exit(__doc__)
    scene_id, prompt = argv
    if photo_path is None:
        clean = OUT / f"{scene_id}-clean.jpg"
        photo_path = clean if clean.exists() else OUT / f"{scene_id}.jpg"
    out_path = out_path or OUT / f"{scene_id}-plate.jpg"
    photo = Image.open(photo_path).convert("RGB")
    width = width or (photo.width // 2 if photo.width > 1400 else photo.width)
    size = (width, round(photo.height * width / photo.width))
    small = photo.resize(size, Image.LANCZOS)
    depth = np.asarray(Image.open(OUT / f"{scene_id}-depth.png").convert("RGB"), dtype=np.float32)
    near = np.asarray(Image.fromarray((depth[..., 0] * 256 + depth[..., 1]) / 65535))
    if mask_path is not None:
        mask = Image.open(mask_path).convert("L")
        if mask.size != photo.size:
            mask = mask.resize(photo.size, Image.BILINEAR)
        full = grow(np.asarray(mask) > 127, 1)
    else:
        full = hole_mask(near)
    if near_cut:
        full = full | grow(near > near_cut, max(12, round(12 * photo.width / 1920)))
    # A pixel of the small mask is hole when a quarter of it is: thin strips must not thin out.
    hole = np.asarray(Image.fromarray((full * 255).astype(np.uint8)).resize(size, Image.BOX)) > 63
    print(scene_id, size, "hole %.1f %%" % (100 * hole.mean()), flush=True)
    if fill_path is None:
        key = hashlib.sha1(f"{photo_path}|{mask_path}|{prompt}|{seeds}|{steps}|{guidance}|{width}".encode()).hexdigest()[:8]
        stem = f"{scene_id}-{key}"
        jobs = COMFY / "input" / "autovj"
        jobs.mkdir(parents=True, exist_ok=True)
        small.save(jobs / f"{stem}-photo.png")
        Image.fromarray((hole * 255).astype(np.uint8)).save(jobs / f"{stem}-mask.png")
    for n, seed in enumerate(seeds):
        if n and n % BURST == 0:
            print(f"cooldown {COOLDOWN} s", flush=True)
            time.sleep(COOLDOWN)
        started = time.time()
        fill = Image.open(fill_path).convert("RGB") if fill_path else run_fill(stem, prompt, seed, steps, guidance)
        if fill.size != size:
            fill = fill.resize(size, Image.LANCZOS)
        fill = despeckle(fill, hole)
        if keep_size:
            plate = compose(fill.resize(photo.size, Image.LANCZOS), photo, full)
        else:
            plate = compose(fill, small, hole)
        dest = out_path.with_name(f"{out_path.stem}-s{seed}{out_path.suffix}") if len(seeds) > 1 else out_path
        if dest.suffix.lower() in (".jpg", ".jpeg"):
            plate.save(dest, quality=88, optimize=True, progressive=True)
        else:
            plate.save(dest, optimize=True)
        print(f"seed {seed}: {time.time() - started:.0f} s -> {dest}", flush=True)
    if fill_path is None:
        (jobs / f"{stem}-photo.png").unlink()
        (jobs / f"{stem}-mask.png").unlink()


if __name__ == "__main__":
    main()
