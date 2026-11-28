"""Shared audio + model code for serving AND training, so both use byte-identical preprocessing.

Preprocessing matches the original notebook (deepfake-audio-detector/model/model-1.ipynb):
22.05 kHz mono → 91-band mel → power_to_db(ref=max) → pad/crop to 150 frames (≈3.48 s).
Model output order: index 0 = AI (spoof), index 1 = human (bonafide).
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np

SR = 22050
N_MELS = 91
FRAMES = 150
HOP = 512
WIN = FRAMES * HOP
AI_IDX, HUMAN_IDX = 0, 1
AUDIO_EXT = {".wav", ".aiff", ".aif", ".flac", ".mp3", ".m4a", ".ogg", ".opus", ".aac", ".mp4", ".webm"}
INFERENCE_DIR = Path(__file__).resolve().parents[1]
SHIPPED_MODEL = INFERENCE_DIR.parents[2] / "deepfake-audio-detector" / "model" / "model-1.keras"


def _active_model() -> Path:
    """ION_KERAS_MODEL wins; else models/active.json {"path": …} (written by `ml.activate`); else the shipped model."""
    env = os.environ.get("ION_KERAS_MODEL")
    if env:
        return Path(env)
    f = INFERENCE_DIR / "models" / "active.json"
    if f.exists():
        try:
            p = Path(json.loads(f.read_text())["path"])
            if p.exists():
                return p
        except Exception:
            pass
    return SHIPPED_MODEL


DEFAULT_MODEL = _active_model()


class DecodeError(RuntimeError):
    pass


def find_ffmpeg() -> str:
    env = os.environ.get("ION_FFMPEG")
    if env:
        return env
    bundled = INFERENCE_DIR.parents[1] / "node_modules" / "ffmpeg-static" / "ffmpeg"  # installed by `npm install`
    if bundled.exists():
        return str(bundled)
    found = shutil.which("ffmpeg")
    if not found:
        raise DecodeError("ffmpeg not found: run `npm install` in ion/ or set ION_FFMPEG")
    return found


def decode(path: str | Path, max_seconds: float | None = None) -> np.ndarray:
    """Decode any supported file to float32 mono @ SR using ffmpeg (argv list, local files only)."""
    cmd = [find_ffmpeg(), "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-i", str(path), "-vn", "-ac", "1", "-ar", str(SR)]
    if max_seconds:
        cmd += ["-t", str(max_seconds)]
    r = subprocess.run(cmd + ["-f", "f32le", "pipe:1"], capture_output=True, timeout=180)
    if r.returncode != 0 or not r.stdout:
        raise DecodeError(f"cannot decode {path}: {r.stderr.decode(errors='ignore')[:200]}")
    return np.frombuffer(r.stdout, dtype=np.float32).copy()


def mel_window(chunk: np.ndarray) -> np.ndarray:
    import librosa
    m = librosa.feature.melspectrogram(y=chunk, sr=SR, n_mels=N_MELS)
    m = librosa.power_to_db(m, ref=np.max)
    if m.shape[1] < FRAMES:
        m = np.pad(m, ((0, 0), (0, FRAMES - m.shape[1])), mode="constant")
    return m[:, :FRAMES].astype(np.float32)


def bandlimit(audio: np.ndarray, hz: float) -> np.ndarray:
    """Zero-phase low-pass. Used so no class can be told apart by bandwidth alone (e.g. 16 kHz corpora vs full-band mics)."""
    from scipy import signal
    sos = signal.butter(8, hz, btype="low", fs=SR, output="sos")
    return signal.sosfiltfilt(sos, audio).astype(np.float32)


def model_meta(path: str | Path) -> dict:
    """Preprocessing a model expects, stored next to it as meta.json (the shipped model has none → defaults)."""
    f = Path(path).parent / "meta.json"
    if Path(path).name != "model-1.keras" and f.exists():
        try:
            return json.loads(f.read_text())
        except Exception:
            return {}
    return {}


def windows(audio: np.ndarray, max_windows: int = 400, bandlimit_hz: float | None = None):
    """Sliding 50%-overlap windows over the whole clip, skipping tiny tails and digital silence."""
    if bandlimit_hz:
        audio = bandlimit(audio, bandlimit_hz)
    out = []
    for s in list(range(0, max(1, len(audio) - WIN // 2), WIN // 2))[:max_windows]:
        chunk = audio[s:s + WIN]
        if len(chunk) < SR or np.max(np.abs(chunk)) < 1e-4:
            continue
        out.append((s / SR, min(len(audio), s + WIN) / SR, mel_window(chunk)))
    return out


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def load_model(path: str | Path):
    """Load a Keras model. The shipped model-1.keras is legacy HDF5 despite its extension; Keras 3 dispatches on suffix."""
    os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
    import tensorflow as tf
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"model file not found: {p}")
    load = p
    if p.suffix == ".keras":
        with open(p, "rb") as fh:
            if fh.read(8).startswith(b"\x89HDF"):
                load = Path(tempfile.mkdtemp(prefix="ion-model-")) / "model.h5"
                load.symlink_to(p.resolve())
    return tf.keras.models.load_model(str(load), compile=False)


def predict_p_ai(model, mels) -> np.ndarray:
    x = np.asarray(mels, dtype=np.float32)[..., np.newaxis]
    return np.asarray(model.predict(x, verbose=0, batch_size=64))[:, AI_IDX].astype(np.float64)


def build_model():
    """Same architecture as the notebook (for --from-scratch training)."""
    import tensorflow as tf
    L = tf.keras.layers
    i = L.Input(shape=(N_MELS, FRAMES, 1))
    x = L.MaxPooling2D((2, 2))(L.Conv2D(32, (3, 3), activation="relu")(i))
    x = L.MaxPooling2D((2, 2))(L.Conv2D(64, (3, 3), activation="relu")(x))
    x = L.Dropout(0.5)(L.Dense(128, activation="relu")(L.Flatten()(x)))
    return tf.keras.Model(i, L.Dense(2, activation="softmax")(x))
