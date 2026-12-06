"""Faithful re-implementation of Beat This! Live's cached streaming step.

Every piece of state is an explicit tensor: the three frontend convolution caches
and the nine attention KV caches are graph inputs and outputs. The module tree and
numeric paths mirror the upstream checkpoint exactly; the upstream ``forward``
methods are never used, only the loaded layers' weights.

Checkpoint: CPJKU/beat_this_live @ 353065f154b50442b1bddfa5c020a40f0e64c564
"""

from __future__ import annotations

import math

import torch
from torch import nn

CACHE_FRAMES = 256
HEAD_DIM = 32


def rope(t: torch.Tensor, freqs: torch.Tensor, frame_idx: torch.Tensor) -> torch.Tensor:
    """Interleaved-pair rotary embedding, matching rotary_embedding_torch 0.6.4.

    ``rotate_half`` there is ``(d r) -> (d r)`` with ``r = 2``: adjacent pairs are
    rotated, and the angle vector repeats each frequency twice.
    """
    n = t.shape[-2]
    pos = torch.arange(n, dtype=torch.float32, device=t.device) + frame_idx.to(torch.float32)
    ang = pos[:, None] * freqs[None, :]
    cos, sin = ang.cos(), ang.sin()
    t1, t2 = t[..., 0::2], t[..., 1::2]
    return torch.stack((t1 * cos - t2 * sin, t1 * sin + t2 * cos), dim=-1).flatten(-2)


