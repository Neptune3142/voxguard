"""Score → probability calibration. Stored as plain JSON numbers (no pickles)."""
from __future__ import annotations

import numpy as np


def _logit(s):
    s = np.clip(np.asarray(s, float), 1e-4, 1 - 1e-4); return np.log(s / (1 - s))


class Calibrator:
    def __init__(self, method: str, params: dict):
        self.method, self.params = method, params

    @classmethod
    def fit(cls, scores, labels, method: str = "auto") -> "Calibrator":
        scores, labels = np.asarray(scores, float), np.asarray(labels, int)
        if len(np.unique(labels)) < 2:
            raise ValueError("calibration needs both human and AI clips")
        if method == "auto":
            method = "platt" if len(labels) < 1000 else "isotonic"   # isotonic overfits small samples
        if method == "platt":
            from sklearn.linear_model import LogisticRegression
            lr = LogisticRegression(C=100.0).fit(_logit(scores).reshape(-1, 1), labels)
            return cls("platt", {"a": float(lr.coef_[0][0]), "b": float(lr.intercept_[0])})
        if method == "isotonic":
            from sklearn.isotonic import IsotonicRegression
            iso = IsotonicRegression(out_of_bounds="clip").fit(scores, labels)
            return cls("isotonic", {"x": iso.X_thresholds_.tolist(), "y": iso.y_thresholds_.tolist(), "eps": 1.0 / (len(labels) + 2)})
        raise ValueError(f"unknown method {method}")

    def predict(self, scores):
        s = np.asarray(scores, float)
        if self.method == "platt":
            return 1 / (1 + np.exp(-(self.params["a"] * _logit(s) + self.params["b"])))
        eps = self.params["eps"]
        return np.clip(np.interp(s, self.params["x"], self.params["y"]), eps, 1 - eps)

    def to_dict(self) -> dict:
        return {"method": self.method, "params": self.params}

    @classmethod
    def from_dict(cls, d: dict) -> "Calibrator":
        return cls(d["method"], d["params"])
