# ION — AI Fraud Intelligence & Cybersecurity Platform

One workspace for two kinds of digital-trust questions:

- **Audio Intelligence** — upload an MP4, extract the audio, run forensic analysis plus a pretrained authenticity model, and get an *explainable, probabilistic* assessment with waveform/spectrogram, suspicious-segment timeline, evidence, limitations and a downloadable report.
- **Cyber Assessments** — plan, authorise, approve and run a *scoped, non-destructive* external security assessment (DNS/email, TLS, HTTP, exposure checks, optional port inventory and read-only Metasploit scanner modules), with severity-ranked findings, remediation and an executive report.

Both engines share users, organisations, investigations, evidence, reports, notifications and a tamper-evident audit trail — in one dashboard and one design system. Audio authenticity and cyber exposure are **separate risk dimensions** and are never merged into one score.

![Overview](docs/screenshots/02-overview.png)

More screenshots (all captured from the running app): [`docs/screenshots/`](docs/screenshots/).

## Quick start

Prerequisites: Node 20+, Python 3.11 (TensorFlow does not yet support 3.13/3.14; the setup script uses `uv` to fetch 3.11 if needed). FFmpeg/FFprobe are bundled via npm (`ffmpeg-static`).

```bash
cd ion
npm run setup          # npm deps + Python venv + TensorFlow (several minutes, ~1.5 GB)
npm run demo           # builds demo MP4s, assesses the local lab target, creates DEMO-flagged records
npm run dev:lab        # API :4000 + web :5173 + inference :8001  (ALLOW_PRIVATE_TARGETS=true for the lab)
```

Open <http://localhost:5173> — **there is no sign-in**. ION runs in single-user *local mode* (API bound to `127.0.0.1`; still protected by a Host-header allowlist and CSRF token so other websites can't drive it). Set `AUTH_REQUIRED=true` in `.env` for multi-user use with login and roles.

### Two things to try first
**Demo:** on the **Audio** page press **Play demo** — it plays `apps/web/public/demo/real.m4a`, and once it ends shows REAL/FAKE with the detector's AI score (and says "Human"/"AI"), then does the same for `ai.mp3`. The two clips are git-ignored (personal recordings) and are part of the training examples, so the demo shows the pipeline, not accuracy. `npm run demo:check` drives it in Chrome.


