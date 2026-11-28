"""Serving side of the Whisper-feature detector (see whisper_feats.py / whisper_train.py)."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from .whisper_feats import WSR, WhisperEmbedder, segments


class WhisperDetector:
    HOP_S = 4.0     # sliding segments of 8 s every 4 s: a timeline for the UI, and each segment matches what training saw

    def __init__(self, clf_path: str | Path):
        p = Path(clf_path)
        z = np.load(p, allow_pickle=False)
        self.mean, self.scale, self.coef, self.intercept = z["mean"], z["scale"], z["coef"], float(z["intercept"][0] if z["intercept"].ndim else z["intercept"])
        self.meta = json.loads((p.parent / "meta.json").read_text())
        self.spec = str(self.meta["layer_spec"])
        self.emb = WhisperEmbedder(self.meta["whisper_model"])

    def _pick(self, f: np.ndarray) -> np.ndarray:
        if self.spec == "all":
            return f.reshape(-1)
        if self.spec.startswith("last"):
            return f[-int(self.spec[4:]):].reshape(-1)
        return f[int(self.spec)]

    def p_ai(self, seg16k: np.ndarray) -> float:
        x = (self._pick(self.emb.embed(seg16k)) - self.mean) / self.scale
        return float(1.0 / (1.0 + np.exp(-(x @ self.coef + self.intercept))))

    def predict_segments(self, audio16k: np.ndarray, max_segments: int = 200) -> list[tuple[float, float, float]]:
        n, hop = int(8.0 * WSR), int(self.HOP_S * WSR)
        out: list[tuple[float, float, float]] = []
        starts = list(range(0, max(1, len(audio16k) - n // 2), hop)) or [0]
        for s in starts[:max_segments]:
            chunk = audio16k[s:s + n]
            if len(chunk) < int(1.5 * WSR) and out:
                continue
            if len(chunk) < int(0.5 * WSR) or float(np.max(np.abs(chunk))) < 1e-4:
                continue
            out.append((s / WSR, min(len(audio16k), s + n) / WSR, self.p_ai(chunk)))
        return out


def split_for_training(audio16k: np.ndarray):  # re-exported for tests
    return segments(audio16k)
