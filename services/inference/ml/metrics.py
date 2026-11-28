from __future__ import annotations

import numpy as np
from sklearn.metrics import roc_auc_score, roc_curve


def _both(y):
    y = np.asarray(y); return len(np.unique(y)) == 2


def roc_auc(y, p) -> float:
    return float(roc_auc_score(y, p)) if _both(y) else float("nan")


def eer(y, p) -> float:
    if not _both(y):
        return float("nan")
    fpr, tpr, _ = roc_curve(y, p); fnr = 1 - tpr; i = int(np.argmin(np.abs(fnr - fpr)))
    return float((fpr[i] + fnr[i]) / 2)


def fpr_at_tpr(y, p, target: float = 0.95) -> float:
    """False-positive rate (humans flagged AI) when catching `target` of the AI clips."""
    if not _both(y):
        return float("nan")
    fpr, tpr, _ = roc_curve(y, p); return float(fpr[np.argmax(tpr >= target)])


def brier(y, p) -> float:
    return float(np.mean((np.asarray(p) - np.asarray(y)) ** 2))


def ece(y, p, bins: int = 10) -> float:
    y, p = np.asarray(y, float), np.asarray(p, float); edges = np.linspace(0, 1, bins + 1); out = 0.0
    for a, b in zip(edges[:-1], edges[1:]):
        m = (p >= a) & ((p < b) if b < 1 else (p <= b))
        if m.any():
            out += m.mean() * abs(y[m].mean() - p[m].mean())
    return float(out)


def reliability_bins(y, p, bins: int = 10):
    y, p = np.asarray(y, float), np.asarray(p, float); edges = np.linspace(0, 1, bins + 1); out = []
    for a, b in zip(edges[:-1], edges[1:]):
        m = (p >= a) & ((p < b) if b < 1 else (p <= b))
        out.append({"lo": round(float(a), 2), "hi": round(float(b), 2), "n": int(m.sum()), "mean_pred": float(p[m].mean()) if m.any() else None, "frac_ai": float(y[m].mean()) if m.any() else None})
    return out


def confusion(y, p, thr: float = 0.5) -> dict:
    y = np.asarray(y); pred = np.asarray(p) >= thr
    tp, fp = int(np.sum(pred & (y == 1))), int(np.sum(pred & (y == 0))); tn, fn = int(np.sum(~pred & (y == 0))), int(np.sum(~pred & (y == 1)))
    n = max(1, len(y))
    return {"tp": tp, "fp": fp, "tn": tn, "fn": fn, "accuracy": (tp + tn) / n, "tpr": tp / max(1, tp + fn), "fpr": fp / max(1, fp + tn)}


def summarize(y, p) -> dict:
    y = np.asarray(y)
    return {"n": int(len(y)), "n_ai": int((y == 1).sum()), "n_human": int((y == 0).sum()), "auc": roc_auc(y, p), "eer": eer(y, p),
            "fpr_at_tpr95": fpr_at_tpr(y, p), "brier": brier(y, p), "ece": ece(y, p), **{k: v for k, v in confusion(y, p).items() if k in ("accuracy", "tpr", "fpr")}}


def per_group(y, p, groups) -> list[dict]:
    y, p, groups = np.asarray(y), np.asarray(p), np.asarray(groups); out = []
    for g in sorted(set(groups)):
        m = groups == g
        out.append({"group": str(g), "label": "ai" if y[m][0] == 1 else "human", "n": int(m.sum()), "mean_score": float(p[m].mean()), "flagged_ai": float((p[m] >= 0.5).mean())})
    return out
