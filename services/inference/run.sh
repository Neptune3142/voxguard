#!/usr/bin/env bash
# Starts the ML inference service (127.0.0.1 only).
cd "$(dirname "$0")"
exec .venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port "${ION_INFERENCE_PORT:-8001}"