def causal_conv(conv: nn.Conv2d, x: torch.Tensor, cache: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
    cat = torch.cat([cache, x], dim=-1)
    out = conv(cat)[:, :, :, :-2][..., -1:]
    return out, cat[..., -2:]


def rms_norm(x: torch.Tensor, gamma: torch.Tensor) -> torch.Tensor:
    norm = torch.sqrt(torch.sum(x * x, dim=-1, keepdim=True)).clamp_min(1e-12)
    return x / norm * math.sqrt(x.shape[-1]) * gamma


def gelu(x: torch.Tensor) -> torch.Tensor:
    return 0.5 * x * (1.0 + torch.erf(x / math.sqrt(2.0)))


def batch_norm_eval(
    x: torch.Tensor,
    weight: torch.Tensor,
    bias: torch.Tensor,
    running_mean: torch.Tensor,
    running_var: torch.Tensor,
    shape: tuple[int, ...],
) -> torch.Tensor:
    scale = (weight / torch.sqrt(running_var + 1e-5)).reshape(shape)
    shift = (bias - running_mean * weight / torch.sqrt(running_var + 1e-5)).reshape(shape)
    return x * scale + shift


def linear(x: torch.Tensor, layer: nn.Linear) -> torch.Tensor:
    return torch.nn.functional.linear(x, layer.weight, layer.bias)


def attention(
    attn: nn.Module,
    x: torch.Tensor,
    pk: torch.Tensor | None,
    pv: torch.Tensor | None,
    frame_idx: torch.Tensor,
    keep: torch.Tensor | None,
    heads: int,
) -> tuple[torch.Tensor, torch.Tensor | None, torch.Tensor | None]:
    h = rms_norm(x, attn.norm.gamma)
    qkv = linear(h, attn.to_qkv)
    q, k, v = qkv.split(heads * HEAD_DIM, dim=-1)
    b, n = q.shape[0], q.shape[1]
    q = q.view(b, n, heads, HEAD_DIM).transpose(1, 2)
    k = k.view(b, n, heads, HEAD_DIM).transpose(1, 2)
    v = v.view(b, n, heads, HEAD_DIM).transpose(1, 2)
    q = rope(q, attn.rotary_embed.freqs, frame_idx)
    k = rope(k, attn.rotary_embed.freqs, frame_idx)
    if pk is not None:
        k = torch.cat([pk, k], dim=2)[..., -CACHE_FRAMES:, :]
        v = torch.cat([pv, v], dim=2)[..., -CACHE_FRAMES:, :]
        keep = keep.to(k.dtype)
        scores = (q @ k.transpose(-1, -2)) * (HEAD_DIM**-0.5) + keep
    else:
        scores = (q @ k.transpose(-1, -2)) * (HEAD_DIM**-0.5)
    out = torch.softmax(scores, dim=-1) @ v
    out = out.transpose(1, 2).reshape(b, n, heads * HEAD_DIM)
    gates = linear(h, attn.to_gates).sigmoid()
    out = out.view(b, n, heads, HEAD_DIM) * gates[..., None]
    out = out.reshape(b, n, heads * HEAD_DIM)
    return linear(out, attn.to_out[0]), k, v


def feedforward(ff: nn.Module, x: torch.Tensor) -> torch.Tensor:
    h = rms_norm(x, ff.net[0].gamma)
    h = gelu(linear(h, ff.net[1]))
    return linear(h, ff.net[4])


class StreamingStep(nn.Module):
    """One cached model step: mel frame in, [beat sum logit, downbeat logit] out."""

    def __init__(self, model: nn.Module):
        super().__init__()
        self.model = model

    def forward(
        self,
        spect: torch.Tensor,  # [1, 1, 128]
        frame_idx: torch.Tensor,  # [1] int64
        cache_len: torch.Tensor,  # [1] int64
        conv_stem: torch.Tensor,
        conv_0: torch.Tensor,
        conv_1: torch.Tensor,
        conv_2: torch.Tensor,
        k0: torch.Tensor,
        v0: torch.Tensor,
        k1: torch.Tensor,
        v1: torch.Tensor,
        k2: torch.Tensor,
        v2: torch.Tensor,
        k3: torch.Tensor,
        v3: torch.Tensor,
        k4: torch.Tensor,
        v4: torch.Tensor,
        k5: torch.Tensor,
        v5: torch.Tensor,
        k6: torch.Tensor,
        v6: torch.Tensor,
        k7: torch.Tensor,
        v7: torch.Tensor,
        k8: torch.Tensor,
        v8: torch.Tensor,
    ):
        model = self.model
        frontend = model.frontend
        stem = frontend.stem

        w = torch.arange(CACHE_FRAMES, dtype=torch.float32, device=spect.device)
        valid_from = CACHE_FRAMES - 1 - cache_len
        keep = torch.where(w >= valid_from, 0.0, -1e9).view(1, 1, 1, CACHE_FRAMES)

        x = spect.permute(0, 2, 1)  # b t f -> b f t
        x = batch_norm_eval(
            x,
            stem.bn1d.weight,
            stem.bn1d.bias,
            stem.bn1d.running_mean,
            stem.bn1d.running_var,
            (1, -1, 1),
        )
        x = x.unsqueeze(1)  # b f t -> b 1 f t
        x, conv_stem = causal_conv(stem.conv2d.conv, x, conv_stem)
        x = batch_norm_eval(
            x,
            stem.bn2d.weight,
            stem.bn2d.bias,
            stem.bn2d.running_mean,
            stem.bn2d.running_var,
            (1, -1, 1, 1),
        )
        x = gelu(x)

        convs = [conv_0, conv_1, conv_2]
        pks = [k0, k1, k2]
        pvs = [v0, v1, v2]
        out_kv = []
        for i, block in enumerate(frontend.blocks):
            c = x.shape[1]
            # frequency-directed partial transformer: (b t) f c
            xt = x[:, :, :, 0].permute(0, 2, 1)
            heads = c // HEAD_DIM
            o, _, _ = attention(block.partial.attnF, xt, None, None, frame_idx, None, heads)
            xt = xt + o
            xt = xt + feedforward(block.partial.ffF, xt)
            # time-directed partial transformer: (b f) t c
            xt2 = xt.squeeze(0).unsqueeze(1)  # (f, 1, c)
            o, k, v = attention(block.partial.attnT, xt2, pks[i], pvs[i], frame_idx, keep, heads)
            xt2 = xt2 + o
            xt2 = xt2 + feedforward(block.partial.ffT, xt2)
            out_kv.extend([k, v])
            x = xt2.squeeze(1).unsqueeze(0).permute(0, 2, 1).unsqueeze(-1)  # b c f t
            x, convs[i] = causal_conv(block.conv2d.conv, x, convs[i])
            x = batch_norm_eval(
                x,
                block.norm.weight,
                block.norm.bias,
                block.norm.running_mean,
                block.norm.running_var,
                (1, -1, 1, 1),
            )
            x = gelu(x)

        x = x.permute(0, 3, 1, 2).reshape(1, 1, -1)  # b c f t -> b t (c f)
        x = linear(x, frontend.linear)

        trans = model.transformer_blocks
        pks_t = [k3, k4, k5, k6, k7, k8]
        pvs_t = [v3, v4, v5, v6, v7, v8]
        for i, (attn, ff) in enumerate(trans.layers):
            o, k, v = attention(attn, x, pks_t[i], pvs_t[i], frame_idx, keep, 4)
            x = x + o
            out_kv.extend([k, v])
            x = x + feedforward(ff, x)
        x = rms_norm(x, trans.norm.gamma)

        hd = linear(x, model.task_heads.beat_downbeat_lin)
        logits = torch.stack([hd[..., 0] + hd[..., 1], hd[..., 1]], dim=-1)
        return (logits, conv_stem, convs[0], convs[1], convs[2], *out_kv)
