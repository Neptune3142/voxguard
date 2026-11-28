# ION — Investor & Customer Presentation Blueprint

> **How to use this file.** Each `## Slide N` block is one slide: *core message*, *on-slide bullets*, *suggested visual*, *speaker notes*. Keep on-slide text to the bullets. Section 17 onward is the supplementary business analysis (appendix slides / Q&A prep).
> **Evidence rule.** No market-size or loss statistics are quoted here because none have been sourced for this document. Every number that appears is either (a) measured from the working prototype, or (b) explicitly labelled **ASSUMPTION** and listed in §24 as something to validate before investor use.
> **Product screenshots** for visuals are in `docs/screenshots/` (captured from the running app).

---

## Slide 1 — ION

**Core message:** *Digital trust, in one place: know what you're hearing, know what you're exposing.*

- **ION** — AI Fraud Intelligence & Cybersecurity
- A unified platform for **audio authenticity** and **cyber risk**
- One investigation workspace · one evidence trail · one report

**Suggested visual:** Dark glass hero panel with the ION mark; split-screen of the audio spectrogram (left, violet) and the findings view (right, cyan). Use `docs/screenshots/04-audio-result-spliced.png` and `06-cyber-assessment.png`.

**Speaker notes:** Open with the idea, not the technology: organisations are being asked to trust voices and systems they can't easily verify. ION gives investigators and security teams evidence they can act on — with honest uncertainty.

---

## Slide 2 — The Problem

**Core message:** *Trust signals are breaking, and the tools to check them are scattered.*

- **AI voice cloning** makes convincing impersonation cheap and fast
- **Audio impersonation** targets payments, support lines and executives
- **Fraudulent media** spreads faster than it can be verified
- **Exposed systems** remain a steady route for attackers
- **Fragmented tools:** audio checks, scanners and case notes live in different places, with no shared evidence

**Suggested visual:** Four icons (voice, media, server, spreadsheet-of-tools) converging on a question mark.

**Speaker notes:** The pain isn't only detection, it's *investigation*: the analyst has a suspicious call recording on one side and a possibly exposed login portal on the other, and no common record. We have not included loss statistics here; if you want them, cite a specific, current source on the slide.

---

## Slide 3 — Why Now?

**Core message:** *Generative AI lowered the cost of deception while attack surfaces keep growing.*

- Voice synthesis quality and accessibility have risen sharply
- Remote and digital-first business moved more decisions onto calls and video
- Public-facing apps, APIs and SaaS multiply the external attack surface
- Buyers want **fewer tools and clearer evidence**, not more dashboards
- Open-source detection models and mature security tooling now make a **composed** product feasible for a small team

**Suggested visual:** Simple timeline arrow: "cheap synthesis" → "more remote decisions" → "more exposed assets" → "demand for verification".

**Speaker notes:** Keep this qualitative. Avoid quoting percentages or dollar figures unless you can footnote a primary source. The honest claim is directional.

---

## Slide 4 — Our Solution

**Core message:** *One platform, two intelligence engines, one trail of evidence.*

- **Engine A — Audio Fraud Intelligence:** explainable analysis of audio inside MP4 video
- **Engine B — Cyber Assessments:** scoped, authorised, non-destructive external assessments
- **Shared layer:** investigations, evidence, reports, users, notifications, audit trail
- Probabilistic by design: *we show uncertainty instead of hiding it*

**Suggested visual:** Two-column diagram — Engine A / Engine B — feeding a central "Investigation" hub, then "Report".

**Speaker notes:** Stress the honesty principle early; it's a differentiator with risk-averse buyers (banks, legal, insurers) who distrust "99% accurate" claims.

---

## Slide 5 — Audio Fraud Intelligence

**Core message:** *Turn a suspicious recording into evidence an investigator can defend.*

- Upload an MP4 → audio extracted and normalised
- **Multi-signal analysis:** spectral/MFCC features, prosody, noise floor, speech segmentation, **splice/edit detection**, plus a **pretrained AI-speech model**
- Output: **risk indicator**, *separate* model score and **reliability**, timeline of suspicious segments, evidence list, limitations, recommendations
- Click a flagged timestamp → jump to it in the player
- Never states "authentic" — only *"likely authentic (not proven)"*

