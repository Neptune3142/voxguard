"""Capture REAL speaker -> room -> microphone audio (macOS) for training/evaluation.

Plays clips from the dataset through this computer's speakers and records them with its microphone, saving the
recording INTO THE SOURCE CLIP'S GROUP (data/<class>/<group>/replay-<name>.wav). Keeping the group means the
leakage-safe split can never train on a replay of a speaker/generator that is held out for testing.

Both classes are replayed, so "was played through a speaker" is not a shortcut for AI.
Keep the room quiet while this runs (it plays audio out loud for a few minutes).

  ./ml.sh replay_capture --per-group 2 [--volume 60] [--dry-run]
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from .common import AUDIO_EXT, INFERENCE_DIR

REPO = INFERENCE_DIR.parent.parent


def find_ffmpeg() -> str:
    for p in (REPO / "node_modules/ffmpeg-static/ffmpeg", REPO / "apps/api/node_modules/ffmpeg-static/ffmpeg"):
        if p.exists():
            return str(p)
    raise SystemExit("ffmpeg-static not found; run npm install in the repo root")


def sh(argv: list[str], **kw) -> subprocess.CompletedProcess:
    return subprocess.run(argv, capture_output=True, text=True, **kw)  # argv list only, never a shell string


def get_volume() -> int | None:
    r = sh(["osascript", "-e", "output volume of (get volume settings)"])
    try:
        return int(r.stdout.strip())
    except ValueError:
        return None


def set_volume(v: int) -> None:
    sh(["osascript", "-e", f"set volume output volume {int(v)}"])


def record_playback(ff: str, src: Path, out: Path, secs: float, mic: str) -> bool:
    with tempfile.TemporaryDirectory() as td:
        clip = Path(td) / "src.wav"
        r = sh([ff, "-y", "-v", "error", "-i", str(src), "-t", f"{secs}", "-ac", "1", "-ar", "16000", str(clip)])
        if r.returncode != 0 or not clip.exists():
            return False
        rec = Path(td) / "rec.wav"
        recorder = subprocess.Popen([ff, "-y", "-v", "error", "-f", "avfoundation", "-i", f":{mic}", "-t", f"{secs + 1.4}",
                                     "-ac", "1", "-ar", "16000", str(rec)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.6)
        sh(["afplay", str(clip)])
        try:
            recorder.wait(timeout=secs + 12)
        except subprocess.TimeoutExpired:  # avfoundation occasionally stalls (e.g. another app holds the mic)
            recorder.kill()
            recorder.wait()
            return False
        if not rec.exists():
            return False
        # drop the 0.4 s lead-in so the clip starts at the speech; keep the room tail
        r = sh([ff, "-y", "-v", "error", "-ss", "0.4", "-i", str(rec), "-ac", "1", "-ar", "16000", str(out)])
        return r.returncode == 0 and out.exists()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(INFERENCE_DIR / "data"))
    ap.add_argument("--per-group", type=int, default=2, help="source clips replayed per group")
    ap.add_argument("--secs", type=float, default=6.0)
    ap.add_argument("--volume", type=int, default=None, help="speaker volume 0-100 (restored afterwards)")
    ap.add_argument("--mic", default="0", help="avfoundation audio device index (see ffmpeg -f avfoundation -list_devices true -i '')")
    ap.add_argument("--only", default="", help="comma list of groups to replay (default all)")
    ap.add_argument("--tag", default="", help="name prefix so the same source can be replayed again (e.g. at another volume)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    ff = find_ffmpeg()
    root = Path(a.data)
    only = {g for g in a.only.split(",") if g}
    jobs: list[tuple[Path, Path]] = []
    for cls in ("human", "ai"):
        for gdir in sorted((root / cls).iterdir()) if (root / cls).is_dir() else []:
            if not gdir.is_dir() or (only and gdir.name not in only):
                continue
            sources = [f for f in sorted(gdir.iterdir()) if f.suffix.lower() in AUDIO_EXT and not f.name.startswith(("replay-", "."))]
            done = {re.sub(rf"^replay-{re.escape(a.tag)}", "", f.stem) for f in gdir.glob(f"replay-{a.tag}*")}
            todo = [f for f in sources if f.stem not in done][: a.per_group]
            for f in todo:
                jobs.append((f, gdir / f"replay-{a.tag}{f.stem}.wav"))
    print(f"{len(jobs)} clips to replay (~{len(jobs) * (a.secs + 2.5) / 60:.1f} min). Keep the room quiet.", flush=True)
    if a.dry_run:
        return
    old = get_volume()
    if a.volume is not None:
        set_volume(a.volume)
    ok = 0
    try:
        for i, (src, out) in enumerate(jobs, 1):
            good = any(record_playback(ff, src, out, a.secs, a.mic) for _ in range(3))
            ok += good
            print(f"[{i}/{len(jobs)}] {'ok ' if good else 'FAIL'} {out.parent.parent.name}/{out.parent.name}/{out.name}", flush=True)
    finally:
        if a.volume is not None and old is not None:
            set_volume(old)
    print(f"captured {ok}/{len(jobs)}", flush=True)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
