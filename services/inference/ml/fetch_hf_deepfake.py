"""Download the public CC-BY-4.0 dataset `garystafford/deepfake-audio-detection` into data/{human,ai}/<group>/.

  933 AI clips from six modern synthesis platforms (ElevenLabs, Amazon Polly, Kokoro, Hume, Luvvoice, Speechify)
  933 human clips from 14 different YouTube recordings
Groups: each AI platform is one group (hf-elevenlabs …), each human source video is one group (hf-yt-0000 …),
so grouped splits can never put the same generator / recording in both train and test.
Attribution: Gary Stafford, "Deepfake Audio Detection Dataset v4", CC BY 4.0, https://huggingface.co/datasets/garystafford/deepfake-audio-detection
Files are downloaded from huggingface.co only (fixed repo), into data/ which is git-ignored.

  ./ml.sh fetch_hf_deepfake [--limit-per-group N]
"""
from __future__ import annotations

import argparse
import json
import re
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .common import INFERENCE_DIR

REPO = "garystafford/deepfake-audio-detection"
API = f"https://huggingface.co/api/datasets/{REPO}/tree/main"
RAW = f"https://huggingface.co/datasets/{REPO}/resolve/main"
PLATFORM = {"el": "elevenlabs", "po": "polly", "hg": "kokoro", "hu": "hume", "lv": "luvvoice", "sp": "speechify"}


def listing(folder: str) -> list[str]:
    with urllib.request.urlopen(f"{API}/{folder}", timeout=60) as r:
        return [e["path"] for e in json.load(r) if e.get("type") == "file" and e["path"].endswith(".flac")]


def group_of(path: str) -> tuple[str, str]:
    name = Path(path).name
    if path.startswith("fake/"):
        return "ai", "hf-" + PLATFORM.get(name.split("_")[0], "other")
    m = re.match(r"yt_(\d+)", name)
    return "human", f"hf-yt-{m.group(1) if m else 'x'}"


def fetch(job: tuple[str, Path]) -> bool:
    rel, dest = job
    if dest.exists() and dest.stat().st_size > 1000:
        return True
    try:
        with urllib.request.urlopen(f"{RAW}/{rel}", timeout=120) as r:
            data = r.read()
        dest.write_bytes(data)
        return True
    except Exception:
        return False


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(INFERENCE_DIR / "data"))
    ap.add_argument("--limit-per-group", type=int, default=0, help="max clips per group (0 = all)")
    a = ap.parse_args()
    by: dict = defaultdict(list)
    for folder in ("fake", "real"):
        for p in listing(folder):
            by[group_of(p)].append(p)
    jobs: list[tuple[str, Path]] = []
    for (cls, grp), files in sorted(by.items()):
        files = sorted(files)[: a.limit_per_group or None]
        d = Path(a.data) / cls / grp; d.mkdir(parents=True, exist_ok=True)
        jobs += [(f, d / Path(f).name) for f in files]
        print(f"{cls:5s} {grp:18s} {len(files)} clips", flush=True)
    with ThreadPoolExecutor(8) as ex:
        ok = sum(ex.map(fetch, jobs))
    print(f"downloaded {ok}/{len(jobs)} clips into {a.data}", flush=True)


if __name__ == "__main__":
    main()