**Suggested visual:** `docs/screenshots/04-audio-result-spliced.png` (waveform + spectrogram with highlighted segments, risk meter).

**Speaker notes:** In the prototype the spliced demo file was flagged *Manipulation suspected* (noise-floor step at the join), and a known synthetic clip was flagged *Potential AI-generated*. A genuine human clip came back *Inconclusive* because the model over-scored it — and ION shows that disagreement. That's a feature: it prevents false certainty. These are 3 sample files, not a validation.

---

## Slide 6 — Cybersecurity Assessments

**Core message:** *Understand your external security posture — safely and with a paper trail.*

- Declare **scope, exclusions, authorisation and intensity** before anything runs
- Review the **plan**, then explicitly **approve**; **stop** or **kill-switch** at any time
- Checks: DNS/email authentication, TLS, HTTP headers & cookies, exposed files, technology inventory; optional port inventory and **read-only Metasploit scanner modules** when installed
- **No exploitation, no credential attacks, no payloads**
- Severity-ranked findings with evidence, business impact and remediation

**Suggested visual:** `docs/screenshots/06-cyber-assessment.png` and the plan screen (`07-…`).

**Speaker notes:** The prototype assessed a deliberately misconfigured local lab target and found 12 issues, including an exposed `.env` file (critical). Be candid: Metasploit and Nmap integrations are built and unit-tested but were not run live on the build machine; a pilot environment is the next step.

---

## Slide 7 — One Platform, Two Engines

**Core message:** *Shared investigations beat separate tools.*

- **Same case:** link a voice-clone recording and the portal it referenced
- **Same evidence:** hashes, notes, files, timeline
- **Same reports:** forensic, assessment and investigation reports in one place
- **Same governance:** users, roles, organisation isolation, audit trail
- **Separate risk dimensions:** audio authenticity and cyber exposure are shown side by side, never merged into a made-up combined score

**Suggested visual:** Venn-style diagram: two engines overlapping in "Investigation · Evidence · Reports · Audit".

**Speaker notes:** The "no combined score" point shows rigour. A fraud team and a security team can share a case without pretending the two risks are the same thing.

---

## Slide 8 — Product Demonstration

**Core message:** *Two short journeys, one console.*

**Journey A — Audio**
MP4 upload → audio analysis → risk assessment → evidence → report

**Journey B — Cyber**
Authorised target → assessment → findings → remediation → report

- Everything shown in the demo is produced by the real pipeline on sample media and a local lab target, labelled **DEMO** in the product
- Demo script: `npm run demo`, then walk Overview → Audio result → Assessment → Investigation → Report

**Suggested visual:** Two horizontal flow strips with screenshots 03→04→11 and 08→06→11.

**Speaker notes:** Run it live if possible; it takes under a minute after setup. If a model or tool is unavailable the UI says so (system status panel) — show that too.

---

## Slide 9 — Target Customers

**Core message:** *Start where the pain and the buying authority are clearest.*

**Beachhead (prioritised hypothesis):** fraud-investigation and trust & safety teams at **financial institutions, insurers and payment firms**, plus **boutique cybersecurity consultancies** who need a defensible workflow.

| Segment | Why they fit | Priority |
|---|---|---|
| Fraud / investigations teams (banks, insurers, fintech) | Call recordings and video evidence; need defensible, explainable reports | **1** |
| Cybersecurity consultancies / MSSPs | Want repeatable, scoped, branded assessment reports | **1** |
| Legal & investigative firms | Need evidence handling and clear limitations | 2 |
| Media & digital platforms (verification desks, moderation) | Triage suspicious clips at volume | 2 |
| SMEs / enterprises | Periodic external posture checks | 3 (needs simpler packaging) |

**Suggested visual:** Concentric rings: beachhead in the centre, expansion outward.

**Speaker notes:** This is a hypothesis to test with interviews (see §24), not a market-size claim. Choose one primary beachhead for the first 10 design partners.

