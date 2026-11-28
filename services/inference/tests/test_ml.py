"""Mechanics tests for the training/calibration tooling. They use SYNTHETIC audio and a randomly-initialised model:
they prove the code is correct, not that any detector is accurate."""
import json
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from ml import augment, calibrate, evaluate, finetune, metrics
from ml.calibration import Calibrator
from ml.common import FRAMES, N_MELS, SR, WIN, build_model, mel_window, windows
from ml.data import Item, SplitError, assert_no_leakage, describe, filter_by_manifest, grouped_split, save_manifest, scan_dataset

RNG = np.random.default_rng(0)


def tone(seconds=5.0, f0=140.0, noise=0.01, am=3.0, seed=0):
    r = np.random.default_rng(seed); t = np.arange(int(seconds * SR)) / SR
    return (0.4 * np.sin(2 * np.pi * f0 * t) * (0.6 + 0.4 * np.sin(2 * np.pi * am * t)) + noise * r.standard_normal(len(t))).astype(np.float32)


def make_dataset(root: Path, groups=4, per_group=6):
    for cls, f0 in (("human", 120), ("ai", 200)):
        for g in range(groups):
            d = root / cls / f"{cls}-g{g}"; d.mkdir(parents=True)
            for k in range(per_group):
                sf.write(d / f"c{k}.wav", tone(4, f0 + 7 * g + k, seed=g * 100 + k + (50 if cls == "ai" else 0)), SR)
    return root


@pytest.fixture(scope="module")
def dataset(tmp_path_factory): return make_dataset(tmp_path_factory.mktemp("data"))


@pytest.fixture(scope="module")
def tiny_model(tmp_path_factory):
    p = tmp_path_factory.mktemp("m") / "tiny.keras"; build_model().save(p); return p


# ---- metrics
def test_metrics_perfect_and_random():
    y = np.array([0] * 50 + [1] * 50)
    assert metrics.roc_auc(y, np.r_[np.linspace(0, .4, 50), np.linspace(.6, 1, 50)]) == 1.0
    assert metrics.eer(y, np.r_[np.linspace(0, .4, 50), np.linspace(.6, 1, 50)]) == 0.0
    assert 0.3 < metrics.roc_auc(y, RNG.random(100)) < 0.7
    assert np.isnan(metrics.roc_auc(np.zeros(5), RNG.random(5)))


def test_ece_known_values():
    assert metrics.ece([0, 1, 0, 1], [0.0, 1.0, 0.0, 1.0]) == 0.0
    assert metrics.ece([1, 1, 1, 1], [0.1, 0.1, 0.1, 0.1]) == pytest.approx(0.9)
    assert metrics.brier([1, 0], [1, 0]) == 0 and metrics.fpr_at_tpr([0, 0, 1, 1], [.1, .2, .8, .9], .95) == 0.0


def test_confusion_counts():
    c = metrics.confusion([1, 1, 0, 0], [.9, .4, .6, .1]); assert (c["tp"], c["fn"], c["fp"], c["tn"]) == (1, 1, 1, 1)


# ---- calibration
@pytest.mark.parametrize("method", ["platt", "isotonic"])
def test_calibrator_improves_overconfident_scores_and_roundtrips(method):
    r = np.random.default_rng(1); y = r.integers(0, 2, 600)
    raw = np.where(r.random(600) < 0.75, y, 1 - y).astype(float)          # 75% right but always says 0 or 1 (overconfident)
    raw = np.clip(raw + r.normal(0, 0.02, 600), 0, 1)
    cal = Calibrator.fit(raw[:400], y[:400], method); p = cal.predict(raw[400:])
    assert metrics.ece(y[400:], p) < metrics.ece(y[400:], raw[400:]) - 0.1
    assert np.all((p >= 0) & (p <= 1)) and np.all(np.diff(cal.predict(np.linspace(0, 1, 50))) >= -1e-9)      # monotone
    again = Calibrator.from_dict(json.loads(json.dumps(cal.to_dict()))); assert np.allclose(again.predict(raw[400:]), p)


def test_calibrator_needs_both_classes_and_auto_picks_platt_when_small():
    with pytest.raises(ValueError): Calibrator.fit([.1, .2], [0, 0])
    assert Calibrator.fit(RNG.random(50), RNG.integers(0, 2, 50) | np.r_[1, np.zeros(49, int)]).method == "platt"


# ---- data + splits
def test_scan_groups_labels_and_duplicates(tmp_path):
    root = make_dataset(tmp_path / "d", 2, 2)
    dup = root / "ai" / "ai-g0" / "dup.wav"; dup.write_bytes((root / "ai" / "ai-g0" / "c0.wav").read_bytes())
    items = scan_dataset(root); d = describe(items)
    assert d["human"]["clips"] == 4 and d["ai"]["clips"] == 4 and set(d["ai"]["groups"]) == {"ai-g0", "ai-g1"}   # exact duplicate dropped
    assert {i.label for i in items if "/ai/" in i.path} == {1}


