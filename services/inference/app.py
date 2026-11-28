"""ION inference service: wraps locally runnable pretrained audio-authenticity models.

Adapter registry pattern: each adapter reports its own availability honestly.
Registered: `keras-mel-cnn` (the CNN from ./deepfake-audio-detector, or a fine-tuned model via ION_KERAS_MODEL).

Calibration: if calibration/current.json exists, is `validated`, and was fitted for THE EXACT model file loaded
(SHA-256 match), raw AI scores are mapped to calibrated probabilities. Otherwise the model is reported uncalibrated.
"""
import json
import os
import tempfile
import time
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import numpy as np
from fastapi import FastAPI, File, Header, HTTPException, UploadFile

from ml.calibration import Calibrator
from ml.common import _active_model, INFERENCE_DIR, load_model, model_meta, predict_p_ai, sha256_file, windows, SR
import librosa

CAL_PATH = Path(os.environ.get("ION_CALIBRATION", INFERENCE_DIR / "calibration" / "current.json"))
SERVICE_TOKEN = os.environ.get("ION_INFERENCE_TOKEN", "")
MAX_BYTES = 200 * 1024 * 1024


def load_calibration(path: Path, model_sha: str):
    """Returns (Calibrator|None, info dict|None). Unvalidated or mismatched calibrations are NOT applied."""
    if not path.exists():
        return None, None
    try:
        d = json.loads(path.read_text())
    except Exception as e:
        return None, {"applied": False, "problem": f"unreadable calibration file: {e}"}
    info = {"method": d["calibrator"]["method"], "created": d.get("created"), "validated": bool(d.get("validated")), "reasons": d.get("reasons", []),
            "n_calib": d.get("split", {}).get("calib"), "n_test": d.get("split", {}).get("test"), "conditions": d.get("conditions"),
            "test_auc": d.get("metrics", {}).get("test_raw", {}).get("auc"), "test_ece": d.get("metrics", {}).get("test_calibrated", {}).get("ece"), "applied": False}
    if d.get("model", {}).get("sha256") != model_sha:
        info["problem"] = "calibration was made for a different model file; ignored"
    elif not d.get("validated"):
        info["problem"] = "calibration did not pass validation; ignored"
    else:
        info["applied"] = True
        return Calibrator.from_dict(d["calibrator"]), info
    return None, info


class KerasMelCnn:
    id = "keras-mel-cnn"
    name = "Deepfake Audio Detector (Mel-spectrogram CNN)"
    base_version = "model-1 (2023)"
    version = base_version
    base_notes = (
        "Pretrained CNN on 91-band mel spectrograms of ~3.5 s windows, trained on ASVspoof 2019 LA (studio-clean speech, "
        "a handful of 2019-era synthesis systems). Reliability on other generators, codecs, microphones or noisy video audio is unvalidated."
    )

    def __init__(self):
        self.model = None
        self.error = None
        self.calibrator = None
        self.cal_info = None
        self.model_path = _active_model()
        self.bandlimit_hz = model_meta(self.model_path).get("bandlimit_hz")

    def load(self):
        if self.model is not None or self.error:
            return
        try:
            self.model = load_model(self.model_path)
            if self.model_path.parent.name.startswith("run-"):
                self.version = f"fine-tuned ({self.model_path.parent.name})"
            self.model_sha = sha256_file(self.model_path)
            self.calibrator, self.cal_info = load_calibration(CAL_PATH, self.model_sha)
        except Exception as e:  # report, never fake
            self.error = f"{type(e).__name__}: {e}"

    def reload_model(self):
        """Hot-swap to whatever models/active.json (or ION_KERAS_MODEL) now points at, including its preprocessing and calibration."""
        self.model = None; self.error = None; self.calibrator = None; self.cal_info = None; self.version = self.base_version
        self.model_path = _active_model(); self.bandlimit_hz = model_meta(self.model_path).get("bandlimit_hz")
        self.load()

    def reload_calibration(self):
        self.load()
        if self.model is not None:
            self.calibrator, self.cal_info = load_calibration(CAL_PATH, self.model_sha)

    @property
    def calibrated(self):
        return self.calibrator is not None

    def status(self):
        self.load()
        notes = self.base_notes + (" Output is a softmax score." if not self.calibrated else " Scores are mapped to probabilities by a calibrator validated on held-out groups; valid for audio similar to the calibration data only.")
        return {"id": self.id, "name": self.name, "version": self.version, "available": self.model is not None, "calibrated": self.calibrated,
                "calibration": self.cal_info, "error": self.error, "notes": notes}

    def predict(self, wav_path: str):
        self.load()
        if self.model is None:
            raise RuntimeError(self.error or "model unavailable")
        audio, _ = librosa.load(wav_path, sr=SR, mono=True)
        if len(audio) < SR:
            raise ValueError("audio shorter than 1 second")
        w = windows(audio, bandlimit_hz=self.bandlimit_hz)
        if not w:
            raise ValueError("no non-silent audio windows to analyse")
        p_ai = predict_p_ai(self.model, [m for _, _, m in w])
        segs = [{"start": round(a, 2), "end": round(b, 2), "p_ai": float(p), "p_human": float(1 - p)} for (a, b, _), p in zip(w, p_ai)]
        mean = float(p_ai.mean())
        return {
            "model": self.status(), "windows": len(segs), "p_ai_mean": mean, "p_ai_max": float(p_ai.max()), "p_ai_median": float(np.median(p_ai)),
            "p_ai_mean_calibrated": float(self.calibrator.predict([mean])[0]) if self.calibrated else None, "segments": segs,
        }


ADAPTERS = {a.id: a for a in [KerasMelCnn()]}
app = FastAPI(title="ION Inference Service", version="1.1.0")


def check_token(token: str | None):
    if SERVICE_TOKEN and token != SERVICE_TOKEN:
        raise HTTPException(401, "invalid service token")


@app.get("/health")
def health():
    return {"ok": True, "adapters": [a.status() for a in ADAPTERS.values()]}


@app.post("/v1/reload-model")
def reload_model(x_ion_token: str | None = Header(None)):
    check_token(x_ion_token)
    for a in ADAPTERS.values():
        a.reload_model()
    return {"ok": True, "adapters": [a.status() for a in ADAPTERS.values()]}


@app.post("/v1/reload-calibration")
def reload_calibration(x_ion_token: str | None = Header(None)):
    check_token(x_ion_token)
    for a in ADAPTERS.values():
        a.reload_calibration()
    return {"ok": True, "adapters": [a.status() for a in ADAPTERS.values()]}


@app.post("/v1/predict")
async def predict(file: UploadFile = File(...), model: str = "keras-mel-cnn", x_ion_token: str | None = Header(None)):
    check_token(x_ion_token)
    adapter = ADAPTERS.get(model)
    if not adapter:
        raise HTTPException(404, f"unknown model '{model}'")
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "file too large")
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=True) as tmp:
        tmp.write(data)
        tmp.flush()
        t = time.time()
        try:
            out = adapter.predict(tmp.name)
        except RuntimeError as e:
            raise HTTPException(503, str(e))
        except ValueError as e:
            raise HTTPException(422, str(e))
        out["inference_ms"] = int((time.time() - t) * 1000)
        return out
