"""Audio degradations that mimic how real-world / microphone audio differs from clean studio files.
Used (a) to measure robustness per condition, (b) to calibrate on realistic audio, (c) as training augmentation."""
from __future__ import annotations

import subprocess

import numpy as np
from scipy import signal

from .common import SR, DecodeError, find_ffmpeg


def add_noise(x: np.ndarray, snr_db: float, rng: np.random.Generator) -> np.ndarray:
    p = float(np.mean(x ** 2)) + 1e-12
    n = rng.standard_normal(len(x)).astype(np.float32)
    return x + n * np.sqrt(p / (10 ** (snr_db / 10)))


def _codec(x: np.ndarray, enc: list[str], fmt: str) -> np.ndarray:
    ff = find_ffmpeg()
    raw = np.asarray(x, dtype=np.float32).tobytes()
    a = subprocess.run([ff, "-nostdin", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "pipe:0", *enc, "-f", fmt, "pipe:1"], input=raw, capture_output=True, timeout=120)
    if a.returncode != 0 or not a.stdout:
        raise DecodeError(f"codec {fmt} unavailable: {a.stderr.decode(errors='ignore')[:150]}")
    b = subprocess.run([ff, "-nostdin", "-v", "error", "-f", fmt, "-i", "pipe:0", "-f", "f32le", "-ar", str(SR), "-ac", "1", "pipe:1"], input=a.stdout, capture_output=True, timeout=120)
    y = np.frombuffer(b.stdout, dtype=np.float32).copy()
    return y[: len(x)] if len(y) >= len(x) else np.pad(y, (0, len(x) - len(y)))


def mp3(x, kbps=64): return _codec(x, ["-c:a", "libmp3lame", "-b:a", f"{kbps}k"], "mp3")
def aac(x, kbps=64): return _codec(x, ["-c:a", "aac", "-b:a", f"{kbps}k"], "adts")
def opus(x, kbps=24): return _codec(x, ["-c:a", "libopus", "-b:a", f"{kbps}k"], "ogg")


def resample_roundtrip(x: np.ndarray, low_sr: int = 8000) -> np.ndarray:
    import librosa
    y = librosa.resample(librosa.resample(x, orig_sr=SR, target_sr=low_sr), orig_sr=low_sr, target_sr=SR)
    return y[: len(x)] if len(y) >= len(x) else np.pad(y, (0, len(x) - len(y)))


def reverb(x: np.ndarray, rt60: float, wet: float, rng: np.random.Generator) -> np.ndarray:
    n = int(rt60 * SR)
    ir = rng.standard_normal(n) * np.exp(-6.9 * np.arange(n) / n)
    ir[0] = 1.0
    ir /= np.sqrt(np.sum(ir ** 2))
    y = signal.fftconvolve(x, ir)[: len(x)].astype(np.float32)
    return (1 - wet) * x + wet * y


def speaker_mic(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Played through a small speaker and re-recorded: band-limit, room reverb, noise, mild clipping."""
    sos = signal.butter(4, [200, 6500], btype="band", fs=SR, output="sos")
    y = signal.sosfilt(sos, x).astype(np.float32)
    y = reverb(y, rt60=rng.uniform(0.15, 0.4), wet=rng.uniform(0.25, 0.5), rng=rng)
    y = add_noise(y, snr_db=rng.uniform(18, 30), rng=rng)
    return np.tanh(1.5 * y / (np.max(np.abs(y)) + 1e-9)).astype(np.float32)


def phone_call(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Narrowband telephony: 300-3400 Hz band, 8 kHz sampling, G.711 mu-law companding, light line noise."""
    sos = signal.butter(4, [300, 3400], btype="band", fs=SR, output="sos")
    y = signal.sosfilt(sos, x).astype(np.float32)
    y = add_noise(y, snr_db=rng.uniform(22, 35), rng=rng)
    ff = find_ffmpeg(); raw = np.asarray(y, dtype=np.float32).tobytes()
    a = subprocess.run([ff, "-nostdin", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "pipe:0", "-ar", "8000", "-c:a", "pcm_mulaw", "-f", "mulaw", "pipe:1"], input=raw, capture_output=True, timeout=120)
    b = subprocess.run([ff, "-nostdin", "-v", "error", "-f", "mulaw", "-ar", "8000", "-ac", "1", "-i", "pipe:0", "-f", "f32le", "-ar", str(SR), "-ac", "1", "pipe:1"], input=a.stdout, capture_output=True, timeout=120)
    if a.returncode != 0 or b.returncode != 0 or not b.stdout:
        raise DecodeError("mu-law codec unavailable")
    z = np.frombuffer(b.stdout, dtype=np.float32).copy()
    return z[: len(x)] if len(z) >= len(x) else np.pad(z, (0, len(x) - len(z)))


CONDITIONS = {
    "clean": lambda x, r: x,
    "mp3_64k": lambda x, r: mp3(x, 64),
    "aac_64k": lambda x, r: aac(x, 64),
    "opus_24k": lambda x, r: opus(x, 24),
    "resample_8k": lambda x, r: resample_roundtrip(x),
    "noise_20db": lambda x, r: add_noise(x, 20, r),
    "noise_10db": lambda x, r: add_noise(x, 10, r),
    "reverb": lambda x, r: reverb(x, 0.3, 0.4, r),
    "speaker_mic": speaker_mic,
    "phone_call": phone_call,
    "call_on_speaker": lambda x, r: speaker_mic(phone_call(x, r), r),   # phone call on speakerphone, picked up by a mic
}
RECOMMENDED = ["clean", "speaker_mic", "mp3_64k", "noise_20db", "phone_call"]


def apply(condition: str, x: np.ndarray, seed: int = 0) -> np.ndarray:
    if condition not in CONDITIONS:
        raise ValueError(f"unknown condition '{condition}' (choose from {', '.join(CONDITIONS)})")
    return CONDITIONS[condition](x, np.random.default_rng(seed)).astype(np.float32)


def random_augment(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Training-time augmentation; cheap transforms preferred, codec round-trips occasionally."""
    c = rng.choice(["speaker_mic", "noise_20db", "noise_10db", "reverb", "resample_8k", "mp3_64k", "opus_24k", "phone_call"], p=[.25, .18, .1, .13, .08, .06, .05, .15])
    y = CONDITIONS[str(c)](x, rng).astype(np.float32)
    return y * np.float32(10 ** (rng.uniform(-6, 6) / 20))
