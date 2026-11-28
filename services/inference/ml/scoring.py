"""Clip-level scoring identical to what ION's inference service does: mean AI score over sliding windows."""
from __future__ import annotations

import sys
import numpy as np

from . import augment
from .common import DecodeError, decode, predict_p_ai, windows
from .data import Item


def score_clip(model, audio: np.ndarray, bandlimit_hz: float | None = None) -> tuple[float, int]:
    w = windows(audio, bandlimit_hz=bandlimit_hz)
    if not w:
        raise DecodeError("no non-silent audio")
    p = predict_p_ai(model, [m for _, _, m in w])
    return float(p.mean()), len(w)


def score_items(model, items: list[Item], condition: str = "clean", max_seconds: float = 30, seed: int = 0, quiet: bool = False, bandlimit_hz: float | None = None) -> dict:
    y, p, g, paths, nw = [], [], [], [], []
    skipped = 0
    for k, it in enumerate(items):
        try:
            audio = decode(it.path, max_seconds)
            if condition != "clean":
                audio = augment.apply(condition, audio, seed + k)
            s, n = score_clip(model, audio, bandlimit_hz)
        except Exception as e:  # unreadable/silent/too short: report, don't crash a long run
            skipped += 1; print(f"  skip {it.path}: {e}", file=sys.stderr); continue
        y.append(it.label); p.append(s); g.append(it.group); paths.append(it.path); nw.append(n)
        if not quiet and (k + 1) % 25 == 0:
            print(f"  scored {k + 1}/{len(items)} ({condition})", file=sys.stderr)
    return {"y": np.array(y), "p": np.array(p), "groups": np.array(g), "paths": paths, "windows": nw, "skipped": skipped}
