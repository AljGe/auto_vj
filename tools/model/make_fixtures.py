"""Synthetic beat-tracking fixtures with exact ground truth.

Each track is rendered twice (22050 Hz and 48000 Hz) from the same event list.
numpy only; WAV via the wave module, 16-bit mono.
"""

import json
import math
import wave
from pathlib import Path

import numpy as np

SR_LIST = (22050, 48000)
HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "fixtures"


# --------------------------------------------------------------------------- dsp


def fft_filter(x: np.ndarray, h: np.ndarray) -> np.ndarray:
    n = len(x) + len(h) - 1
    nfft = 1 << (n - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(h, nfft), nfft)[: len(x)]


def one_pole_lp(x: np.ndarray, fc: float, sr: int) -> np.ndarray:
    a = 1.0 - math.exp(-2.0 * math.pi * fc / sr)
    b = 1.0 - a
    if b <= 0.0:
        return x.copy()
    jmax = int(math.ceil(math.log(1e-9) / math.log(b)))
    jmax = min(max(jmax, 4), len(x))
    h = a * b ** np.arange(jmax)
    return fft_filter(x, h)


def one_pole_hp(x: np.ndarray, fc: float, sr: int) -> np.ndarray:
    return x - one_pole_lp(x, fc, sr)


def tv_lowpass(x: np.ndarray, fc_start: float, fc_end: float, sr: int, block: int = 2048) -> np.ndarray:
    """Time-varying one-pole lowpass, constant per block, carried across blocks."""
    n = len(x)
    out = np.zeros(n)
    carry = 0.0
    blocks = (n + block - 1) // block
    for bi in range(blocks):
        i = bi * block
        m = min(block, n - i)
        frac = bi / max(1, blocks - 1)
        fc = fc_start * (fc_end / fc_start) ** frac
        a = 1.0 - math.exp(-2.0 * math.pi * fc / sr)
        b = 1.0 - a
        xb = x[i : i + m]
        conv = fft_filter(xb, a * b ** np.arange(m))[:m]
        out[i : i + m] = conv + carry * b ** np.arange(1, m + 1)
        carry = out[i + m - 1]
    return out


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x))) if len(x) else 0.0)


# -------------------------------------------------------------------- instruments


