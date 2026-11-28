"""Make ION's inference service use a given model:  python -m ml.activate models/run-1/model.keras   (or --reset)

Writes models/active.json. Restart the inference service afterwards. Calibration is bound to the exact model file (SHA-256),
so re-run `ml.calibrate` for the newly activated model."""
import argparse, json, sys
from pathlib import Path
from .common import INFERENCE_DIR, SHIPPED_MODEL

def main(argv=None):
    ap = argparse.ArgumentParser(); ap.add_argument("model", nargs="?"); ap.add_argument("--reset", action="store_true"); a = ap.parse_args(argv)
    f = INFERENCE_DIR / "models" / "active.json"
    if a.reset or not a.model:
        f.unlink(missing_ok=True); print(f"Reset: using the shipped model ({SHIPPED_MODEL})"); return
    p = Path(a.model).resolve()
    if not p.exists(): sys.exit(f"no such model: {p}")
    f.parent.mkdir(parents=True, exist_ok=True); f.write_text(json.dumps({"path": str(p)})); print(f"Active model: {p}\nRestart the inference service to load it.")

if __name__ == "__main__":
    main()
