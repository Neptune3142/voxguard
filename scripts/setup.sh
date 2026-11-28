#!/usr/bin/env bash
# One-shot local setup: Node deps + Python 3.11 venv with TensorFlow for the inference service.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "→ Installing Node dependencies"; npm install
echo "→ Creating Python 3.11 venv for the inference service (TensorFlow needs ≤3.12)"
PY=${PYTHON:-python3.11}
if ! command -v "$PY" >/dev/null 2>&1; then
  python3 -m pip install --quiet uv && python3 -m uv venv --python 3.11 services/inference/.venv
else "$PY" -m venv services/inference/.venv; fi
if command -v uv >/dev/null 2>&1 || python3 -m uv --version >/dev/null 2>&1; then python3 -m uv pip install --python services/inference/.venv/bin/python -r services/inference/requirements.txt
else services/inference/.venv/bin/pip install -r services/inference/requirements.txt; fi
[ -f .env ] || cp .env.example .env
echo "✓ Done. Next: npm run demo   (builds demo data)   then   npm run dev"
