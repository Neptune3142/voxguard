"""Dataset discovery and leakage-safe splitting.

Layout:   data/human/<group>/*.wav     data/ai/<group>/*.wav
  group = a human speaker/recording setup, or an AI generator. Splits are made BY GROUP so the model/calibrator
  is always evaluated on speakers and generators it has not seen (random clip splits give flattering, misleading scores).
Label convention everywhere in ml/: 1 = AI (positive class), 0 = human.
"""
from __future__ import annotations

import json
import random
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

from .common import AUDIO_EXT, sha256_file


class SplitError(ValueError):
    pass


@dataclass(frozen=True)
class Item:
    path: str
    label: int      # 1 = AI, 0 = human
    group: str
    sha: str = ""


def scan_dataset(root: str | Path, hash_files: bool = True) -> list[Item]:
    root = Path(root)
    items: list[Item] = []
    seen: dict[str, Item] = {}
    for cls, label in (("human", 0), ("ai", 1)):
        base = root / cls
        if not base.is_dir():
            continue
        for f in sorted(base.rglob("*")):
            if not f.is_file() or f.suffix.lower() not in AUDIO_EXT or f.name.startswith("."):
                continue
            parts = f.relative_to(base).parts
            group = parts[0] if len(parts) > 1 else "_ungrouped"
            sha = sha256_file(f) if hash_files else ""
            if sha and sha in seen:
                if seen[sha].label != label:
                    raise SplitError(f"identical file labelled both human and AI: {f} and {seen[sha].path}")
                continue  # exact duplicate within a class: ignore
            it = Item(str(f), label, group, sha)
            if sha:
                seen[sha] = it
            items.append(it)
    return items


def grouped_split(items: list[Item], fractions: dict[str, float], seed: int = 0, allow_file_split: bool = False) -> dict[str, list[Item]]:
    """Assign whole groups to splits, per class, approximating the requested clip fractions."""
    rng = random.Random(seed)
    names = [n for n, f in fractions.items() if f > 0]
    total = sum(fractions[n] for n in names)
    out: dict[str, list[Item]] = {n: [] for n in fractions}
    for label in (0, 1):
        cls = [i for i in items if i.label == label]
        if not cls:
            continue
        by_group: dict[str, list[Item]] = defaultdict(list)
        for i in cls:
            by_group[i.group].append(i)
        label_name = "AI" if label else "human"
        if len(by_group) < len(names):
            if not allow_file_split:
                raise SplitError(
                    f"Only {len(by_group)} {label_name} group(s) but {len(names)} splits requested. Add more groups "
                    f"(speakers/devices for human, generators for AI) or pass --allow-file-split (leaky: clips from the same "
                    f"group will appear in several splits, so scores will be optimistic).")
            files = cls[:]
            rng.shuffle(files)
            start = 0
            for n_i, n in enumerate(names):
                end = len(files) if n_i == len(names) - 1 else start + round(len(files) * fractions[n] / total)
                out[n].extend(files[start:end]); start = end
            continue
        groups = list(by_group.items())
        rng.shuffle(groups)
        groups.sort(key=lambda g: -len(g[1]))
        target = {n: len(cls) * fractions[n] / total for n in names}
        have = {n: 0 for n in names}
        assigned: dict[str, int] = defaultdict(int)
        for gname, gitems in groups:  # largest groups first → greedy by remaining deficit
            n = max(names, key=lambda n: (assigned[n] == 0, target[n] - have[n]))
            out[n].extend(gitems); have[n] += len(gitems); assigned[n] += 1
        for n in names:
            if not any(i.label == label for i in out[n]):
                raise SplitError(f"split '{n}' ended up with no {label_name} clips; add more groups")
    return out


def assert_no_leakage(splits: dict[str, list[Item]]) -> None:
    seen_g: dict[tuple, str] = {}
    seen_h: dict[str, str] = {}
    for name, its in splits.items():
        for i in its:
            k = (i.label, i.group)
            if k in seen_g and seen_g[k] != name and i.group != "_ungrouped":
                raise SplitError(f"group {i.group} appears in both '{seen_g[k]}' and '{name}'")
            seen_g.setdefault(k, name)
            if i.sha:
                if i.sha in seen_h and seen_h[i.sha] != name:
                    raise SplitError(f"identical audio appears in both '{seen_h[i.sha]}' and '{name}'")
                seen_h.setdefault(i.sha, name)


def save_manifest(splits: dict[str, list[Item]], path: str | Path) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps({n: [i.path for i in its] for n, its in splits.items()}, indent=1))


def filter_by_manifest(items: list[Item], manifest: str | Path, split: str) -> list[Item]:
    m = json.loads(Path(manifest).read_text())
    if split not in m:
        raise SplitError(f"manifest has no split '{split}' (has: {', '.join(m)})")
    keep = {str(Path(p).resolve()) for p in m[split]}
    return [i for i in items if str(Path(i.path).resolve()) in keep]


def describe(items: list[Item]) -> dict:
    d: dict = {"human": {"clips": 0, "groups": {}}, "ai": {"clips": 0, "groups": {}}}
    for i in items:
        c = d["ai" if i.label else "human"]
        c["clips"] += 1; c["groups"][i.group] = c["groups"].get(i.group, 0) + 1
    return d
