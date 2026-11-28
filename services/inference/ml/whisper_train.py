"""Train + honestly evaluate a Whisper-feature AI-voice detector.

  ./ml.sh whisper_train --whisper base --out models/whisper-1 \
        --holdout-groups durham-ipad,elevenlabs,me-laptop-mic,libri-8842,libri-6319,macos-fred,macos-karen

Steps (all splits are BY GROUP — a speaker/generator is never in both train and test):
  1. extract frozen Whisper-encoder features for every clip under several real-world conditions (cached)
  2. leave-groups-out cross-validation over layers / C   (which representation generalises best?)
  3. a named hold-out test (train WITHOUT the hold-out groups, then score them)
  4. fit the final classifier on everything and save it (plain numpy, no pickle) with the measured numbers
"""
from __future__ import annotations

import argparse
import json
import pickle
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from sklearn.preprocessing import StandardScaler

from . import augment
from .common import INFERENCE_DIR, SR, decode
from .data import Item, scan_dataset
from .metrics import eer, roc_auc
from .whisper_feats import WhisperEmbedder, default_cache_dir, segments, to_16k

CONDS = ["clean", "speaker_mic", "mp3_64k", "noise_20db", "phone_call", "reverb"]


def stable_seed(sha: str, cond: str) -> int:
    return (int(sha[:8], 16) + sum(map(ord, cond))) % (2**31)


def extract(items: list[Item], conds: list[str], emb: WhisperEmbedder, max_segments: int) -> tuple[np.ndarray, list[tuple[int, str]]]:
    """→ X [N, layers, F] and meta [(item_index, condition)] (one row per segment)."""
    cdir = default_cache_dir(); cdir.mkdir(exist_ok=True)
    cpath = cdir / f"feats-{emb.name}-seg{max_segments}.pkl"
    cache: dict = pickle.loads(cpath.read_bytes()) if cpath.exists() else {}   # our own cache file, never user input
    rows, meta, t0, dirty = [], [], time.time(), False
    for n, it in enumerate(items):
        audio = None
        for cond in conds:
            key = (it.sha, cond)
            if key not in cache:
                if audio is None:
                    audio = decode(it.path, 30)
                x = to_16k(augment.apply(cond, audio, seed=stable_seed(it.sha, cond)), SR)
                segs = segments(x, max_segments)
                cache[key] = np.stack([emb.embed(s) for s in segs]) if segs else np.zeros((0, emb.layers, 2 * emb.dim), np.float32)
                dirty = True
            for f in cache[key]:
                rows.append(f); meta.append((n, cond))
        if (n + 1) % 40 == 0:
            print(f"  features {n + 1}/{len(items)} clips  ({time.time() - t0:.0f}s)", flush=True)
            if dirty:
                cpath.write_bytes(pickle.dumps(cache)); dirty = False
    if dirty:
        cpath.write_bytes(pickle.dumps(cache))
    return np.stack(rows).astype(np.float32), meta


def pick(X: np.ndarray, spec: str) -> np.ndarray:
    if spec == "all":
        return X.reshape(len(X), -1)
    if spec.startswith("last"):
        k = int(spec[4:]); return X[:, -k:].reshape(len(X), -1)
    return X[:, int(spec)]


def fit(Xtr, ytr, C: float):
    sc = StandardScaler().fit(Xtr)
    clf = LogisticRegression(C=C, class_weight="balanced", max_iter=3000).fit(sc.transform(Xtr), ytr)
    return sc, clf


def proba(sc, clf, X) -> np.ndarray:
    return clf.predict_proba(sc.transform(X))[:, 1]


def clip_level(p: np.ndarray, rows_item: np.ndarray, rows_cond: np.ndarray, y_item: np.ndarray):
    """Average segment probabilities into one score per (clip, condition)."""
    agg: dict = defaultdict(list)
    for pi, i, c in zip(p, rows_item, rows_cond):
        agg[(int(i), str(c))].append(pi)
    keys = sorted(agg)
    return keys, np.array([np.mean(agg[k]) for k in keys]), np.array([y_item[k[0]] for k in keys])