def test_same_file_in_both_classes_is_an_error(tmp_path):
    root = make_dataset(tmp_path / "d", 2, 1)
    (root / "ai" / "ai-g0" / "x.wav").write_bytes((root / "human" / "human-g0" / "c0.wav").read_bytes())
    with pytest.raises(SplitError): scan_dataset(root)


def test_grouped_split_never_shares_groups_and_covers_every_split(dataset):
    items = scan_dataset(dataset)
    for seed in range(5):
        s = grouped_split(items, {"train": .5, "val": .25, "test": .25}, seed); assert_no_leakage(s)
        assert sum(len(v) for v in s.values()) == len(items)
        for name, its in s.items(): assert {i.label for i in its} == {0, 1}, name
        groups = [{(i.label, i.group) for i in its} for its in s.values()]
        assert not (groups[0] & groups[1]) and not (groups[0] & groups[2]) and not (groups[1] & groups[2])


def test_split_refuses_too_few_groups_unless_explicitly_leaky(tmp_path):
    items = scan_dataset(make_dataset(tmp_path / "d", 1, 6))
    with pytest.raises(SplitError, match="Add more groups"): grouped_split(items, {"calib": .6, "test": .4})
    s = grouped_split(items, {"calib": .6, "test": .4}, allow_file_split=True); assert len(s["calib"]) and len(s["test"])


def test_leakage_detector_catches_manual_mistakes():
    a, b = Item("x", 1, "g", "h1"), Item("y", 1, "g", "h2")
    with pytest.raises(SplitError): assert_no_leakage({"train": [a], "test": [b]})
    with pytest.raises(SplitError): assert_no_leakage({"train": [Item("x", 1, "g1", "same")], "test": [Item("y", 1, "g2", "same")]})


def test_manifest_filter(dataset, tmp_path):
    items = scan_dataset(dataset); s = grouped_split(items, {"calib": .5, "test": .5}); save_manifest(s, tmp_path / "m.json")
    assert {i.path for i in filter_by_manifest(items, tmp_path / "m.json", "test")} == {i.path for i in s["test"]}
    with pytest.raises(SplitError): filter_by_manifest(items, tmp_path / "m.json", "nope")


# ---- audio
def test_windows_and_mel_shapes():
    w = windows(tone(10)); assert len(w) >= 2 and w[0][2].shape == (N_MELS, FRAMES) and np.isfinite(w[0][2]).all()
    assert windows(np.zeros(WIN * 2, np.float32)) == []                       # digital silence skipped
    assert mel_window(tone(1)).shape == (N_MELS, FRAMES)                      # short clip padded


@pytest.mark.parametrize("cond", list(augment.CONDITIONS))
def test_every_augmentation_preserves_length_and_is_finite(cond):
    x = tone(3); y = augment.apply(cond, x, 1)
    assert len(y) == len(x) and np.isfinite(y).all() and y.dtype == np.float32
    if cond != "clean": assert not np.allclose(y, x)


# ---- end-to-end tool smoke tests (tiny random model, synthetic audio)
def test_evaluate_runs_per_condition(dataset, tiny_model, tmp_path):
    r = evaluate.main(["--data", str(dataset), "--model", str(tiny_model), "--conditions", "clean,speaker_mic", "--out", str(tmp_path / "e.json")])
    assert set(r["conditions"]) == {"clean", "speaker_mic"} and r["conditions"]["clean"]["raw"]["n"] == 48 and (tmp_path / "e.json").exists()


def test_calibrate_writes_validated_false_for_tiny_data_and_never_leaks(dataset, tiny_model, tmp_path):
    out = tmp_path / "cal.json"
    r = calibrate.main(["--data", str(dataset), "--model", str(tiny_model), "--out", str(out), "--method", "platt"])
    assert r["validated"] is False and any("clips" in x for x in r["reasons"])           # 24 clips/class « 100 required
    man = json.loads((tmp_path / "cal.split.json").read_text()); cg = {Path(p).parent.name for p in man["calib"]}; tg = {Path(p).parent.name for p in man["test"]}
    assert cg and tg and not (cg & tg)
    assert r["model"]["sha256"] and json.loads(out.read_text())["calibrator"]["method"] == "platt"


def test_service_ignores_unvalidated_or_mismatched_calibration(tmp_path):
    import app
    base = {"calibrator": Calibrator("platt", {"a": 1.0, "b": 0.0}).to_dict(), "validated": True, "model": {"sha256": "abc"}, "split": {}, "metrics": {}}
    p = tmp_path / "c.json"
    p.write_text(json.dumps(base)); cal, info = app.load_calibration(p, "abc"); assert cal is not None and info["applied"]
    cal, info = app.load_calibration(p, "different-model"); assert cal is None and "different model" in info["problem"]
    p.write_text(json.dumps({**base, "validated": False, "reasons": ["too few clips"]})); cal, info = app.load_calibration(p, "abc"); assert cal is None and not info["applied"]
    p.write_text("{not json"); assert app.load_calibration(p, "abc")[0] is None
    assert app.load_calibration(tmp_path / "missing.json", "abc") == (None, None)


