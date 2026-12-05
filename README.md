# FaultLine — API Chaos, Race-Condition & Regression Reliability Platform

Phase 1 (v1.0) + Phase 2 (v2.0) implementation based on `FaultLine_Visual_Blueprint.pdf`.

## Architecture

| Service / Package | Port | Stack | Role |
| :--- | :--- | :--- | :--- |
| `apps/web` | `5173` | React + Vite + Tailwind CSS + Socket.io | Overview Dashboard, Chaos Lab, Millisecond Waterfall, Buggy Demo Sandbox, TraceReplay v2, API Keys |
| `services/orchestrator` | `5000` | Node.js + Express + Mongoose + Socket.io | JWT & `x-api-key` auth, SSRF & `.well-known` guardrails, WebSocket relay, MongoDB traces (30-day TTL), TraceReplay & CI Gate |
| `services/chaos-engine` | `8000` | Python FastAPI + `asyncio` + `httpx` | Microsecond race bursts (`asyncio.Barrier`), Edge Payload Fuzzer, JWT Expiry probe, Retry Storm simulator |
| `services/sandbox` | `5050` | Node.js + Express | Built-in **MiniWallet Target API** (Vulnerable vs. Hardened + `v1.4` vs `v2-drift` Checkout endpoint) |
| `packages/trace-recorder` | — | Zero-dep npm middleware | `@faultline/trace-recorder` captures live Express 2xx JSON schemas into Golden Traces |
| `packages/cli` | — | Zero-dep Node CLI | `@faultline/cli` (`faultline-gate`) runs Chaos Probes + TraceReplay in GitHub Actions PRs |

## Quick Start (Local)

1. Ensure MongoDB is running on `127.0.0.1:27017` (or set `MONGODB_URI` in `.env` to your MongoDB Atlas URI).
2. Start all 4 services together from the repo root:
   ```bash
   npm run dev
   ```
3. Open `http://localhost:5173` and click **One-Click Demo Login (Nanda Kishore)**.

## Phase 2 Usage

### 1. `@faultline/trace-recorder` Express Middleware
```js
import { faultlineTraceRecorder } from "@faultline/trace-recorder";

app.use(
  faultlineTraceRecorder({
    apiKey: process.env.FAULTLINE_API_KEY,
    projectId: process.env.FAULTLINE_PROJECT_ID,
    orchestratorUrl: "http://127.0.0.1:5000",
  })
);
```

### 2. GitHub Actions PR Gate
Copy `.github/workflows/faultline-gate.yml` and set repository secrets `FAULTLINE_URL`, `FAULTLINE_API_KEY`, `FAULTLINE_PROJECT_ID`, and `TARGET_BASE_URL`. On every pull request, `faultline-bot` runs Chaos Probes + Golden Trace Replay, posts a summary comment, and blocks merging if a race bug or schema drift is detected.

### 3. Public Cloud Deployment
- **Database**: Create a free cluster on MongoDB Atlas and copy `MONGODB_URI`.
- **Backend Services**: Deploy `render.yaml` on Render (runs `services/orchestrator`, `services/chaos-engine`, and `services/sandbox` via Dockerfiles).
- **Frontend**: Deploy `apps/web` on Vercel (`apps/web/vercel.json` included) with `VITE_API_URL` and `VITE_SANDBOX_URL` pointing to your Render URLs.
