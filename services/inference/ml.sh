#!/usr/bin/env bash
# Usage: ml.sh <evaluate|calibrate|finetune> [args…]   (run from anywhere)
cd "$(dirname "$0")" || exit 1
exec .venv/bin/python -W ignore -m "ml.$1" "${@:2}"