def test_finetune_produces_model_manifest_and_report_without_touching_base(dataset, tiny_model, tmp_path):
    before = tiny_model.read_bytes()
    out = tmp_path / "run-test"
    r = finetune.main(["--data", str(dataset), "--base", str(tiny_model), "--out", str(out), "--epochs", "1", "--steps", "2", "--batch", "4", "--aug-prob", "0.5"])
    assert (out / "model.keras").exists() and (out / "manifest.json").exists() and (out / "report.json").exists()
    assert tiny_model.read_bytes() == before and set(r["test"]["clean"]) == {"base", "finetuned"}
    m = json.loads((out / "manifest.json").read_text()); tr = {Path(p).parent.name for p in m["train"]}; te = {Path(p).parent.name for p in m["test"]}
    assert tr and te and not (tr & te)


# ---- bandwidth-shortcut protection, active-model pointer, holdout groups
def test_bandlimit_removes_high_frequencies_and_keeps_speech_band():
    from ml.common import bandlimit
    t = np.arange(SR * 2) / SR; lo, hi = np.sin(2 * np.pi * 1000 * t), np.sin(2 * np.pi * 10000 * t)
    y = bandlimit((lo + hi).astype(np.float32), 7500); spec = np.abs(np.fft.rfft(y)); f = np.fft.rfftfreq(len(y), 1 / SR)
    assert spec[np.argmin(abs(f - 10000))] < 0.01 * spec[np.argmin(abs(f - 1000))] and spec[np.argmin(abs(f - 1000))] > 0.9 * np.abs(np.fft.rfft(lo))[np.argmin(abs(f - 1000))]


def test_model_meta_and_active_pointer(tmp_path, monkeypatch):
    import importlib, ml.common as C
    (tmp_path / "meta.json").write_text(json.dumps({"bandlimit_hz": 7500}))
    assert C.model_meta(tmp_path / "model.keras") == {"bandlimit_hz": 7500} and C.model_meta(C.SHIPPED_MODEL) == {}
    from ml import activate
    monkeypatch.setattr(C, "INFERENCE_DIR", tmp_path); monkeypatch.setattr(activate, "INFERENCE_DIR", tmp_path)
    (tmp_path / "m.keras").write_bytes(b"x"); activate.main([str(tmp_path / "m.keras")])
    monkeypatch.delenv("ION_KERAS_MODEL", raising=False); assert C._active_model() == tmp_path / "m.keras"
    activate.main(["--reset"]); assert C._active_model() == C.SHIPPED_MODEL
    monkeypatch.setenv("ION_KERAS_MODEL", "/x/y.keras"); assert str(C._active_model()) == "/x/y.keras"


def test_finetune_holdout_groups_go_only_to_test(dataset, tiny_model, tmp_path):
    out = tmp_path / "run-h"
    finetune.main(["--data", str(dataset), "--base", str(tiny_model), "--out", str(out), "--epochs", "1", "--steps", "2", "--batch", "4", "--holdout-groups", "human-g0,ai-g0"])
    m = json.loads((out / "manifest.json").read_text()); groups = lambda k: {Path(p).parent.name for p in m[k]}
    assert {"human-g0", "ai-g0"} <= groups("test") and not ({"human-g0", "ai-g0"} & (groups("train") | groups("val")))
    assert json.loads((out / "meta.json").read_text())["bandlimit_hz"] == 7500


# ---- Whisper-feature detector helpers (no model download needed) ----
def test_whisper_segments_skip_silence_and_cap():
    from ml.whisper_feats import WSR, segments
    rng = np.random.default_rng(0)
    speech = (rng.standard_normal(WSR * 20) * 0.1).astype(np.float32)
    assert len(segments(speech)) == 3                                   # 8 s + 8 s + 4 s
    assert len(segments(speech, max_segments=2)) == 2                   # evenly picked, not just the first two
    assert segments(np.zeros(WSR * 10, np.float32)) == []               # digital silence is skipped
    tail = np.concatenate([speech[: WSR * 8], speech[: int(WSR * 0.8)]])
    assert len(segments(tail)) == 1                                     # a sub-2 s tail is dropped


def test_whisper_to_16k_length():
    from ml.whisper_feats import to_16k
    x = np.zeros(22050 * 3, np.float32)
    assert abs(len(to_16k(x, 22050)) - 16000 * 3) <= 2
    assert to_16k(np.zeros(16000, np.float32), 16000).shape == (16000,)