def instrument(name: str, sr: int, amp: float, rng: np.random.Generator, **kw) -> np.ndarray:
    if name == "kick":
        n = int(0.5 * sr)
        t = np.arange(n) / sr
        f = 45.0 + 105.0 * np.exp(-t / 0.03)
        phase = 2.0 * np.pi * np.cumsum(f) / sr
        env = np.exp(-t / 0.09)
        click = 0.4 * np.exp(-t / 0.002) * rng.standard_normal(n)
        return amp * (np.sin(phase) * env + click)

    if name == "snare":
        n = int(0.3 * sr)
        t = np.arange(n) / sr
        noise = rng.standard_normal(n)
        band = one_pole_lp(noise, 6000, sr) - one_pole_lp(noise, 300, sr)
        env = np.exp(-t / 0.06)
        tone = 0.5 * np.sin(2.0 * np.pi * 185.0 * t) * env
        return amp * (band * env + tone)

    if name == "hat":
        decay = float(kw.get("decay", 0.012))
        n = int(max(0.06, 8 * decay) * sr)
        t = np.arange(n) / sr
        noise = one_pole_hp(rng.standard_normal(n), 7000, sr)
        return amp * noise * np.exp(-t / decay)

    if name == "bass":
        freq = float(kw.get("freq", 55.0))
        dur = float(kw.get("dur", 0.22))
        n = int(dur * sr)
        t = np.arange(n) / sr
        env = np.minimum(t / 0.005, 1.0) * np.exp(-t / (0.7 * dur))
        return amp * (np.sin(2 * np.pi * freq * t) + 0.3 * np.sin(4 * np.pi * freq * t)) * env

    if name == "pad":
        dur = float(kw["dur"])
        notes = kw["notes"]
        n = int(dur * sr)
        t = np.arange(n) / sr
        attack = 0.4
        release = 0.6
        env = np.minimum(t / attack, 1.0)
        rel_start = max(0.0, dur - release)
        env *= np.clip((dur - t) / release, 0.0, 1.0)
        if rel_start > 0:
            env *= (t <= dur).astype(float)
        out = np.zeros(n)
        per_sine = amp / (2.0 * len(notes))
        for note in notes:
            for det in (-0.4, 0.4):
                out += per_sine * np.sin(2 * np.pi * (note + det) * t)
        return out * env

    if name == "riser":
        dur = float(kw["dur"])
        n = int(dur * sr)
        t = np.arange(n) / sr
        noise = tv_lowpass(rng.standard_normal(n), 200.0, 8000.0, sr)
        f = 200.0 * (2000.0 / 200.0) ** (t / dur)
        phase = 2.0 * np.pi * np.cumsum(f) / sr
        rise = np.clip(t / dur, 0.0, 1.0)
        return amp * rise * (noise / max(1e-9, rms(noise)) * 0.6 + 0.5 * np.sin(phase))

    if name == "crash":
        n = int(0.9 * sr)
        t = np.arange(n) / sr
        noise = one_pole_hp(rng.standard_normal(n), 5000, sr)
        return amp * noise * np.exp(-t / 0.4)

    if name == "lead":
        freq = float(kw.get("freq", 440.0))
        dur = float(kw.get("dur", 0.25))
        n = int(dur * sr)
        t = np.arange(n) / sr
        out = np.zeros(n)
        for h in range(1, 7):
            out += np.sin(2 * np.pi * h * freq * t) / h
        return amp * out * np.exp(-t / 0.15)

    raise ValueError(name)


# ------------------------------------------------------------------------- tracks


def mulberry_seed(sr: int, seed: int) -> np.random.Generator:
    return np.random.default_rng(seed)


class Renderer:
    def __init__(self, sr: int, dur: float, seed: int):
        self.sr = sr
        self.buf = np.zeros(int(dur * sr) + 1)
        self.rng = mulberry_seed(sr, seed)

    def add(self, name: str, t: float, amp: float, humanize: bool = True, **kw) -> None:
        if humanize:
            t += float(self.rng.normal(0.0, 0.004))
            amp *= float(np.clip(1.0 + 0.15 * self.rng.normal(0.0, 1.0), 0.7, 1.3))
        x = instrument(name, self.sr, amp, self.rng, **kw)
        i = int(round(t * self.sr))
        if i < 0:
            x = x[-i:]
            i = 0
        end = min(len(self.buf), i + len(x))
        if end > i:
            self.buf[i:end] += x[: end - i]

    def finish(self) -> np.ndarray:
        y = np.tanh(self.buf)
        peak = float(np.max(np.abs(y))) if len(y) else 0.0
        if peak > 0:
            y *= 0.89 / peak
        return y


def beat_sec(bpm: float) -> float:
    return 60.0 / bpm


