"""Whisper-encoder features for AI-voice detection (shared by training AND serving so they are byte-identical).

Why: OpenAI Whisper's encoder was trained on ~680k hours of real speech. Its internal representations separate natural
speech from synthetic speech far better than a small CNN trained on a few hundred clips can. We keep Whisper frozen,
mean+std-pool every encoder layer over the real (non-padding) frames, and train a small linear classifier on top.

Whisper only sees up to 8 kHz (16 kHz sampling), so it cannot use high-frequency codec/bandwidth shortcuts.
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

WSR = 16000
FRAME = 320            # samples per Whisper encoder frame (20 ms at 16 kHz)
SEG_SECONDS = 8.0
MIN_SEG_SECONDS = 2.0


def to_16k(x: np.ndarray, sr: int) -> np.ndarray:
    if sr == WSR:
        return x.astype(np.float32)
    g = math.gcd(sr, WSR)
    return resample_poly(x, WSR // g, sr // g).astype(np.float32)


def segments(audio16k: np.ndarray, max_segments: int | None = None, seg_s: float = SEG_SECONDS) -> list[np.ndarray]:
    """Non-overlapping segments of <= seg_s seconds; tiny tails and digital silence are skipped.
    With max_segments, segments are picked evenly across the clip (training) instead of taking the first ones."""
    n = int(seg_s * WSR)
    out = []
    for s in range(0, max(1, len(audio16k)), n):
        c = audio16k[s:s + n]
        if len(c) < MIN_SEG_SECONDS * WSR and out:
            continue
        if len(c) < int(0.5 * WSR) or float(np.max(np.abs(c))) < 1e-4:
            continue
        out.append(c)
    if max_segments and len(out) > max_segments:
        idx = np.linspace(0, len(out) - 1, max_segments).round().astype(int)
        out = [out[i] for i in idx]
    return out


class WhisperEmbedder:
    """Frozen Whisper encoder → array [layers, 2*dim] (mean and std over valid frames, per layer)."""

    def __init__(self, name: str = "base", device: str = "cpu"):
        import torch
        import whisper
        self.torch, self.whisper = torch, whisper
        self.name, self.device = name, device
        self.model = whisper.load_model(name, device=device).eval()
        self.n_mels = self.model.dims.n_mels
        self.dim = self.model.dims.n_audio_state
        self.layers = self.model.dims.n_audio_layer
        self._acts: list = []
        for blk in self.model.encoder.blocks:
            blk.register_forward_hook(lambda _m, _i, out: self._acts.append(out))

    def embed(self, seg: np.ndarray) -> np.ndarray:
        torch = self.torch
        valid = max(2, min(1500, math.ceil(len(seg) / FRAME)))
        x = self.whisper.pad_or_trim(torch.from_numpy(np.ascontiguousarray(seg, dtype=np.float32)))
        mel = self.whisper.log_mel_spectrogram(x, n_mels=self.n_mels).to(self.device)[None]
        self._acts.clear()
        with torch.no_grad():
            self.model.encoder(mel)
        feats = []
        for a in self._acts:
            v = a[0, :valid]                       # drop padding frames
            feats.append(torch.cat([v.mean(0), v.std(0)]).cpu().numpy())
        return np.stack(feats).astype(np.float32)  # [layers, 2*dim]


def default_cache_dir() -> Path:
    return Path(__file__).resolve().parents[1] / ".feature_cache"
