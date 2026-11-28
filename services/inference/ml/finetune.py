"""Fine-tune (or train from scratch) the mel-CNN on YOUR labelled audio, with realistic augmentation.

  python -m ml.finetune --data data [--epochs 15] [--from-scratch] [--out models/run1]

Never overwrites the original model. Writes <out>/model.keras, manifest.json (train/val/test split by group) and report.json
comparing base vs fine-tuned on the held-out test split. Afterwards calibrate on that test split only:
  ION_KERAS_MODEL=<out>/model.keras python -m ml.calibrate --manifest <out>/manifest.json --use-split test
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from . import augment, metrics
from .common import AI_IDX, SHIPPED_MODEL, bandlimit, model_meta, FRAMES, HUMAN_IDX, INFERENCE_DIR, WIN, build_model, decode, load_model, mel_window, predict_p_ai, sha256_file
from .data import assert_no_leakage, describe, grouped_split, save_manifest, scan_dataset
from .scoring import score_items


class Sampler:  # tf.keras.utils.Sequence without importing TF at module import time
    def __new__(cls, *args, **kw):
        import tensorflow as tf
        class _S(tf.keras.utils.Sequence):
            def __init__(s, audio, items, steps, batch, aug_p, seed, bl=None):
                super().__init__(); s.audio, s.steps, s.batch, s.aug_p, s.bl, s.rng = audio, steps, batch, aug_p, bl, np.random.default_rng(seed)
                s.by = {0: [i for i in items if i.label == 0], 1: [i for i in items if i.label == 1]}
            def __len__(s): return s.steps
            def __getitem__(s, _):
                X, Y = [], []
                for k in range(s.batch):
                    label = k % 2                                           # class-balanced batches
                    it = s.by[label][s.rng.integers(len(s.by[label]))]
                    a = s.audio[it.path]
                    st = int(s.rng.integers(0, max(1, len(a) - WIN))) if len(a) > WIN else 0
                    chunk = a[st:st + WIN]
                    if len(chunk) < WIN: chunk = np.pad(chunk, (0, WIN - len(chunk)))
                    if s.rng.random() < s.aug_p:
                        try: chunk = augment.random_augment(chunk, s.rng)
                        except Exception: pass
                    if s.bl: chunk = bandlimit(chunk, s.bl)
                    X.append(mel_window(chunk)); Y.append([1.0, 0.0] if label == 1 else [0.0, 1.0])  # [AI, human]
                return np.asarray(X)[..., None], np.asarray(Y, dtype=np.float32)
        return _S(*args, **kw)


def preload(items, max_seconds):
    out = {}
    for it in items:
        try: out[it.path] = decode(it.path, max_seconds)
        except Exception as e: print(f"  skip {it.path}: {e}", file=sys.stderr)
    return out


def val_windows(audio, items, seed=0, bl=None):
    rng = np.random.default_rng(seed); X, y = [], []
    for it in items:
        a = audio.get(it.path)
        if a is None or len(a) < 22050: continue
        for v in range(4):  # two clean + two speaker/mic-degraded windows per clip (less noisy validation)
            st = int(rng.integers(0, max(1, len(a) - WIN))) if len(a) > WIN else 0
            c = a[st:st + WIN]; c = np.pad(c, (0, max(0, WIN - len(c))))
            if v % 2: c = augment.speaker_mic(c, rng)
            if bl: c = bandlimit(c, bl)
            X.append(mel_window(c)); y.append(it.label)
    return np.asarray(X)[..., None], np.asarray(y)


def main(argv=None) -> dict:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(INFERENCE_DIR / "data")); ap.add_argument("--base", default=str(SHIPPED_MODEL)); ap.add_argument("--from-scratch", action="store_true")
    ap.add_argument("--out", default=str(INFERENCE_DIR / "models" / datetime.now().strftime("run-%Y%m%d-%H%M%S")))
    ap.add_argument("--epochs", type=int, default=15); ap.add_argument("--steps", type=int, default=60); ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1e-4); ap.add_argument("--aug-prob", type=float, default=0.6); ap.add_argument("--patience", type=int, default=4)
    ap.add_argument("--seed", type=int, default=0); ap.add_argument("--max-seconds", type=float, default=30); ap.add_argument("--allow-file-split", action="store_true")
    ap.add_argument("--bandlimit-hz", type=float, default=7500, help="low-pass applied to ALL audio in training and serving (0 = off); prevents bandwidth shortcuts")
    ap.add_argument("--holdout-groups", default="", help="comma list of groups forced into the test split (e.g. your own voice, an unseen generator)")
    a = ap.parse_args(argv)
    import tensorflow as tf
    from sklearn.metrics import roc_auc_score
    tf.keras.utils.set_random_seed(a.seed)

    items = scan_dataset(a.data); desc = describe(items)
    n_h, n_a = desc["human"]["clips"], desc["ai"]["clips"]
    if not n_h or not n_a: sys.exit("Need both human and AI clips (see ml/README.md).")
    if min(n_h, n_a) < 200: print(f"WARNING: only {n_h} human / {n_a} AI clips. Expect overfitting; fine-tuning will not generalise reliably below a few hundred clips per class and many speakers/generators.", file=sys.stderr)
    hold = {g.strip() for g in a.holdout_groups.split(",") if g.strip()}
    held = [i for i in items if i.group in hold]
    splits = grouped_split([i for i in items if i.group not in hold], {"train": .7, "val": .15, "test": .15}, a.seed, a.allow_file_split)
    splits["test"] = splits["test"] + held
    if not a.allow_file_split: assert_no_leakage(splits)
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True); save_manifest(splits, out / "manifest.json")
    print(f"Split (by group): " + ", ".join(f"{k}={len(v)}" for k, v in splits.items()), file=sys.stderr)
    audio = preload(splits["train"] + splits["val"], a.max_seconds)

    model = build_model() if a.from_scratch else load_model(a.base)
    model.compile(optimizer=tf.keras.optimizers.Adam(a.lr), loss="categorical_crossentropy", metrics=["accuracy"])
    bl = a.bandlimit_hz or None
    Xv, yv = val_windows(audio, splits["val"], bl=bl)

    class BestAUC(tf.keras.callbacks.Callback):
        best, bad, w = -1.0, 0, None
        def on_epoch_end(s, ep, logs=None):
            auc = float(roc_auc_score(yv, predict_p_ai(s.model, Xv[..., 0]))) if len(set(yv)) == 2 else float("nan")
            print(f"  epoch {ep + 1}: loss {logs['loss']:.3f} acc {logs['accuracy']:.3f} | val window AUC {auc:.3f}", file=sys.stderr)
            if auc > s.best: s.best, s.bad, s.w = auc, 0, s.model.get_weights()
            else:
                s.bad += 1
                if s.bad >= a.patience: s.model.stop_training = True
    cb = BestAUC()
    model.fit(Sampler(audio, splits["train"], a.steps, a.batch, a.aug_prob, a.seed, bl), epochs=a.epochs, callbacks=[cb], verbose=0)
    if cb.w is not None: model.set_weights(cb.w)
    model.save(out / "model.keras")
    (out / "meta.json").write_text(json.dumps({"bandlimit_hz": bl, "created": datetime.now(timezone.utc).isoformat(), "base": None if a.from_scratch else a.base}))

    report = {"created": datetime.now(timezone.utc).isoformat(), "from_scratch": a.from_scratch, "base": None if a.from_scratch else {"path": a.base, "sha256": sha256_file(a.base)},
              "data": desc, "split_clips": {k: len(v) for k, v in splits.items()}, "best_val_window_auc": cb.best, "bandlimit_hz": bl, "holdout_groups": sorted(hold), "args": vars(a), "test": {}}
    base = None if a.from_scratch else load_model(a.base)
    for cond in ("clean", "speaker_mic", "mp3_64k"):
        row = {}
        for name, m in (("base", base), ("finetuned", model)):
            if m is None: continue
            s = score_items(m, splits["test"], cond, a.max_seconds, quiet=True, bandlimit_hz=bl if name == "finetuned" else None)
            if len(s["y"]): row[name] = metrics.summarize(s["y"], s["p"])
        report["test"][cond] = row
    (out / "report.json").write_text(json.dumps(report, indent=1))
    print(f"\n{'held-out test':<14}{'model':<11}{'AUC':>7}{'EER':>7}{'FPR@95%TPR':>12}")
    for cond, row in report["test"].items():
        for name, m in row.items(): print(f"{cond:<14}{name:<11}{m['auc']:>7.3f}{m['eer']:>7.3f}{m['fpr_at_tpr95']:>12.3f}")
    print(f"\nSaved to {out}\nNext: ION_KERAS_MODEL={out}/model.keras  python -m ml.calibrate --manifest {out}/manifest.json --use-split test --conditions clean,speaker_mic,mp3_64k")
    return report


if __name__ == "__main__":
    main()
