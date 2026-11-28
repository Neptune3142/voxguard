# ION ML tooling — evaluate, calibrate, fine-tune

Run from the repo root (`ion/`) with `npm run ml:<tool> -- <args>`, or from `services/inference` with `./ml.sh <tool> <args>`.
All tools read `services/inference/data/` (see `data/README.md`) and use the same preprocessing as the live service.

| Tool | What it does | Typical command |
|---|---|---|
| `evaluate` | Measures AUC, EER, false-positive rate at 95% detection, per condition (clean / speaker→mic / MP3 / noise …) and per group. | `npm run ml:evaluate -- --conditions clean,speaker_mic,mp3_64k` |
| `calibrate` | Fits a score→probability mapping (Platt for <1000 clips, isotonic above) on some groups, tests it on **other** groups, writes `calibration/current.json`. ION uses it only if `validated` **and** it was made for the exact model file in use. | `npm run ml:calibrate -- --conditions clean,speaker_mic,mp3_64k,noise_20db` |
| `finetune` | Fine-tunes (or `--from-scratch` trains) the CNN with class-balanced windows and realistic augmentation; saves a **new** model + split manifest + base-vs-new report. Never touches the original. | `npm run ml:finetune -- --epochs 15` |

## Recommended workflow
1. **Collect** (UI: Training Data): ≥3 human speakers/setups, ≥3 AI generators, ~100+ clips each; include speaker→mic re-recordings.
2. **Evaluate** the shipped model on it. If AUC is poor or humans are flagged as AI, the model doesn't suit your audio.
3. **Calibrate** → if `validated`, ION starts showing real "AI probability".
4. Optional, if evaluation is poor and you have **hundreds** of clips: **fine-tune**, then calibrate on its held-out test split:
   ```bash
   npm run ml:finetune -- --out services/inference/models/run-1
   ION_KERAS_MODEL=$PWD/services/inference/models/run-1/model.keras \
     npm run ml:calibrate -- --manifest services/inference/models/run-1/manifest.json --use-split test --conditions clean,speaker_mic,mp3_64k
   # then start the inference service with the same ION_KERAS_MODEL
   ```

## What "validated" means (and doesn't)
`calibrate` marks a calibration validated only when: ≥100 clips and ≥3 groups per class, held-out AUC ≥ 0.90, held-out calibrated ECE ≤ 0.08 (all adjustable with `--min-*` / `--max-ece`), and the split was by group (no `--allow-file-split`).
It means *"on audio like your calibration data, scores are trustworthy"*. It does **not** mean the detector works on new generators, other microphones or languages. Keep adding data and re-running.

## Why splits are by group
If clips from one speaker or one AI generator appear on both sides of a split, the model "recognises" the speaker/generator and scores look great while generalisation is poor. `ml.data.grouped_split` assigns whole groups to a split, `assert_no_leakage` verifies it, and `calibrate`/`finetune` refuse to run if there are too few groups (unless you opt in to a leaky smoke-test with `--allow-file-split`).

## Notes on the shipped model
`deepfake-audio-detector/model/model-1.keras` is a small CNN (91 mel × 150 frames, ~6.2 M parameters) trained on ASVspoof 2019 LA; the original notebook's debug setting used 0.1% of that data — what the shipped weights actually saw is unknown. Output index 0 = AI, 1 = human. Original training only used the first ~3.5 s of each clip; ION's service (and `finetune`) score windows across the whole clip.

## Tests
`npm run test:ml` — 26 mechanics tests using synthetic audio and a random-init model. They verify the code (metrics, calibration monotonicity, leakage-safe splits, augmentation, end-to-end tool runs); they say nothing about detector accuracy.