def rate_table(keys, s, items, groups_of_interest, thr):
    by: dict = defaultdict(list)
    for (i, c), v in zip(keys, s):
        by[(items[i].group, c)].append(v)
    return by


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(INFERENCE_DIR / "data")); ap.add_argument("--whisper", default="base")
    ap.add_argument("--out", default=str(INFERENCE_DIR / "models" / "whisper-1"))
    ap.add_argument("--conds", default="clean,speaker_mic,mp3_64k,noise_20db,phone_call"); ap.add_argument("--max-segments", type=int, default=3)
    ap.add_argument("--holdout-groups", default="durham-ipad,elevenlabs,hf-elevenlabs,hf-kokoro,me-laptop-mic,libri-8842,hf-yt-0006,macos-fred")
    ap.add_argument("--layer", default="", help="force a layer spec (0..N-1, lastK, all); default = best by cross-validation")
    ap.add_argument("--specs", default="1,3,5,last2", help="layer specs to compare by cross-validation")
    ap.add_argument("--C", type=float, default=0, help="force C; default = best by cross-validation")
    ap.add_argument("--no-fit", action="store_true", help="evaluate only, do not save a model")
    a = ap.parse_args()

    items = [i for i in scan_dataset(a.data)]
    conds = [c for c in a.conds.split(",") if c]
    print(f"{sum(i.label == 0 for i in items)} human / {sum(i.label == 1 for i in items)} AI clips, "
          f"{len({i.group for i in items})} groups, conditions: {', '.join(conds)}", flush=True)
    emb = WhisperEmbedder(a.whisper)
    X, meta = extract(items, conds, emb, a.max_segments)
    ri = np.array([m[0] for m in meta]); rc = np.array([m[1] for m in meta])
    y_item = np.array([i.label for i in items]); g_item = np.array([i.group for i in items])
    y, g = y_item[ri], g_item[ri]
    print(f"features: {X.shape}  (segments × layers × dims)", flush=True)

    # ---- 2. leave-groups-out CV over representation / C -------------------------------------------------------------
    specs = [a.layer] if a.layer else [x for x in a.specs.split(",") if x]
    Cs = [a.C] if a.C else [0.1, 1.0]
    folds = list(GroupKFold(n_splits=5).split(X, y, g))
    results = []
    print("\ncross-validation, whole groups held out (clip-level AUC; higher is better):", flush=True)
    for spec in specs:
        F = pick(X, spec)
        for C in Cs:
            P = np.zeros(len(y))
            for tr, te in folds:
                sc, clf = fit(F[tr], y[tr], C); P[te] = proba(sc, clf, F[te])
            keys, s, yy = clip_level(P, ri, rc, y_item)
            worst = {c: roc_auc(yy[[k[1] == c for k in keys]], s[[k[1] == c for k in keys]]) for c in conds}
            results.append((np.nanmean(list(worst.values())), spec, C, roc_auc(yy, s), eer(yy, s), worst))
            print(f"  layer={spec:6s} C={C:<5} AUC={results[-1][3]:.3f} EER={results[-1][4]:.3f}  mean-over-conditions AUC={results[-1][0]:.3f}", flush=True)
    results.sort(key=lambda r: -r[0])
    _, spec, C, auc_all, eer_all, per_cond = results[0]
    print(f"\nbest: layer={spec} C={C}   per-condition AUC: " + ", ".join(f"{c}={v:.3f}" for c, v in per_cond.items()), flush=True)

    # ---- 3. named hold-out test ---------------------------------------------------------------------------------------
    hold = {h for h in a.holdout_groups.split(",") if h}
    F = pick(X, spec); is_h = np.isin(g, list(hold))
    ho_report: dict = {}
    if is_h.any() and (~is_h).any():
        sc, clf = fit(F[~is_h], y[~is_h], C)
        P = np.zeros(len(y)); P[is_h] = proba(sc, clf, F[is_h])
        keys, s, yy = clip_level(P[is_h], ri[is_h], rc[is_h], y_item)
        print(f"\nHOLD-OUT TEST (never trained on: {', '.join(sorted(hold))}); clip-level, all conditions pooled "
              f"AUC={roc_auc(yy, s):.3f} EER={eer(yy, s):.3f}", flush=True)
        by = rate_table(keys, s, items, hold, 0.5)
        print(f"  {'group':18s} {'cond':12s} n   mean   flagged@0.5  flagged@0.6")
        for grp in sorted(hold):
            for cond in ("clean", "speaker_mic"):
                v = np.array(by.get((grp, cond), []))
                if len(v):
                    print(f"  {grp:18s} {cond:12s} {len(v):<3d} {v.mean():.2f}   {(v >= .5).mean():>9.0%}   {(v >= .6).mean():>9.0%}")
                    ho_report[f"{grp}/{cond}"] = {"n": int(len(v)), "mean": float(v.mean()), "flag_0.5": float((v >= .5).mean()), "flag_0.6": float((v >= .6).mean())}

    # ---- 4. threshold from cross-validated scores, then final fit ----------------------------------------------------
    F = pick(X, spec); P = np.zeros(len(y))
    for tr, te in folds:
        sc, clf = fit(F[tr], y[tr], C); P[te] = proba(sc, clf, F[te])
    real = np.isin(rc, ["clean", "speaker_mic", "mp3_64k"])
    keys, s, yy = clip_level(P[real], ri[real], rc[real], y_item)
    print("\nthreshold trade-off (cross-validated, unseen groups; clean+speaker_mic+mp3):")
    table = {}
    for t in (0.3, 0.4, 0.5, 0.6, 0.7, 0.8):
        tpr, fpr = float((s[yy == 1] >= t).mean()), float((s[yy == 0] >= t).mean()); table[str(t)] = {"ai_caught": tpr, "human_wrongly_flagged": fpr}
        print(f"  threshold {t:.1f}: catches {tpr:.0%} of AI, wrongly flags {fpr:.0%} of humans")
    if a.no_fit:
        return
    sc, clf = fit(F, y, C)
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    np.savez(out / "clf.npz", mean=sc.mean_, scale=sc.scale_, coef=clf.coef_[0], intercept=clf.intercept_, spec=np.array(spec))
    (out / "meta.json").write_text(json.dumps({
        "type": "whisper-linear", "whisper_model": a.whisper, "layer_spec": spec, "C": C, "segment_seconds": 8.0,
        "created": datetime.now(timezone.utc).isoformat(), "conditions": conds,
        "train": {"human": int((y_item == 0).sum()), "ai": int((y_item == 1).sum()), "groups": sorted(set(g_item.tolist()))},
        "cv": {"auc": auc_all, "eer": eer_all, "per_condition_auc": per_cond, "threshold_table": table},
        "holdout": {"groups": sorted(hold), "results": ho_report},
    }, indent=2, default=float))
    (out / "report.json").write_text(json.dumps({
        "created": datetime.now(timezone.utc).isoformat(), "kind": "whisper", "cv_auc": auc_all, "holdout_groups": sorted(hold),
        "data": {"human": {"clips": int((y_item == 0).sum())}, "ai": {"clips": int((y_item == 1).sum())}}, "test": None}, default=float))
    print(f"\nSaved to {out}", flush=True)


if __name__ == "__main__":
    main()