def render_edm(sr: int) -> tuple[np.ndarray, dict]:
    bpm, meter = 128.0, 4
    bar = meter * beat_sec(bpm)
    bars = 34
    r = Renderer(sr, bars * bar + 1.0, seed=1001 + sr)
    ev = []
    # GROOVE bars 0-8
    for b in range(0, 8):
        for k in range(meter):
            t = b * bar + k * beat_sec(bpm)
            ev.append(("kick", t, 0.9, False, {}))
            ev.append(("hat", t + beat_sec(bpm) / 2, 0.35, False, {"decay": 0.12}))
            ev.append(("bass", t + beat_sec(bpm) / 2, 0.35, False, {"freq": 55.0, "dur": 0.2}))
            if b >= 4 and k in (1, 3):
                ev.append(("snare", t, 0.4, False, {}))
    ev.append(("pad", 0.0, 0.12, False, {"dur": 8 * bar, "notes": [220.0, 261.63, 329.63]}))
    # AMBIENT bars 8-16, about 7 dB below the groove
    ambient_gain = 10 ** (-7 / 20)
    ev.append(("pad", 8 * bar, 0.7 * ambient_gain, False, {"dur": 8 * bar, "notes": [174.61, 220.0, 261.63]}))
    for b in (8, 10, 12, 14):
        ev.append(("lead", b * bar, 0.4 * ambient_gain, True, {"freq": 440.0, "dur": 0.5}))
    # quiet beat markers so the tracker keeps a pulse through the beatless pad
    for b in range(8, 16):
        for k in range(meter):
            ev.append(("hat", b * bar + k * beat_sec(bpm), 0.12 * ambient_gain, False, {"decay": 0.012}))
    # BUILDUP bars 16-24: starts 1 dB above the breakdown, crescendos by 6 dB
    base = ambient_gain * 10 ** (4 / 20)
    for rb in range(8):
        b = 16 + rb
        frac = rb / 8.0
        gain = base * 10 ** (6 * frac / 20)
        for k in range(meter):
            t = b * bar + k * beat_sec(bpm)
            ev.append(("kick", t, 1.0 * gain, False, {}))
        # snare roll density: 8ths, 16ths, 16ths + 32nd ghosts, 32nds
        if rb in (0, 1):
            div = 2
        elif rb in (2, 3):
            div = 4
        elif rb in (4, 5):
            div = 4
        else:
            div = 8
        step = beat_sec(bpm) / div
        for i in range(meter * div):
            amp = 0.14 * gain
            if rb in (4, 5) and i % 2 == 1:
                amp *= 0.5  # alternating 32nd ghosts
            ev.append(("snare", b * bar + i * step, amp, False, {}))
    ev.append(("riser", 18 * bar, 0.15, False, {"dur": 6 * bar}))
    # DROP bars 24-34: groove level + 3 dB, no pad
    drop_gain = 10 ** (3 / 20)
    for b in range(24, 34):
        t0 = b * bar
        for k in range(meter):
            t = t0 + k * beat_sec(bpm)
            ev.append(("kick", t, 0.9 * drop_gain, False, {}))
            ev.append(("hat", t, 0.2 * drop_gain, False, {"decay": 0.012}))
            ev.append(("hat", t + beat_sec(bpm) / 4, 0.15 * drop_gain, False, {"decay": 0.012}))
            ev.append(("hat", t + beat_sec(bpm) / 2, 0.2 * drop_gain, False, {"decay": 0.012}))
            ev.append(("hat", t + 3 * beat_sec(bpm) / 4, 0.15 * drop_gain, False, {"decay": 0.012}))
        ev.append(("crash", t0, 0.5, False, {}))
        ev.append(("bass", t0, 0.35 * drop_gain, False, {"freq": 55.0, "dur": bar}))  # sustained sub
        ev.append(("lead", t0, 0.3, True, {"freq": 440.0, "dur": 0.2}))
        ev.append(("lead", t0 + 1.5 * beat_sec(bpm), 0.3, True, {"freq": 440.0, "dur": 0.2}))
        ev.append(("lead", t0 + 3.5 * beat_sec(bpm), 0.3, True, {"freq": 440.0, "dur": 0.2}))
    # last 2 beats of bar 23 are silent except the riser
    silence = 23 * bar + 2 * beat_sec(bpm)
    ev = [e for e in ev if not (e[0] != "riser" and silence - 1e-9 <= e[1] < 24 * bar)]
    for name, t, amp, hum, kw in ev:
        r.add(name, t, amp, humanize=hum, **kw)

    beats = []
    downbeats = []
    for b in range(bars):
        downbeats.append(round(b * bar, 6))
        for k in range(meter):
            beats.append(round(b * bar + k * beat_sec(bpm), 6))
    truth = {
        "bpm": bpm,
        "meter": meter,
        "beats": beats,
        "downbeats": downbeats,
        "sections": {"GROOVE": [0, 8], "AMBIENT": [8, 16], "BUILDUP": [16, 24], "DROP": [24, 34]},
    }
    return r.finish(), truth