**1 · Detect AI in your own voice / audio (microphone).** *Audio Intelligence → Record microphone → Start recording*, speak (or play a clip near the mic) for 5–30 s, *Stop*, review the playback, then **Detect AI**. ION records raw PCM (browser noise-suppression/AGC off so the artefacts aren't altered), converts it to WAV, and runs the full pipeline. You can also upload an MP4 or WAV. Caveat: re-recorded or room audio is lower reliability, and the result is a screening indicator, not proof.

**2 · Scan your website and get a report.** *Cyber Assessments → Scan a website*: enter `https://your-site.com`, tick that you own it or have permission, press **Scan & generate report**. It runs non-destructive checks (DNS/SPF/DMARC, TLS certificate and legacy protocols, security headers, cookies, CORS, exposed `.git`/`.env`, technology inventory) and produces a ranked findings list with remediation plus a downloadable report. Only the host you enter is tested. Port inventory and Metasploit modules need the *Advanced planner* (ownership verification; Metasploit must be installed). Private/loopback addresses are blocked unless `ALLOW_PRIVATE_TARGETS=true` (needed only for the local demo lab).

Production-style single process: `npm run build && npm start` → <http://127.0.0.1:4000> (the API serves the built UI). The inference service is still started separately (`npm run dev:ml`).

### Teach it your voice and AI voices (Training Data)

*Training Data* in the sidebar is where you add the labelled audio that calibration and fine-tuning need:
- **Record yourself** (one sentence at a time, prompts provided) → saved as *human*.
- **Record AI played through your speakers** → saved as *AI (re-recorded)* — the condition you actually test in.
- **Upload AI speech files** (WAV/MP3/M4A/FLAC/OGG/AIFF/MP4, many at once), one *group* name per generator.
Then **Evaluate** (how well does the current model separate your human/AI clips, per condition) and **Calibrate** (fit score→probability on some groups, verify on others; ION shows a real "AI probability" only if it passes). Fine-tuning runs from the terminal: `npm run ml:finetune`. Full guide: [`services/inference/ml/README.md`](services/inference/ml/README.md). Findings that shaped the design: the shipped model was trained on ASVspoof 2019 (studio-clean, few generators), which is why it over-flags real microphone audio.

**Result of running this on a real dataset (Nov 2026, on this machine).** Data: 166 human clips (20 LibriSpeech speakers + 6 of the author's laptop-mic clips) and 159 AI clips (13 macOS voices, 2 ElevenLabs samples, 1 speaker-playback clip). Held out from training: the mic clips, ElevenLabs and the playback clip. The shipped model flagged ~98% of humans as AI (AUC 0.82); the fine-tuned `run-2` (since superseded by phone-aware `run-3`, now active) flagged 13% of held-out humans (the author's own voice: 100% → 17%) and caught 67% of held-out AI at the default cutoff (held-out AUC 0.84 clean / 0.92 speaker→mic). It misses some AI (e.g. one re-recorded playback clip) and the held-out set is small (57 clips, 2 ElevenLabs), so this is *encouraging, not validated*. Switch models with `npm run ml:activate -- <abs path to model.keras>` (or `-- --reset` for the shipped one), then restart the inference service. All audio is low-passed at 7.5 kHz for the fine-tuned model (training and serving) so bandwidth differences between corpora can't be used as a shortcut.

### Models, fine-tuning and quality checks (all in the UI)

*Training Data* also has: **Fine-tune a new model** (choose epochs and which groups to hold out for testing; runs as a background job with a live log and ends with an original→new comparison on groups the model never saw), a **Models** list (the original plus every trained run, each with its held-out numbers; **Activate** hot-swaps the model in the inference service — no restart — along with its preprocessing and calibration), and **per-group held-out results** after calibration. A new model is never activated automatically.
`npm run qa` drives every page of the running app in headless Chrome at desktop and phone widths and fails on console errors, failed API calls, horizontal overflow, or serious/critical WCAG 2 A/AA accessibility violations (axe-core). Current result: 0 issues across 13 pages × 2 sizes. This proves the app is stable and accessible; it does not prove the detector is accurate.

### The Whisper-feature detector (the model that works best)
`run-whisper-2` uses the frozen encoder of [OpenAI Whisper](https://github.com/openai/whisper) as a feature extractor (mean+std of the middle layers over 8 s segments) with a small linear classifier on top. Whisper was trained on ~680k hours of real speech, so it generalises to new voices and generators far better than the small CNN does from a few hundred clips.
- Train/evaluate: `./ml.sh fetch_hf_deepfake --limit-per-group 70` (public CC-BY neural-TTS + human data), then `./ml.sh whisper_train` (cross-validation by group, a named hold-out test, then saves `models/run-whisper-N`). Activate it under **Training Data → Models**.
- **Measured on generators/speakers it never trained on** (threshold 0.60): ElevenLabs caught 87% clean / 74% through a speaker→mic; Kokoro 78% / 69%; real people wrongly flagged 0–8%. Cross-validated: ~90% of AI caught at ~5–6% of humans wrongly flagged. That is **not 100%** and will be worse on voices/recording setups unlike the training data — add your own clips under Training Data and retrain.

### Reading a result

The result page opens with a verdict banner: **AI-GENERATED** when the AI score is at or above the AI threshold (default **60%**), **LIKELY HUMAN** at or below the human threshold (default **25%**), **INCONCLUSIVE** in between, or **EDITED AUDIO SUSPECTED** when splice discontinuities are found. The banner states the exact comparison ("AI score 89% is at or above the 60% AI threshold"). Thresholds are adjustable in *Settings → AI models* and each result records the thresholds it used. The defaults were chosen from held-out clips (60%: ≈10% of humans wrongly flagged, ≈70–74% of AI caught; small sample). The score is the model's confidence, not a calibrated probability, unless a validated calibration is active — then it is labelled *AI probability (calibrated)*. Tests assert that the page shows exactly the values the API computed.

### Testing with a phone call

A browser cannot capture a phone's call audio (iOS/Android block it), and ION only listens on your computer, so use one of these:
1. **Speakerphone next to your computer (live).** Put the call on speaker, open *Audio Intelligence → Record microphone*, record 10–30 s of the *other* person talking, **Detect AI**. Lowest quality, but needs nothing else.
2. **Record the call, then upload.** Use your phone's call recorder (Android: built-in or app; iPhone: Phone app recording on iOS 18.1+ in supported regions; tell the other party where the law requires), AirDrop/email/USB the `.m4a`/`.mp3`/`.wav`/`.amr` to your computer, then *Audio Intelligence → Upload file*.
3. **Test the detector safely first:** call your own phone from an AI voice or play an AI clip into a call, and compare with a real person calling.
Fine-tuned model `run-3` was trained with simulated phone audio (300–3400 Hz, G.711). On held-out data with a simulated *call on speakerphone* it caught 89% of AI clips and wrongly flagged 37% of human clips (AUC 0.84); these are simulated calls from a small test set, **not real calls** — treat results as a prompt for a call-back/verification, never proof. Add real call recordings under *Training Data* to improve it.

### The demos (all real, none canned)

`npm run demo` runs the **real** pipeline end to end and flags the resulting rows `DEMO`:

1. Builds three MP4s from the sample voices in the sibling `deepfake-audio-detector/` repo using FFmpeg: a genuine human recording, an ElevenLabs synthetic voice, and a **spliced** file (human + synthetic + human).
2. Uploads them through the real API → FFmpeg extraction → DSP features → Keras model → classification → reports.
3. Starts the **ION Lab Target** (`npm run lab`, a deliberately misconfigured server on `127.0.0.1:9080` with fake secrets) and runs a real standard-intensity assessment against it (12 findings, including an exposed `.env`, exposed `.git`, and credentialed-CORS reflection).
4. Links everything into a demo investigation and generates reports.

Observed results on the sample clips (anecdotal, 3 files — **not** a validation): the synthetic clip → *Potential AI-generated*; the spliced clip → *Manipulation suspected* (noise-floor step at the join); the genuine human clip → *Inconclusive* (the model alone scored it 75% AI, a false-positive tendency ION surfaces rather than hides).

## Architecture (as built)

```
 React + Vite + TS + Tailwind  ──/api──▶  Express API (TypeScript, Zod)  ──HTTP──▶  FastAPI inference (Python 3.11)
   (glassmorphism console)                 │  auth/RBAC/CSRF, audit                    └─ Keras mel-CNN adapter
                                           ├─ audio pipeline (FFmpeg, DSP, classify)
                                           ├─ cyber engine (scope guard, checks, adapters, in-process job runner)
                                           ├─ reports (Markdown / print-ready HTML)
                                           └─ SQLite (WAL) + file storage (DATA_DIR)
```

Details, trust boundaries and the security model: [`ARCHITECTURE.md`](ARCHITECTURE.md).

### Deviations from the original brief (deliberate, documented)

| Brief | Built | Why |
|---|---|---|
| PostgreSQL + Prisma | **SQLite (better-sqlite3, WAL) + hand-written SQL migrations** | Zero-setup local run; Prisma needs engine downloads. Schema uses plain SQL, FKs, CHECKs and indexes and ports to Postgres with minor changes. |
| Redis + job queue | **In-process bounded queue** with abort/timeout/kill-switch | Single-node MVP. Interface (`enqueue/stop/stopAll`) is isolated in `cyber/runner.ts` to swap for BullMQ. |
| shadcn/ui | **shadcn-style hand-written primitives** (Tailwind) | No CLI scaffolding needed; same token approach (`.glass`, `Badge`, `Button`…). |
| PDF generation | **Print-ready HTML** (browser *Print → Save as PDF*) + Markdown | No headless-browser dependency. |
| Metasploit | **Adapter implemented; not executed here** | Metasploit is not installed on the build machine (see limitations). |

## What genuinely works (verified)

- Local no-login mode (default) with Host allowlist + CSRF; optional login, sessions, RBAC (admin/analyst/viewer), per-organisation isolation, rate limiting, secure headers/CSP.
- **Browser microphone recording → WAV → analysis** (verified in headless Chrome with a fake audio device); MP4/WAV upload validation (extension + MIME + `ftyp`/`RIFF` signature + FFprobe + audio-stream check), size limit, random 0600 filenames, no retention of rejected uploads.
- FFmpeg audio extraction → 22.05 kHz mono; peak normalisation; STFT, **MFCC**, spectrogram, waveform envelope, speech segmentation, pitch/prosody, noise floor, voice-consistency, splice/edit detection.
- **Real pretrained model**: the Keras mel-spectrogram CNN from `deepfake-audio-detector/` runs in the FastAPI service over sliding 3.5 s windows (50% overlap) → per-window timeline. If the service/model is down the stage is marked *skipped*, the verdict falls back to heuristics only, reliability is capped *low* and the UI says so.
- Multi-signal classification into *likely authentic (not proven) / potential AI-generated / manipulation suspected / inconclusive*; risk indicator ≠ model score ≠ reliability; `aiProbability` is `null` unless a model is calibrated (the shipped one is not).
- Audio UI: playback, waveform + spectrogram with suspicious-segment highlighting and click-to-seek, risk meter, signal chart, evidence, limitations, stage status, model panel, downloadable report.
- Cyber engine: authorisation declaration, scope grammar (exact / `*.sub` / IP / CIDR≥/24), exclusions that always win, SSRF blocking (private/loopback/link-local/metadata, re-validated at connect time), ownership verification (DNS TXT or well-known file) required for *active* intensity, plan review + explicit approval, progress log, **stop**, time limit, **global kill switch**, partial-result preservation, severity-ranked findings with evidence / impact / remediation / references, executive + technical report.
- Investigations workspace: link audio analyses & assessments, evidence, notes, timeline, report.
- Audit trail (append-only table) surfaced on the Activity page; notifications.

## Test results

```
npm test
  API  (vitest + supertest):  77 passed, 1 skipped (AMR encoder absent) — audio, cyber, auth/db, local mode/live TLS, training/models/thresholds
  Web  (vitest + RTL)      :  31 passed
  ML   (pytest, synthetic) :  31 passed  — metrics, calibration, leakage-safe splits, augmentation, tool runs
  QA   (npm run qa)        :  0 issues across 13 pages × 2 viewports (errors, requests, overflow, a11y)
npm run typecheck           :  clean (strict TypeScript, both workspaces)
npm run build               :  clean
```
Covered: valid/invalid/empty/oversized/corrupt MP4, extraction + full pipeline, model-unavailable behaviour, confidence handling, audio reports; invalid targets, SSRF ranges, scope + exclusions, authorisation workflow, ownership verification, job creation, stop (queued and running), time limit, kill switch, Metasploit allowlist, Metasploit/Nmap parsers, plan skipping, report generation; auth, CSRF, RBAC, org isolation, Zod validation, DB constraints; UI rendering, error/empty states, safe Markdown, form guards. The TLS checks were exercised against a real local HTTPS server (self-signed cert, hostname mismatch, missing HSTS/CSP). The microphone flow and one-form website scan were driven end to end in headless Chrome. Mobile layout was checked in headless Chrome (no horizontal overflow at 390 px).

## Known limitations (read before relying on it)

- **Training/calibration tooling is verified for correctness, not for accuracy.** Its tests use synthetic audio and a random model; the UI flow was exercised end to end with a handful of placeholder clips (then deleted). No claim is made that fine-tuning will improve detection on your audio until you run it on a real dataset.
- **Audio detection is probabilistic and unvalidated.** The model is uncalibrated, trained on a narrow set of TTS voices, and showed a false positive on a genuine clip. Heuristic thresholds are *not* benchmarked. ION never calls audio "authentic", only "likely authentic (not proven)". **Voice cloning vs. other synthesis cannot be separated without a reference voice**, so `potential_voice_cloning` exists in the schema but is not emitted.
- Only the first 300 s (`MAX_ANALYSIS_SECONDS`) of audio are analysed; the JS DSP is not optimised for hours-long files.
- **Metasploit and Nmap were not installed on the build machine.** Their adapters, allowlists, argument validation and output parsers are unit-tested with fixtures, but a live `msfconsole`/`nmap` run has *not* been exercised. When absent, ION reports them as unavailable and (for ports) falls back to a built-in TCP-connect check. Nothing is simulated.
- Port inventory and Metasploit run only against IPs **explicitly listed in scope** (so resolving to a shared/CDN address never expands testing).
- Certificate signature-algorithm checks are not implemented (Node 20's TLS API doesn't expose it).
- Single-node: in-process job queue and kill switch; in-memory rate limiter; SQLite. Restarting marks in-flight jobs *failed*.
- Microphone test used Chrome's fake audio device (a test tone), not a real voice — try it with your own mic. Real-site scanning was **not** run against any third-party site; only DNS lookups against a public domain and the local lab/TLS servers.
- No password reset/MFA/SSO, no user disable UI, no retention/deletion policy for uploaded media, no malware scanning of uploads beyond container validation (they are parsed only by FFmpeg/FFprobe with a restricted protocol whitelist).
- Docker files are provided but **untested** (Docker unavailable in the build environment).
- Demo data is real output from sample media/lab target, flagged `DEMO`; the sample voices come from the third-party `deepfake-audio-detector` repo (check its licence for redistribution).

## Configuration

See [`.env.example`](.env.example). Notable: `ALLOW_PRIVATE_TARGETS` (default **false**; the demo lab needs `true`), `INFERENCE_URL`, `NMAP_PATH`, `MSF_PATH`, `MAX_UPLOAD_MB`, `COOKIE_SECURE` (set true behind HTTPS), `BOOTSTRAP_ADMIN_PASSWORD`.

## AI model configuration

`services/inference/app.py` registers adapters. The default one wraps `../deepfake-audio-detector/model/model-1.keras` (override with `ION_KERAS_MODEL`). That file is legacy HDF5 despite its extension; the adapter loads it through an `.h5` symlink without modifying it. To add a model, implement an adapter class with `status()` and `predict()` in the service and a matching `ModelAdapter` in `apps/api/src/audio/models.ts`.

## API (all under `/api`, cookie session + `x-csrf-token` on mutations)

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/login` · `GET /auth/me` · `POST /auth/logout` |
| Audio | `POST /audio` (multipart `media`) · `GET /audio` · `GET /audio/:id` · `GET /audio/:id/audio` · `POST /audio/:id/rerun` |
| Assessments | `GET /assessments/meta` · `POST /assessments` · `GET /assessments[/:id]` · `POST /assessments/:id/verify` · `/approve` · `/stop` |
| Investigations | `GET/POST /investigations` · `GET/PATCH /investigations/:id` · `/links` · `/notes` · `/evidence` · `/report` |
| Reports | `GET /reports` · `GET /reports/:id` · `POST /reports` · `GET /reports/:id/download?format=md|html` |
| Other | `GET /dashboard` · `GET/POST /assets` · `GET /activity` · `GET /notifications` · `GET /settings` · `POST /settings/kill-switch` · `POST /settings/users` |

## Repository layout

```
ion/
  apps/api/        Express API  (src/{audio,cyber,routes,reports,db,middleware,seed}, test/)
  apps/web/        React console (src/{pages,components,lib})
  services/inference/  FastAPI + Keras adapter
  docs/screenshots/    screenshots of the running app
  demo/media/          generated demo MP4s (git-ignored)
  ARCHITECTURE.md  ION_BUSINESS_PRESENTATION.md
```
The earlier "Dual-Vanguard V4" prototype and the two cloned repos in the parent directory are untouched.

## Roadmap

Validate and calibrate detection on a labelled benchmark; add further model adapters (ensemble) and reference-voice comparison; live-verify Metasploit/Nmap integrations in an isolated worker image; BullMQ/Redis + Postgres; MFA/SSO; retention policies; scheduled assessments and trend history; PDF export; API keys for integrations.
