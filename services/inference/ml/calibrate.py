"""Fit a calibrator that turns the model's raw AI score into a probability, and validate it on held-out groups.

  python -m ml.calibrate --data data [--conditions clean,speaker_mic,mp3_64k,noise_20db] [--method auto|platt|isotonic]

ION treats the model as *calibrated* only if the report says validated=true AND the calibration was made for the exact
model file currently loaded (SHA-256 match). Otherwise raw scores are shown as raw scores.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from . import augment, metrics
from .calibration import Calibrator
from .common import model_meta, DEFAULT_MODEL, INFERENCE_DIR, load_model, sha256_file
from .data import assert_no_leakage, describe, filter_by_manifest, grouped_split, save_manifest, scan_dataset
from .scoring import score_items


def collect(model, items, conditions, max_seconds, bl=None):
    ys, ps, gs = [], [], []
    for c in conditions:
        s = score_items(model, items, c, max_seconds, quiet=True, bandlimit_hz=bl)
        ys.append(s["y"]); ps.append(s["p"]); gs.append(s["groups"])
    return np.concatenate(ys), np.concatenate(ps), np.concatenate(gs)


def main(argv=None) -> dict:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(INFERENCE_DIR / "data")); ap.add_argument("--model", default=str(DEFAULT_MODEL))
    ap.add_argument("--out", default=str(INFERENCE_DIR / "calibration" / "current.json"))
    ap.add_argument("--method", default="auto", choices=["auto", "platt", "isotonic"])
    ap.add_argument("--conditions", default="clean", help="comma list; recommend: " + ",".join(augment.RECOMMENDED))
    ap.add_argument("--manifest", help="restrict to one split of a finetune manifest (avoids calibrating on training data)"); ap.add_argument("--use-split", default="test")
    ap.add_argument("--calib-fraction", type=float, default=0.6); ap.add_argument("--seed", type=int, default=0); ap.add_argument("--max-seconds", type=float, default=30)
    ap.add_argument("--allow-file-split", action="store_true", help="leaky; only for smoke tests")
    ap.add_argument("--min-clips-per-class", type=int, default=100); ap.add_argument("--min-groups-per-class", type=int, default=3)
    ap.add_argument("--min-auc", type=float, default=0.90); ap.add_argument("--max-ece", type=float, default=0.08)
    a = ap.parse_args(argv)

    items = scan_dataset(a.data)
    if a.manifest:
        items = filter_by_manifest(items, a.manifest, a.use_split)
    desc = describe(items)
    conds = [c.strip() for c in a.conditions.split(",") if c.strip()]
    splits = grouped_split(items, {"calib": a.calib_fraction, "test": 1 - a.calib_fraction}, a.seed, a.allow_file_split)
    assert_no_leakage(splits) if not a.allow_file_split else None
    save_manifest(splits, Path(a.out).with_suffix(".split.json"))
    model = load_model(a.model)
    bl = model_meta(a.model).get('bandlimit_hz')
    print(f"Calibration set: {len(splits['calib'])} clips · test set: {len(splits['test'])} clips · conditions: {conds}", file=sys.stderr)
    yc, pc, _ = collect(model, splits["calib"], conds, a.max_seconds, bl)
    yt, pt, gt = collect(model, splits["test"], conds, a.max_seconds, bl)
    cal = Calibrator.fit(pc, yc, a.method)
    raw, calibrated = metrics.summarize(yt, pt), metrics.summarize(yt, cal.predict(pt))

    reasons = []
    for cls, name in ((0, "human"), (1, "AI")):
        n = desc["ai" if cls else "human"]["clips"]; g = len(desc["ai" if cls else "human"]["groups"])
        if n < a.min_clips_per_class: reasons.append(f"only {n} {name} clips (need ≥ {a.min_clips_per_class})")
        if g < a.min_groups_per_class: reasons.append(f"only {g} {name} group(s) (need ≥ {a.min_groups_per_class})")
    if a.allow_file_split: reasons.append("file-level split used (leaky)")
    if np.isnan(raw["auc"]) or raw["auc"] < a.min_auc: reasons.append(f"held-out AUC {raw['auc']:.3f} < {a.min_auc}")
    if calibrated["ece"] > a.max_ece: reasons.append(f"held-out calibrated ECE {calibrated['ece']:.3f} > {a.max_ece}")
    report = {
        "version": 1, "created": datetime.now(timezone.utc).isoformat(), "validated": not reasons, "reasons": reasons,
        "model": {"path": a.model, "sha256": sha256_file(a.model)}, "data": desc, "conditions": conds, "split": {"calib": len(splits["calib"]), "test": len(splits["test"])},
        "calibrator": cal.to_dict(), "metrics": {"test_raw": raw, "test_calibrated": calibrated, "reliability_calibrated": metrics.reliability_bins(yt, cal.predict(pt)),
                                                  "groups": metrics.per_group(yt, cal.predict(pt), gt)},
        "criteria": {"min_clips_per_class": a.min_clips_per_class, "min_groups_per_class": a.min_groups_per_class, "min_auc": a.min_auc, "max_ece": a.max_ece},
    }
    Path(a.out).parent.mkdir(parents=True, exist_ok=True); Path(a.out).write_text(json.dumps(report, indent=1))
    print(f"\nHeld-out test ({raw['n']} scored rows): AUC {raw['auc']:.3f} · EER {raw['eer']:.3f} · FPR@95%TPR {raw['fpr_at_tpr95']:.3f}")
    print(f"ECE raw {raw['ece']:.3f} → calibrated {calibrated['ece']:.3f} · Brier {raw['brier']:.3f} → {calibrated['brier']:.3f}")
    print("VALIDATED — ION will report calibrated probabilities." if report["validated"] else "NOT VALIDATED — ION will keep showing raw scores. Reasons:\n  - " + "\n  - ".join(reasons))
    print(f"Written to {a.out}")
    return report


if __name__ == "__main__":
    main()