def render_dnb(sr: int) -> tuple[np.ndarray, dict]:
    bpm, meter = 174.0, 4
    beat = beat_sec(bpm)
    bar = meter * beat
    bars = 19
    r = Renderer(sr, bars * bar + 1.0, seed=2002 + sr)
    for b in range(bars):
        t0 = b * bar
        if b == 0:
            # one bar of straight four-on-the-floor so the tracker and clock settle
            ev = [("kick", t0 + k * beat, 1.0, {}) for k in range(meter)]
            ev += [("snare", t0 + beat, 0.7, {}), ("snare", t0 + 3 * beat, 0.7, {})]
        else:
            ev = [
                ("kick", t0, 1.0, {}),
                ("kick", t0 + 2.75 * beat, 0.9, {}),
                ("snare", t0 + beat, 0.7, {}),
                ("snare", t0 + 3 * beat, 0.7, {}),
                ("bass", t0, 0.5, {"freq": 55.0, "dur": bar}),
            ]
        for i in range(meter * 4):
            ev.append(("hat", t0 + i * beat / 4, 0.22, {"decay": 0.012}))
        for name, t, amp, kw in ev:
            r.add(name, t, amp, humanize=True, **kw)
    beats, downbeats = [], []
    for b in range(bars):
        downbeats.append(round(b * bar, 6))
        for k in range(meter):
            beats.append(round(b * bar + k * beat, 6))
    truth = {
        "bpm": bpm,
        "meter": meter,
        "beats": beats,
        "downbeats": downbeats,
        "sections": {"GROOVE": [0, bars]},
    }
    return r.finish(), truth


def render_waltz(sr: int) -> tuple[np.ndarray, dict]:
    bpm, meter = 90.0, 3
    beat = beat_sec(bpm)
    bar = meter * beat
    bars = 12
    r = Renderer(sr, bars * bar + 1.0, seed=3003 + sr)
    for b in range(bars):
        t0 = b * bar
        r.add("kick", t0, 0.9, humanize=True)
        r.add("bass", t0, 0.45, humanize=True, freq=55.0, dur=0.35)
        for k in range(meter):
            r.add("hat", t0 + k * beat, 0.2, humanize=True, decay=0.012)
        for k in (1, 2):
            for note in (261.63, 329.63, 392.0):
                r.add("lead", t0 + k * beat, 0.18, humanize=True, freq=note, dur=0.45)
    beats, downbeats = [], []
    for b in range(bars):
        downbeats.append(round(b * bar, 6))
        for k in range(meter):
            beats.append(round(b * bar + k * beat, 6))
    truth = {
        "bpm": bpm,
        "meter": meter,
        "beats": beats,
        "downbeats": downbeats,
        "sections": {"GROOVE": [0, bars]},
    }
    return r.finish(), truth


def write_wav(path: Path, x: np.ndarray, sr: int) -> None:
    pcm = (np.clip(x, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    truth_all = {}
    for track, fn in (("edm128", render_edm), ("dnb174", render_dnb), ("waltz90", render_waltz)):
        truths = None
        for sr in SR_LIST:
            audio, truth = fn(sr)
            write_wav(OUT / f"{track}_{sr}.wav", audio, sr)
            if truths is None:
                truths = truth
            print(f"{track}_{sr}: {len(audio) / sr:.3f}s peak {np.max(np.abs(audio)):.3f}")
        truth_all[track] = truths
    with open(OUT / "truth.json", "w") as f:
        json.dump(truth_all, f, indent=1)
    print("wrote", OUT / "truth.json")


if __name__ == "__main__":
    main()