---

## Slide 10 — Business Model

**Core message:** *Recurring revenue for the platform; usage and services where value is concentrated.*

- **SaaS subscription** (seats + included analyses/assessments)
- **Per-analysis / per-assessment** overage and pay-as-you-go
- **Enterprise licence** (SSO, retention controls, private deployment, SLA)
- **Assessment packages** (e.g. quarterly external posture)
- **API access** for platforms embedding audio checks
- **Professional services:** expert review of borderline audio, remediation support
- **White-label** for consultancies

**Trade-offs**

| Model | Pro | Con |
|---|---|---|
| Subscription | Predictable revenue, simple budgeting | Needs steady value delivery each month |
| Usage-based | Aligns with volume, low entry barrier | Revenue volatility; harder forecasting |
| Enterprise contract | Large, sticky deals; funds security/compliance work | Long sales cycles, custom demands |
| Services | High margin per hour, builds trust and data | Doesn't scale linearly; keep as a wedge |

**Suggested visual:** Three-tier pricing cards (see §17) with a usage meter.

**Speaker notes:** Lead with subscription + included usage; use services to win early design partners; add enterprise features once there is pull.

---

## Slide 11 — Competitive Positioning

**Core message:** *Not "better detection" — better **investigation**: honest, explainable, and unified.*

| | Standalone audio deepfake detectors | Standalone assessment / vuln platforms | **ION** |
|---|---|---|---|
| Core job | Score a clip | Scan assets, list vulns | **Investigate** both, with shared evidence |
| Typical output | Score / label | Findings list | Findings + explainable evidence + reports + audit trail |
| Cross-domain case workflow | Usually not the focus | Usually not the focus | **Yes** |
| Uncertainty handling | Varies by vendor | n/a | Explicit: risk ≠ model score ≠ reliability |

- **Honest caveat:** this table characterises *categories*, not named competitors. We have **not** benchmarked ION against any vendor; do not claim superiority on detection accuracy.
- Real differentiation today = **workflow unification, explainability, and safety-by-design controls**
- Detection quality is the thing most in need of proof (see roadmap)

**Suggested visual:** Positioning map: X = single-purpose ↔ unified investigation; Y = black-box score ↔ explainable evidence. Place categories, not logos.

**Speaker notes:** If asked "are you more accurate?", answer: "We haven't claimed that. Our first milestone is independent validation on a labelled benchmark; today we compete on explainability and workflow."

---

## Slide 12 — Commercial Value

**Core message:** *Faster, better-documented investigations and clearer risk visibility.*

- **Reduce fraud exposure** by flagging suspicious audio for out-of-band verification (not by promising prevention)
- **Faster investigation:** analysis in seconds on a laptop-class CPU for short clips (prototype observation: ~0.3 s for an 18 s clip after model warm-up; first load ~9 s)
- **Centralised evidence:** hashes, notes, timeline, reports in one case
- **Improved risk visibility:** severity-ranked exposure with remediation roadmap
- **More accessible assessments:** guided, scoped workflow for teams without a full red team
- **Less manual workload:** auto-generated reports

**Suggested visual:** Before/after: scattered tools and spreadsheets → one case view.

**Speaker notes:** Do not promise that ION prevents all fraud or breaches. It improves detection, triage and documentation. Quantified ROI needs pilot data (§24).

---

## Slide 13 — Technology & Defensibility

**Core message:** *A composable, safety-first architecture — with defensibility that must be earned over time.*

- **Multi-signal audio analysis** with a pluggable model-adapter layer
- **Forensic feature extraction** (spectral, MFCC, prosody, splice detection)
- **Security-tool orchestration** behind strict scope, allowlists and approvals
- **Evidence-based reporting** and an audit trail
- **Modular architecture:** web app · API · inference service · job runner · storage
- **Potential moats (to be built):** workflow integration and switching costs · proprietary labelled evaluation data · calibration and model evaluation discipline · customer trust and compliance posture

**Suggested visual:** Layered architecture diagram (see `ARCHITECTURE.md` §1).

