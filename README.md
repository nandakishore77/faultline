# FaultLine — API Chaos, Race-Condition & Regression Reliability Platform

[![FaultLine CI](https://github.com/nandakishore77/faultline/actions/workflows/ci.yml/badge.svg)](https://github.com/nandakishore77/faultline/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live_Demo-Vercel-indigo?style=flat&logo=vercel)](https://faultline-ashen.vercel.app)

FaultLine is a developer-infrastructure control center that detects **TOCTOU double-spend race conditions**, **unhandled 500 crashes under edge-case payloads**, **JWT/auth leaks**, **missing idempotency guards**, **multi-step workflow partial commits**, and **JSON schema contract drift** before code reaches production.

### Live Public Deployment
- **Web Studio (Vercel):** https://faultline-ashen.vercel.app *(Click **One-Click Demo Login** — Render free-tier services may take ~30s to wake on the first request)*
- **Orchestrator API (Render):** https://faultline-orchestrator-2nmy.onrender.com/api/health
- **Chaos Engine (Render):** https://faultline-chaos-engine.onrender.com/health
- **MiniWallet Target Sandbox (Render):** https://faultline-sandbox.onrender.com/api/health

> **30-Second Recruiter Walkthrough:** Open the Live Demo → click **One-Click Demo Login (Nanda Kishore)** → open **Buggy Demo Sandbox** → run **1. Break Wallet (15x Race Attack)** to view the millisecond TOCTOU Waterfall & fix pattern → flip to **HARDENED MODE**, re-run, and export your **Compliance Audit PDF**.

---

## Architecture

```mermaid
flowchart LR
  UI["React + Vite + Tailwind UI (:5173)"] -- "REST + Socket.io" --> Orch["Node.js + Express Orchestrator (:5000)"]
  Orch -- "BullMQ / Worker Pool" --> Chaos["Python FastAPI Chaos Engine (:8000)"]
  Chaos -- "Live Telemetry Webhook" --> Orch
  Orch -- "Mongoose + 30d TTL" --> DB[("MongoDB")]
  Chaos -- "asyncio.Barrier + httpx Bursts" --> Target["Target API / MiniWallet Sandbox (:5050)"]
  SDK["@faultline/trace-recorder"] -- "Golden Trace Ingest (x-api-key)" --> Orch
  CI["GitHub Action (@faultline/cli)"] -- "POST /api/ci/gate" --> Orch
```

### Monorepo Layout

| Path | Stack | Responsibility |
| :--- | :--- | :--- |
| `apps/web` | React 18, Vite, Tailwind v4, Socket.io | Overview Dashboard, Chaos Lab, Millisecond Waterfall, Demo Sandbox, TraceReplay v2, Workflow Chaos v3, AI Stats & Queue v3 |
| `services/orchestrator` | Node.js, Express, Mongoose, BullMQ, PDFKit, Zod, Helmet | Auth (`JWT` + SHA-256 `x-api-key`), SSRF & `.well-known` guardrails, rate limiting, Socket.io relay, TraceReplay, CI Gate & PDF Audit |
| `services/chaos-engine` | Python, FastAPI, `asyncio`, `httpx`, Pydantic | Microsecond race bursts (`asyncio.Barrier`), 12-vector payload fuzzer, JWT expiry probe, retry storm, workflow chaos & `p95/p99` Z-score anomaly engine |
| `services/sandbox` | Node.js, Express | Built-in **MiniWallet Target API** (Vulnerable vs. Hardened + `v1.4` vs. `v2-drift` Checkout endpoint) |
| `packages/trace-recorder` | Zero-dep ESM middleware | `@faultline/trace-recorder` passively captures 2xx JSON schemas into Golden Traces with PII redaction |
| `packages/cli` | Zero-dep Node CLI | `@faultline/cli` (`faultline-gate`) runs Chaos Probes + TraceReplay in GitHub Actions PRs |

---

## Local Setup

### Prerequisites
- Node.js `>= 20`
- Python `>= 3.12`
- MongoDB running locally on `127.0.0.1:27017` (or a MongoDB Atlas URI)

### 1. Configure Environment
```bash
cp .env.example .env
```

### 2. Install Dependencies
```bash
npm --prefix services/sandbox install
npm --prefix services/orchestrator install
npm --prefix apps/web install

python -m venv services/chaos-engine/.venv
# Windows:
services\chaos-engine\.venv\Scripts\python.exe -m pip install -r services/chaos-engine/requirements-dev.txt
```

### 3. Run All Services
```bash
npm run dev
```
Open **`http://localhost:5173`** and click **One-Click Demo Login (Nanda Kishore)**.

---

## Testing & Verification

| Suite | Command | Coverage |
| :--- | :--- | :--- |
| Node unit tests (Orchestrator + SDK) | `npm test` | Schema diffing, SSRF guardrails, health scoring, Zod validation, payload redaction |
| Python unit tests (Chaos Engine) | `cd services/chaos-engine && .venv/Scripts/python -m pytest -v` | Fuzz mutator, TOCTOU overlap analyzer, 500/JWT/retry analyzers, FastAPI health |
| Frontend production bundle | `npm run build` | Vite + React + Tailwind production build |
| Full E2E integration (requires live MongoDB) | `node scripts/smoke-test.mjs` & `node scripts/smoke-test-phase2.mjs` | Live race attack, hardened lock, SDK ingest, TraceReplay drift, CI gate exit codes |

---

## Core API Endpoints (`services/orchestrator`)

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/demo` | Public | User registration, login, and seeded demo login |
| `GET/POST/DELETE /api/auth/api-keys` | `Bearer` JWT | Manage SHA-256 hashed SDK & CI API keys |
| `GET/POST/PATCH /api/projects` | `Bearer` / `x-api-key` | Manage target API projects |
| `POST /api/projects/:id/verify-domain` | `Bearer` | Verify `/.well-known/faultline-verify.txt` ownership token |
| `POST /api/projects/:id/import-openapi` | `Bearer` | Import OpenAPI 3.x JSON endpoints and sample bodies |
| `POST /api/runs/launch` | `Bearer` | Validate target via SSRF guardrails, trigger Python probe, save trace |
| `GET /api/runs`, `GET /api/runs/:id` | `Bearer` | List runs and inspect full millisecond traces |
| `POST /api/golden-traces/ingest`, `POST /api/golden-traces/record-live` | `Bearer` / `x-api-key` | Store baseline JSON response schema contracts |
| `POST /api/golden-traces/:id/replay` | `Bearer` / `x-api-key` | Replay contract live and detect `FIELD_RENAMED`, `FIELD_REMOVED`, `TYPE_CHANGED` |
| `POST /api/ci/gate` | `Bearer` / `x-api-key` | Execute Chaos Probes + Golden Trace Replay for PR merge gating |
| `GET/POST /api/workflows`, `/api/workflows/launch` | `Bearer` / `x-api-key` | Run chained multi-step workflows with mid-flow chaos injection |
| `GET /api/analytics/anomalies`, `/api/analytics/queue` | `Bearer` / `x-api-key` | Python `p50/p95/p99` Z-score anomaly stats & BullMQ/worker pool status |
| `GET /api/reports/:projectId/audit.pdf` | `Bearer` / `x-api-key` | Download structured Compliance & Reliability Audit PDF (`pdfkit`) |

---

## Security & Abuse Guardrails
- **SSRF Protection:** Blocks cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`) and private non-localhost RFC1918 networks via DNS resolution checks.
- **Domain Ownership:** External staging domains require a matching token at `/.well-known/faultline-verify.txt` before probes are allowed.
- **Rate Limits & Caps:** Auth and probe-launch endpoints are rate-limited; burst concurrency is capped at 50 threads; `JWT_SECRET` fails fast in `NODE_ENV=production` if left at the dev default.

---

## Phase 2 SDK & GitHub PR Gate

### Express Middleware (`@faultline/trace-recorder`)
```js
import { faultlineTraceRecorder } from "@faultline/trace-recorder";

app.use(
  faultlineTraceRecorder({
    apiKey: process.env.FAULTLINE_API_KEY,
    projectId: process.env.FAULTLINE_PROJECT_ID,
    orchestratorUrl: process.env.FAULTLINE_URL || "http://127.0.0.1:5000",
  })
);
```

### GitHub Actions PR Gate (`.github/workflows/faultline-gate.yml`)
Set repository secrets `FAULTLINE_URL`, `FAULTLINE_API_KEY`, `FAULTLINE_PROJECT_ID`, and `TARGET_BASE_URL`. On every PR, `faultline-gate` runs Chaos Probes + Golden Trace Replay, posts a summary PR comment, and exits `1` if race bugs or contract drifts are found.

---

## Phase 3 Distributed Scale & AI Stats (v3.0)
- **Redis / BullMQ Worker Queue:** Set `REDIS_URL` (or run `docker compose up`) to dispatch chaos jobs through BullMQ (`services/orchestrator/src/worker.js`) across multiple Python Chaos Engine replicas (`CHAOS_ENGINE_URLS`). Locally without Redis, FaultLine falls back seamlessly to an in-process concurrent worker pool.
- **Docker Compose Multi-Worker Stack:** Run `docker compose up --build` using [docker-compose.yml](docker-compose.yml) to spin up MongoDB, Redis, 2 Python Chaos Engine replicas, BullMQ `queue-worker`, Orchestrator, Sandbox, and Nginx React Web UI.
- **p95/p99 Statistical Anomaly Engine:** Uses Modified Z-scores (MAD), linear trend slopes, and error-rate jumps in [anomaly.py](services/chaos-engine/app/anomaly.py).
- **Multi-Step Workflow Chaos & PDF Audit:** Chain dependent API calls with mid-flow fault injection (`drop_auth`, `delay_ms`, `duplicate_burst`, `corrupt_field`) and export binary compliance PDFs (`GET /api/reports/:projectId/audit.pdf`).

---

## Cloud Deployment (MongoDB Atlas + Render + Vercel)
1. **MongoDB Atlas:** Create a free M0 cluster, allow `0.0.0.0/0`, and copy `MONGODB_URI`.
2. **Render:** Deploy [render.yaml](render.yaml) (multi-stage Dockerfiles for `faultline-chaos-engine`, `faultline-sandbox`, and `faultline-orchestrator`). Set `MONGODB_URI` and `CLIENT_ORIGIN`.
3. **Vercel:** Import `apps/web` ([apps/web/vercel.json](apps/web/vercel.json) included) with `VITE_API_URL` and `VITE_SANDBOX_URL` pointing to your Render URLs, then update `CLIENT_ORIGIN` on Render to your Vercel domain.
