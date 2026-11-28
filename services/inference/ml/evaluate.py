"""Measure how well a model separates human from AI audio — overall, per condition, per group.

  python -m ml.evaluate --data data [--model PATH] [--calibration calibration/current.json]
                        [--conditions clean,speaker_mic,mp3_64k] [--manifest M.json --use-split test] [--out report.json]
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from . import augment, metrics
from .calibration import Calibrator
from .common import model_meta, DEFAULT_MODEL, INFERENCE_DIR, load_model
from .data import describe, filter_by_manifest, scan_dataset
from .scoring import score_items


def main(argv=None) -> dict:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(INFERENCE_DIR / "data")); ap.add_argument("--model", default=str(DEFAULT_MODEL))
    ap.add_argument("--calibration"); ap.add_argument("--conditions", default=",".join(augment.RECOMMENDED))
    ap.add_argument("--manifest"); ap.add_argument("--use-split", default="test")
    ap.add_argument("--out", default=str(INFERENCE_DIR / "reports" / "evaluate-latest.json")); ap.add_argument("--max-seconds", type=float, default=30)
    a = ap.parse_args(argv)

    items = scan_dataset(a.data)
    if a.manifest:
        items = filter_by_manifest(items, a.manifest, a.use_split)
    desc = describe(items)
    if not desc["human"]["clips"] or not desc["ai"]["clips"]:
        sys.exit(f"Need both human and AI clips in {a.data} (found {desc['human']['clips']} human, {desc['ai']['clips']} AI). See ml/README.md.")
    model = load_model(a.model)
    bl = model_meta(a.model).get('bandlimit_hz')
    cal = Calibrator.from_dict(json.loads(Path(a.calibration).read_text())["calibrator"]) if a.calibration else None
    report = {"created": datetime.now(timezone.utc).isoformat(), "model": a.model, "data": desc, "calibration": a.calibration, "conditions": {}}
    for cond in [c.strip() for c in a.conditions.split(",") if c.strip()]:
        print(f"Scoring {len(items)} clips under '{cond}' …", file=sys.stderr)
        s = score_items(model, items, cond, a.max_seconds, bandlimit_hz=bl)
        if not len(s["y"]):
            continue
        row = {"raw": metrics.summarize(s["y"], s["p"]), "groups": metrics.per_group(s["y"], s["p"], s["groups"]), "skipped": s["skipped"]}
        if cal:
            row["calibrated"] = metrics.summarize(s["y"], cal.predict(s["p"]))
        report["conditions"][cond] = row
    Path(a.out).parent.mkdir(parents=True, exist_ok=True); Path(a.out).write_text(json.dumps(report, indent=1))
    print(f"\n{'condition':<14}{'n':>5}{'AUC':>8}{'EER':>8}{'FPR@95%TPR':>12}{'ECE':>8}" + ("  ECE(cal)" if cal else ""))
    for c, r in report["conditions"].items():
        m = r["raw"]; print(f"{c:<14}{m['n']:>5}{m['auc']:>8.3f}{m['eer']:>8.3f}{m['fpr_at_tpr95']:>12.3f}{m['ece']:>8.3f}" + (f"{r['calibrated']['ece']:>10.3f}" if cal else ""))
    print(f"\nReport written to {a.out}")
    if desc["human"]["clips"] < 30 or desc["ai"]["clips"] < 30:
        print("WARNING: fewer than 30 clips in a class — these numbers are too noisy to rely on.", file=sys.stderr)
    return report


if __name__ == "__main__":
    main()