**Speaker notes:** Today the models and tools are open-source/standard; the code is not a moat by itself. Be explicit: defensibility comes from validated performance, integrations and trust.

---

## Slide 14 — Roadmap

**Core message:** *Prove it, harden it, integrate it, then scale it.*

| Phase | Focus | Exit criteria |
|---|---|---|
| **1 · Functional MVP** *(this build)* | Both engines, shared investigations, reports, security controls, demos | Working end-to-end; tests green |
| **2 · Detection validation & integrations** | Labelled benchmark, calibration, more models, reference-voice comparison; live-verify Metasploit/Nmap in an isolated worker; Postgres + queue | Published error rates; design-partner pilots |
| **3 · Enterprise workflows & APIs** | SSO/MFA, retention policies, scheduled assessments, API keys, webhooks, case-management integrations, PDF export | First paid enterprise deployments |
| **4 · Commercial scaling** | Multi-region/hosting options, partner channel, white-label, compliance attestations (e.g. SOC 2 readiness) | Repeatable sales motion |

**Suggested visual:** Four-step staircase.

**Speaker notes:** Be explicit that Phase 2 is the gate for any accuracy claims.

---

## Slide 15 — Vision

**Core message:** *Help organisations establish trust in digital communications and see their cyber risk clearly.*

- From **"is this voice real?"** to **"what happened, and what's exposed?"**
- One platform, honest about uncertainty, safe by design
- Evidence that stands up to scrutiny

**Closing statement:** **"ION: trust, verified — with the evidence to show why."**

**Suggested visual:** Full-bleed glass hero with the ION mark; single line of text.

**Speaker notes:** End by restating the ask: design partners now; validation funding next.

---

# Supplementary business analysis

> All figures below are **ASSUMPTIONS / ESTIMATES** for planning, not market research. They exist to structure the conversation and must be validated (§24).

## 17. Proposed pricing tiers (ASSUMPTION)

| Tier | For | Includes | Indicative price |
|---|---|---|---|
| **Starter** | Small teams / consultancies | 3 seats, 50 audio analyses/mo, 2 assessments/mo, standard reports | ~$400–600 / month |
| **Professional** | Fraud & security teams | 10 seats, 500 analyses/mo, 10 assessments/mo, API, investigations, white-label reports | ~$2,000–3,500 / month |
| **Enterprise** | Banks, insurers, platforms | SSO/MFA, retention controls, private/VPC deployment, SLA, expert-review credits | Annual contract, custom (est. $40k+/yr) |
| **Usage add-ons** | All | Extra analyses, extra assessments, expert review | Per-unit, priced to protect margin |

*Rationale:* price on value to investigators (time saved, documented evidence) rather than raw compute, which is cheap.

## 18. Estimated infrastructure costs & cost drivers (ESTIMATES)

Observed in the prototype (dev laptop, CPU only): audio pipeline ≈ **0.3 s** for an 18 s clip after warm-up; model cold-start ≈ **9 s**; Python/TensorFlow image is large (≈1.5 GB install). Everything else below is an estimate.

| Cost driver | Notes | Direction |
|---|---|---|
| Compute for inference | CPU suffices for short clips; GPU only if heavier models/ensembles are added | Low → moderate |
| Storage | Original MP4s retained as evidence; dominant at scale; retention policy matters | Grows with customers |
| Egress / bandwidth | Video uploads | Moderate |
| Assessment workers | Isolated, network-restricted workers; outbound scan traffic | Low per assessment |
| Security & compliance | Pen-tests, audits, SOC 2 readiness, insurance | **Largest fixed cost** |
| People | Detection research/ML evaluation, security engineering, support, sales | **Largest overall** |
| Labelled data / evaluation | Building and licensing benchmark data | Significant, strategic |

## 19. Potential gross-margin structure (ASSUMPTION)

- **Software subscriptions & API:** target **70–85%** gross margin once hosted (compute + storage are small relative to price)
- **Usage-based audio analysis:** similar, but sensitive to storage retention
- **Professional services / expert review:** **30–50%** (labour-heavy)
- Blended margin depends on keeping services below a minority share of revenue

