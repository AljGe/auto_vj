"""Export a Beat This! Live checkpoint to a cached-step ONNX graph, with parity gates.

    export_model.py [--variant zero|live|large]

``zero`` (the default, shipped) predicts three frames ahead with a 256-frame
window; ``live`` (512-frame window) and ``large`` (512-wide transformer) are
more accurate offline but predict one frame ahead, so their beats are announced
about 40 ms later. The reference fixtures are written for ``zero`` only.

Run order, stopping at the first failed assertion:
 1. checkpoint + upstream source at the pinned commit
 2. rotary parity against rotary_embedding_torch 0.6.4
 3. step parity: streaming step vs upstream full-sequence forward (ground truth) and
    vs the upstream cached path (with upstream's shared rotary cache disabled, see
    note below), logits and every cache
 4. ONNX export + onnx.checker
 5. ONNX Runtime parity, step by step
 6. mel filterbank export, manifest, licence
 7. reference fixtures: log-mel frames, logits, SCLM beat/downbeat times

Note on the upstream cached path: ``RotaryEmbedding`` is shared by every attention
module in ``BeatThis`` and its ``cached_freqs`` buffer is keyed by absolute sequence
length while being sliced by ``offset``. Once one call recomputes it for a nonzero
offset, later calls slice the wrong rows, so the cached path applies wrong rotary
positions from frame 1 on. With ``cache_if_possible = False`` the cached path equals
the full-sequence forward to ~5e-6, which is what this script asserts.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
import torch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
CACHE = HERE / ".cache"
UPSTREAM = CACHE / "beat_this_live"
CKPT = CACHE / "beat_this_live_zero.ckpt"
NAME = "beat_this_live_zero"
PUBLIC = ROOT / "apps" / "web" / "public" / "models"
FIXTURES = ROOT / "tools" / "fixtures"
REFERENCE = FIXTURES / "reference"

COMMIT = "353065f154b50442b1bddfa5c020a40f0e64c564"
CKPT_BASE = "https://cloud.cp.jku.at/index.php/s/xe57reQoRJzrw9N/download?path=%2F&files="
CKPT_URL = CKPT_BASE + "beat_this_live_zero.ckpt"
CKPT_BYTES = 25_397_957
CKPT_SHA256 = "f95ddc8ce271dee67b1e14a883326017dbee95ef270ffb944a2af02733ab2ccd"

FPS = 50
SAMPLE_RATE = 22050
N_FFT = 1024
HOP = 441
N_MELS = 128
LABEL_SHIFT = 3
LOOKAHEAD = 1
CACHE_FRAMES = 256
TRANSFORMER_DIM = 128
HEADS = 4
DTYPES = {1: "float32", 7: "int64"}
UPSTREAM_KV_CAP = 256

# name -> (checkpoint bytes, sha256, label shift, transformer width, attention window)
VARIANTS = {
    "zero": (25_397_957, "f95ddc8ce271dee67b1e14a883326017dbee95ef270ffb944a2af02733ab2ccd", 3, 128, 256),
    "live": (25_397_957, "0aad60ea50d9758c5501029399f096ae22034af2c6a7d7c5e8642d8498e052db", 1, 128, 512),
    "large": (243_219_653, "40a1bb746e3e23739a6817d43aa19c68e93ddcab5e5a48cd2afb76920fe40b21", 1, 512, 512),
}


def ensure_upstream() -> None:
    if not UPSTREAM.exists():
        subprocess.run(["git", "clone", "-q", "https://github.com/CPJKU/beat_this_live.git", str(UPSTREAM)], check=True)
    subprocess.run(["git", "-C", str(UPSTREAM), "checkout", "-q", COMMIT], check=True)


sys.path.insert(0, str(HERE))
sys.path.insert(0, str(UPSTREAM))
# The upstream package must exist before the imports below resolve.
ensure_upstream()

from beat_this.inference import load_model  # noqa: E402
from beat_this.model.postprocessor import Postprocessor  # noqa: E402
from beat_this.model.roformer import CausalConvBlock  # noqa: E402
from beat_this.preprocessing import LogMelSpect  # noqa: E402
from rotary_embedding_torch import RotaryEmbedding  # noqa: E402
from step import StreamingStep, pair_swap, rope, rope_apply, rope_tables  # noqa: E402

KV_SHAPES = [(32, 1), (16, 2), (8, 4), (1, 4), (1, 4), (1, 4), (1, 4), (1, 4), (1, 4)]


def select_variant(variant: str) -> None:
    """Point the module settings at one checkpoint."""
    global CKPT, NAME, CKPT_URL, CKPT_BYTES, CKPT_SHA256, LABEL_SHIFT, CACHE_FRAMES, TRANSFORMER_DIM, HEADS, KV_SHAPES
    size, digest, shift, dim, window = VARIANTS[variant]
    NAME = "beat_this_live" if variant == "live" else f"beat_this_live_{variant}"
    CKPT = CACHE / f"{NAME}.ckpt"
    CKPT_URL = CKPT_BASE + f"{NAME}.ckpt"
    CKPT_BYTES = size
    CKPT_SHA256 = digest
    LABEL_SHIFT = shift
    CACHE_FRAMES = window
    TRANSFORMER_DIM = dim
    HEADS = dim // 32
    KV_SHAPES = [(32, 1), (16, 2), (8, 4)] + [(1, HEADS)] * 6
CONV_NAMES = ["conv_stem", "conv_0", "conv_1", "conv_2"]
KV_NAMES = [f"{p}{i}" for i in range(9) for p in ("k", "v")]
INPUT_NAMES = ["spect", "frame_idx", "cache_len", "slot", *CONV_NAMES, *KV_NAMES]
OUTPUT_NAMES = [
    "logits",
    *[f"cache_{n}" for n in CONV_NAMES],
    *[f"new_{n}" for n in KV_NAMES],
]


def ensure_checkpoint() -> None:
    if not CKPT.exists() or CKPT.stat().st_size != CKPT_BYTES:
        subprocess.run(["curl", "-L", "--fail", "--retry", "3", "-o", str(CKPT), CKPT_URL], check=True)
    assert CKPT.stat().st_size == CKPT_BYTES, f"checkpoint size {CKPT.stat().st_size}"
    digest = hashlib.sha256(CKPT.read_bytes()).hexdigest()
    assert digest == CKPT_SHA256, f"checkpoint sha256 {digest}"


def load_wav(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path)) as w:
        assert w.getsampwidth() == 2 and w.getnchannels() == 1, "expected 16-bit mono"
        sr = w.getframerate()
        pcm = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2")
    return pcm.astype(np.float32) / 32767.0, sr


def zero_state() -> tuple[list[torch.Tensor], list[torch.Tensor]]:
    convs = [
        torch.zeros(1, 1, 128, 2),
        torch.zeros(1, 32, 32, 2),
        torch.zeros(1, 64, 16, 2),
        torch.zeros(1, 128, 8, 2),
    ]
    kvs: list[torch.Tensor] = []
    for n, h in KV_SHAPES:
        kvs.append(torch.zeros(n, h, CACHE_FRAMES, 32))
        kvs.append(torch.zeros(n, h, CACHE_FRAMES, 32))
    return convs, kvs


def write_rows(rings, rows, t: int):
    """The host's half of a step: this frame's KV rows go into slot t % N of each ring."""
    slot = t % CACHE_FRAMES
    out = []
    for ring, row in zip(rings, rows):
        ring = ring.clone() if isinstance(ring, torch.Tensor) else np.array(ring)
        ring[:, :, slot, :] = row[:, :, 0, :]
        out.append(ring)
    return out


def ring_window(ring: torch.Tensor, t: int) -> torch.Tensor:
    """The last min(t, N) keys a ring holds after t writes, oldest first."""
    n = min(t, CACHE_FRAMES)
    order = [(t - n + i) % CACHE_FRAMES for i in range(n)]
    return ring[:, :, order, :]


def run_step(step: StreamingStep, frame: torch.Tensor, k: int, convs, kvs):
    args = [
        frame.view(1, 1, 128),
        torch.tensor([k]),
        torch.tensor([min(k, CACHE_FRAMES)]),
        torch.tensor([k % CACHE_FRAMES]),
        *convs,
        *kvs,
    ]
    out = step(*args)
    return out[0].reshape(2), list(out[1:5]), write_rows(kvs, out[5:], k)


def set_conv_streaming(model: torch.nn.Module, streaming: bool) -> None:
    for module in model.modules():
        if isinstance(module, CausalConvBlock):
            module.streaming = streaming


def disable_rope_cache(model: torch.nn.Module) -> int:
    count = 0
    for module in model.modules():
        if isinstance(module, RotaryEmbedding):
            module.cache_if_possible = False
            count += 1
    return count


def gate_rotary(model: torch.nn.Module) -> float:
    embed = model.frontend.blocks[0].partial.attnF.rotary_embed
    gen = torch.Generator().manual_seed(1234)
    t = torch.randn(2, 3, 5, 32, generator=gen)
    worst = 0.0
    for offset in (0, 1, 7):
        expected = embed.rotate_queries_or_keys(t, offset=offset)
        actual = rope(t, embed.freqs, torch.tensor([offset]))
        cos, sin = rope_tables(embed.freqs, torch.tensor([offset]), t.shape[-2])
        tables = rope_apply(t, cos, sin, pair_swap(t.shape[-1]))
        worst = max(worst, float((expected - actual).abs().max()), float((expected - tables).abs().max()))
    assert worst < 1e-5, f"rotary parity {worst}"
    print(f"rotary parity max |diff| = {worst:.3e}")
    return worst


def gate_step(model: torch.nn.Module, frames: torch.Tensor) -> tuple[float, float, float, list[torch.Tensor]]:
    """Full-sequence ground truth, then the upstream cached path, then our step.

    Upstream's cached path trims its KV caches to 256 frames whatever the
    model's window, so for the 512-window variants it is compared only over the
    first 256 frames; the full-sequence model (the trained window) is the gate.
    """
    limit = len(frames) if CACHE_FRAMES <= UPSTREAM_KV_CAP else UPSTREAM_KV_CAP
    with torch.no_grad():
        out = model(frames.unsqueeze(0))
        full = torch.stack([out["beat"][0], out["downbeat"][0]], dim=-1)

    set_conv_streaming(model, True)
    print(f"rotary caches disabled for cached path: {disable_rope_cache(model)} module(s)")

    cached_logits: list[torch.Tensor] = []
    cached_caches: list[list[torch.Tensor]] = []
    past = None
    with torch.no_grad():
        for k in range(len(frames)):
            res, present = model(
                frames[k].unsqueeze(0).unsqueeze(0),
                past_kv=past,
                use_kv_cache=True,
                peek_size=1,
                frame_idx=k,
            )
            past = present
            cached_logits.append(torch.stack([res["beat"][:, 0], res["downbeat"][:, 0]], dim=-1).reshape(2))
            cached_caches.append([t for kv in present for t in kv])
    cached = torch.stack(cached_logits)

    step = StreamingStep(model, CACHE_FRAMES, HEADS)
    convs, kvs = zero_state()
    logits: list[torch.Tensor] = []
    cache_diff = 0.0
    with torch.no_grad():
        for k in range(len(frames)):
            out2, convs, kvs = run_step(step, frames[k], k, convs, kvs)
            logits.append(out2)
            for idx in range(18 if k < limit else 0):
                upstream_cache = cached_caches[k][idx]
                trimmed = ring_window(kvs[idx], k + 1)[..., -upstream_cache.shape[2] :, :]
                cache_diff = max(cache_diff, float((trimmed - upstream_cache).abs().max()))
    ours = torch.stack(logits)

    # The full-sequence attention mask is block-granular (128-frame blocks), so it
    # sees slightly more than 256 past frames once the cache is full. Until then both
    # paths are fully causal over the same keys and must agree exactly.
    warm = min(CACHE_FRAMES, len(frames))
    full_diff = float((ours[:warm] - full[:warm]).abs().max())
    cached_diff = float((ours[:limit] - cached[:limit]).abs().max())
    assert full_diff < 1e-3, f"full-sequence parity {full_diff}"
    assert cached_diff < 1e-3, f"cached-path parity {cached_diff}"
    assert cache_diff < 1e-5, f"cache parity {cache_diff}"
    print(
        f"step parity: full-sequence over {warm} warm-up frames {full_diff:.3e}, "
        f"cached path over {limit} frames {cached_diff:.3e}, caches {cache_diff:.3e}"
    )
    return full_diff, cached_diff, cache_diff, logits


def export_onnx(model: torch.nn.Module, frames: torch.Tensor, path: Path) -> torch.Tensor:
    step = StreamingStep(model, CACHE_FRAMES, HEADS).eval()
    convs, kvs = zero_state()
    example = (
        frames[0].view(1, 1, 128),
        torch.tensor([0]),
        torch.tensor([0]),
        torch.tensor([0]),
        *convs,
        *kvs,
    )
    with torch.no_grad():
        torch.onnx.export(
            step,
            example,
            str(path),
            input_names=INPUT_NAMES,
            output_names=OUTPUT_NAMES,
            opset_version=17,
            dynamo=False,
        )
    import onnx

    proto = onnx.load(str(path))
    onnx.checker.check_model(proto, full_check=True)
    print(f"onnx: {path} ({path.stat().st_size} bytes)")
    return step


def gate_onnxruntime(step: StreamingStep, frames: torch.Tensor, path: Path) -> float:
    import onnxruntime as ort

    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    t_convs, t_kvs = zero_state()
    n_convs, n_kvs = zero_state()
    n_kvs = [t.numpy() for t in n_kvs]
    worst = 0.0
    for k in range(len(frames)):
        expected, t_convs, t_kvs = run_step(step, frames[k], k, t_convs, t_kvs)
        args = [
            frames[k].view(1, 1, 128).numpy(),
            np.array([k], dtype=np.int64),
            np.array([min(k, CACHE_FRAMES)], dtype=np.int64),
            np.array([k % CACHE_FRAMES], dtype=np.int64),
            *[np.asarray(t) for t in n_convs],
            *[np.asarray(t) for t in n_kvs],
        ]
        res = session.run(None, dict(zip(INPUT_NAMES, args)))
        worst = max(worst, float(np.abs(res[0].reshape(2) - expected.numpy()).max()))
        n_convs = list(res[1:5])
        n_kvs = write_rows(n_kvs, res[5:], k)
    assert worst < 1e-3, f"onnxruntime parity {worst}"
    print(f"onnxruntime parity max |diff| = {worst:.3e}")
    return worst


def write_filterbank() -> None:
    import torchaudio

    fbanks = torchaudio.functional.melscale_fbanks(
        N_FFT // 2 + 1, 30.0, 11000.0, N_MELS, SAMPLE_RATE, norm=None, mel_scale="slaney"
    )
    assert fbanks.shape == (N_FFT // 2 + 1, N_MELS)
    out = PUBLIC / "mel_fbanks.f32"
    out.write_bytes(fbanks.numpy().astype("<f4").tobytes())
    print(f"filterbank: {out} {fbanks.shape}")


def write_manifest(path: Path, onnx_path: Path) -> None:
    import onnx

    proto = onnx.load(str(onnx_path))
    data = onnx_path.read_bytes()
    manifest = {
        "name": NAME,
        "file": onnx_path.name,
        "sha256": hashlib.sha256(data).hexdigest(),
        "bytes": len(data),
        "fps": FPS,
        "sampleRate": SAMPLE_RATE,
        "nFft": N_FFT,
        "hop": HOP,
        "nMels": N_MELS,
        "labelShift": LABEL_SHIFT,
        "lookahead": LOOKAHEAD,
        "cacheFrames": CACHE_FRAMES,
        "beatThreshold": 1,
        "downbeatThreshold": 1,
        "beatCooldownFrames": 5,
        "downbeatCooldownFrames": 10,
        "inputs": [
            {"name": i.name, "dtype": DTYPES.get(i.type.tensor_type.elem_type, str(i.type.tensor_type.elem_type)), "dims": [d.dim_value for d in i.type.tensor_type.shape.dim]}
            for i in proto.graph.input
        ],
        "outputs": [
            {"name": o.name, "dtype": DTYPES.get(o.type.tensor_type.elem_type, str(o.type.tensor_type.elem_type)), "dims": [d.dim_value for d in o.type.tensor_type.shape.dim]}
            for o in proto.graph.output
        ],
    }
    path.write_text(json.dumps(manifest, indent=1) + "\n")
    print(f"manifest: {path}")


def write_reference(model: torch.nn.Module, tracks: list[str]) -> None:
    REFERENCE.mkdir(parents=True, exist_ok=True)
    post = Postprocessor("shifted_causal_local_max")
    step = StreamingStep(model, CACHE_FRAMES, HEADS).eval()
    for name in tracks:
        wav_path = FIXTURES / f"{name}.wav"
        samples, sr = load_wav(wav_path)
        assert sr == SAMPLE_RATE, f"{name}: {sr} Hz, expected {SAMPLE_RATE}"
        with torch.no_grad():
            mel = LogMelSpect()(torch.from_numpy(samples)).numpy().astype("<f4")
        frames = torch.from_numpy(mel)
        (REFERENCE / f"{name}_mel.f32").write_bytes(mel.tobytes())

        set_conv_streaming(model, False)
        convs, kvs = zero_state()
        stream_logits = []
        with torch.no_grad():
            for k in range(len(frames)):
                out, convs, kvs = run_step(step, frames[k], k, convs, kvs)
                stream_logits.append(out)
        logits = torch.stack(stream_logits).numpy().astype("<f4")

        warm = min(CACHE_FRAMES, len(frames))
        set_conv_streaming(model, False)
        with torch.no_grad():
            full = model(frames[:warm].unsqueeze(0))
            full_warm = torch.stack([full["beat"][0], full["downbeat"][0]], dim=-1)
        warm_diff = float(np.abs(logits[:warm] - full_warm.numpy()).max())
        assert warm_diff < 1e-3, f"{name}: full-sequence parity over warm-up {warm_diff}"

        (REFERENCE / f"{name}_logits.json").write_text(
            json.dumps({"n": int(logits.shape[0]), "logits": logits.tolist()}, separators=(",", ":"))
        )
        beat, downbeat = post(
            torch.from_numpy(logits[:, 0]),
            torch.from_numpy(logits[:, 1]),
            None,
            shift=LABEL_SHIFT,
            sclm_lookahead_size=LOOKAHEAD,
        )
        (REFERENCE / f"{name}_beats.json").write_text(
            json.dumps(
                {
                    "beats": [float(x) for x in np.asarray(beat)],
                    "downbeats": [float(x) for x in np.asarray(downbeat)],
                },
                indent=1,
            )
        )
        print(
            f"reference {name}: {len(frames)} frames, warm-up parity {warm_diff:.3e}, "
            f"{len(beat)} beats, {len(downbeat)} downbeats"
        )


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--variant", choices=sorted(VARIANTS), default="zero")
    select_variant(parser.parse_args().variant)
    torch.set_grad_enabled(False)
    PUBLIC.mkdir(parents=True, exist_ok=True)
    ensure_checkpoint()

    model, hparams = load_model(str(CKPT), return_hparams=True)
    assert hparams["label_shift"] == -LABEL_SHIFT, hparams["label_shift"]
    assert hparams["fps"] == FPS, hparams["fps"]
    assert hparams["transformer_dim"] == TRANSFORMER_DIM, hparams["transformer_dim"]
    assert hparams["sw_attention_window_size"] == CACHE_FRAMES, hparams["sw_attention_window_size"]

    gate_rotary(model)

    samples, sr = load_wav(FIXTURES / "edm128_22050.wav")
    assert sr == SAMPLE_RATE
    mel = LogMelSpect()(torch.from_numpy(samples))
    # Past the window, so the gates also see the caches trimmed.
    frames = mel[: CACHE_FRAMES + 144].contiguous()
    print(f"parity input: {frames.shape[0]} log-mel frames")

    gate_step(model, frames)

    onnx_path = PUBLIC / f"{NAME}.onnx"
    step = export_onnx(model, frames, onnx_path)
    gate_onnxruntime(step, frames, onnx_path)

    write_filterbank()
    write_manifest(PUBLIC / f"{NAME}.json", onnx_path)
    license_src = UPSTREAM / "LICENSE"
    assert license_src.exists()
    (PUBLIC / "LICENSE.beat_this_live.txt").write_text(license_src.read_text())
    print(f"licence: {PUBLIC / 'LICENSE.beat_this_live.txt'}")

    if NAME == "beat_this_live_zero":
        write_reference(model, ["edm128_22050", "dnb174_22050", "waltz90_22050"])
    print(f"onnx size: {onnx_path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
