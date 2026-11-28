# ION — Architecture

## 1. Shape

A modular monolith plus one ML sidecar. Services are separated by *trust and runtime* boundaries (Node vs Python/TensorFlow; app vs. untrusted network targets), not split into needless microservices.

| Module | Location | Responsibility |
|---|---|---|
| Web app | `apps/web` | React/Vite SPA; TanStack Query for server state; Recharts; canvas waveform/spectrogram |
| API & auth | `apps/api/src/{app,routes,middleware}` | Session auth, RBAC, CSRF, Zod validation, rate limits, audit |
| Audio analysis | `apps/api/src/audio` | ingest → FFmpeg → features → model adapter → classification → report |
| Assessment orchestration | `apps/api/src/cyber` | scope guard, checks, tool adapters, job runner |
| Job runner | `cyber/runner.ts`, `audio/pipeline.ts` | bounded in-process queue, abort/timeout/kill switch |
| Inference | `services/inference` | FastAPI; model adapters; only reachable on loopback/private network |
| Database | `apps/api/src/db` | SQLite (WAL), `migrations.ts` (append-only, tracked in `_migrations`) |
| Storage | `DATA_DIR/{uploads,audio}` | originals (0600, random names, never served); extracted WAV (served to owner for playback) |
| Reporting | `apps/api/src/reports` | Markdown generators + safe HTML export |

## 2. Audio pipeline

```
upload ─▶ multer (size cap, random temp name) ─▶ validate: ext+MIME → `ftyp` signature → FFprobe (audio stream, ≥1 s)
       ─▶ SHA-256 ─▶ managed storage ─▶ analysis row (queued) ─▶ [async]
 1 ingestion     recheck stored file + metadata
 2 extraction    ffmpeg -protocol_whitelist file -f mov … -map 0:a:0 -ac 1 -ar 22050 pcm_s16le  (argv, no shell)
 3 preparation   read WAV, peak-normalise
 4 features      STFT 1024/512 · MFCC(13) · spectrogram · waveform · energy VAD · pitch · noise floor ·
                 flatness/flux/jitter/pause/digital-silence heuristics · MFCC-delta + noise-floor splice detector
 5 model         ModelAdapter.status() → predict(): sliding 3.5 s windows → per-window p_ai
                 (unavailable ⇒ stage `skipped`, honest fallback)
 6 classification  see below
 7 report        Markdown stored in `reports`
```

**Classification rules** (`audio/classify.ts`) — designed around *not over-claiming*:
- Splice score ≥ 0.5 ⇒ `manipulation_suspected` (model result noted as additional evidence).
- Model mean ≥ 0.8 ⇒ `potential_ai_generated`; reliability is reduced if heuristics don't corroborate.
- Model ≤ 0.2 **and** heuristics < 0.35 ⇒ `likely_authentic` (labelled "not proven").
- Otherwise `inconclusive`. With no model, heuristics alone can reach at most low-reliability conclusions.
- Three distinct numbers are always kept apart: **risk indicator** (screening, not a probability), **raw model score** (uncalibrated), **reliability** (how much to trust the analysis). `aiProbability` is `null` unless the model reports calibration.
- `potential_voice_cloning` is reserved for a future reference-voice comparison; it is intentionally not emitted today.

## 3. Assessment engine

```
create (planned)  ─ validate target ─ parse scope ─ target must be in scope & not excluded ─ SSRF pre-check
                  ─ store authorisation declaration ─ build plan (what runs / what is skipped & why) ─ audit
verify (optional) ─ DNS TXT `ion-verification=<token>` or /.well-known/ion-verification.txt   (required for `active`)
approve           ─ explicit {confirm:true}; kill switch off; status must be `planned` ─ audit ─ enqueue
run (5 phases)    validation → reconnaissance → assessment → analysis → reporting
                  every connection: ScopeGuard.assert(host) + resolve() (public IPs only) + connect-time lookup re-check
stop / time limit / kill switch ─ AbortController ─ children SIGKILLed ─ partial findings & report kept
```

Intensity gates checks: **passive** (DNS, one TLS handshake, one page request) → **standard** (+ legacy-TLS probe, HTTP→HTTPS, CORS probe, exposed-file GETs) → **active** (+ port inventory, Metasploit scanner modules; needs verified ownership and explicitly in-scope IPs).

**Tool adapters** (`cyber/tools.ts`)
- *Nmap*: optional; `-sT -sV --top-ports 100`, IP-only argument, no NSE scripts. Fallback: built-in TCP connect on ~24 ports.
- *Metasploit*: optional; `msfconsole -q -n -x "use <module>; set RHOSTS <ip> …; run; exit -y"`. The module path must match a hard-coded **allowlist of read-only `auxiliary/scanner/*` modules**; RHOSTS/RPORT are validated; **no exploit/payload/post/brute-force/DoS module can be selected**; no MSF RPC is started or exposed. Output `[+]` lines become *informational* findings.

## 4. Security model

| Concern | Control |
|---|---|
| AuthN | bcrypt (cost 12), random 256-bit session tokens stored **hashed**, httpOnly + SameSite=Lax cookie, timing-equalised login, 10 attempts/15 min |
| AuthZ | roles admin/analyst/viewer enforced per route; organisation scoping on every query |
| CSRF | custom header (`x-csrf-token`, per-session, constant-time compare) on all mutations + SameSite cookie |
| Input | Zod on every body; strict target/scope grammar; JSON body ≤100 kB |
| Uploads | ext + MIME + magic bytes + FFprobe; size cap; random filenames; 0600; originals never served; rejected files deleted; FFmpeg limited to `file` protocol and `mov` demuxer |
| Subprocesses | `spawn` with argv arrays only (never a shell), minimal env, timeouts, output caps, abortable |
| SSRF | private/loopback/link-local/metadata/reserved ranges blocked at creation and at connect time; redirects must stay in scope; `ALLOW_PRIVATE_TARGETS` is opt-in lab mode |
| Scope | allowlist + exclusions; no implicit expansion (resolved IPs are *not* auto-added) |
| Isolation | assessment code never runs in request handlers; kill switch aborts everything; inference service is a separate process bound to loopback |
| Secrets | env only; `.env` git-ignored; bootstrap password printed once; no secrets echoed into findings |
| Headers | Helmet + strict CSP (`default-src 'self'`), frame-ancestors none |
| Audit | `audit_events` for logins, uploads, declarations, approvals, stops, kill switch, report downloads |
| Errors | no stack traces to clients; structured pino logs with cookie redaction |

**Not yet:** MFA/SSO, per-tenant encryption at rest, upload malware scanning, tamper-proof (hash-chained) audit log, network egress policies for the job runner (recommended when deploying).

## 5. Data model (SQLite)

`organisations` ← `users` · `sessions` · `assets` · `investigations` (+ `investigation_links`, `investigation_notes`, `evidence`) · `audio_files` → `audio_analyses` → `audio_model_outputs` · `cyber_assessments` (+ `assessment_scope`, `assessment_jobs`, `findings`) · `reports` · `audit_events` · `notifications` · `system_config`. Foreign keys on, CHECK constraints for enums, indexes on org+time lookups. Demo rows carry `is_demo=1`.

## 6. Scaling path

1. Postgres (swap `db/index.ts`; SQL is conventional). 2. BullMQ/Redis queue with workers in a separate network-restricted image that holds nmap/Metasploit. 3. Object storage for media. 4. Horizontal inference replicas / GPU. 5. Hash-chained audit export to SIEM. 6. Multi-model ensemble with calibration on a labelled benchmark.