## 20. Customer acquisition & go-to-market

1. **Design partners (first 5–10):** hand-picked fraud-investigation teams and security consultancies; free/discounted pilots in exchange for labelled feedback and case studies
2. **Founder-led sales** into the beachhead; concise, honest demos (`npm run demo`)
3. **Channel:** consultancies/MSSPs (white-label assessments), insurance brokers/cyber-insurers as referral partners
4. **Content:** transparent evaluation write-ups ("what ION can't tell you") to build credibility with risk-averse buyers
5. **Compliance-led trust:** security whitepaper, SOC 2 readiness, data-handling policy
6. **Expansion:** land with one engine, expand to the other within the same account

## 21. Risks

| Risk | Mitigation |
|---|---|
| **Detection accuracy / false positives & negatives** (already observed a false positive on a genuine clip) | Benchmark & calibrate; keep human-in-the-loop; never claim certainty; show reliability |
| **Arms race** with generative models | Pluggable models, continuous evaluation, ensemble |
| **Misuse of the assessment engine** | Authorisation declaration, scope guard, ownership verification, read-only tooling, kill switch, audit trail |
| **Liability** if a result is relied upon | Clear limitations in product and contracts; expert-review tier |
| **Data sensitivity** (voice = biometric-adjacent) | Retention controls, encryption, regional hosting, DPA |
| **Open-source model licensing** | Review each model/dataset licence before commercial use |
| **Single-node prototype** | Phase 2–3 hardening (Postgres, queue, isolated workers) |

## 22. Regulatory & compliance considerations (to confirm with counsel)

- **Privacy/data protection** (e.g. GDPR/UK GDPR, CCPA): voice recordings may be personal data or biometric-adjacent; define lawful basis, retention, deletion, DPAs, cross-border transfers
- **Consent & recording laws** vary by jurisdiction; customers are responsible for lawful evidence collection
- **Computer-misuse / unauthorised-access laws:** assessments must only target assets the user owns or is authorised to test; ION enforces declarations, scope and verification but does not replace legal agreements
- **Sector rules** (financial services, insurance) on fraud tooling, model risk and explainability
- **AI-specific regulation** (e.g. EU AI Act transparency/risk obligations) — assess classification of the product
- **Evidence admissibility:** ION produces screening evidence, not expert testimony

## 23. Product limitations (be upfront)

- Audio detection is **probabilistic and not yet validated**; the bundled model is **uncalibrated** and narrow
- Cannot distinguish **voice cloning** from other synthesis without a reference voice
- Only first 300 s of audio analysed; single-node, in-process queue
- Metasploit/Nmap adapters built and unit-tested but **not yet run live**; Docker deployment untested
- No MFA/SSO, no PDF export, no media-retention policy yet

## 24. What to validate before presenting to investors

1. **Detection performance:** run a labelled, independent benchmark (diverse generators, codecs, noise, languages); report false-positive/negative rates
2. **Customer discovery:** 15–20 interviews in the beachhead; confirm pain, budget owner, willingness to pay
3. **Pricing:** test the tiers in §17 with design partners (all figures are assumptions)
4. **Unit economics:** measure real compute/storage per analysis and per assessment at realistic file sizes
5. **Live tool integrations:** run Metasploit/Nmap adapters in an isolated worker against authorised targets
6. **Security review:** independent pen-test of ION itself; threat-model the job runner
7. **Legal review:** data protection, recording consent, terms of use for assessments
8. **Competitive research:** primary-source comparison with named vendors (not done here)
9. **Market data:** obtain sourced, current statistics before quoting any market or loss figures

## 25. Revenue opportunities & partnerships

- **Revenue:** subscriptions, usage overage, enterprise licences, assessment packages, API metering, expert-review services, white-label, training/certification for investigators
- **Partnerships:** cyber-insurers and brokers (risk-reduction bundles), MSSPs/consultancies (white-label), contact-centre and fraud-platform vendors (integration), media-verification organisations, academic groups (benchmarks), telecom/voice platforms (API)
