import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const isWin = process.platform === "win32";
const venvPython = path.join(
  rootDir,
  "services",
  "chaos-engine",
  ".venv",
  isWin ? "Scripts" : "bin",
  isWin ? "python.exe" : "python"
);

const ORCH_PORT = 5200;
const SANDBOX_PORT = 5250;
const WORKER1_PORT = 8200;
const WORKER2_PORT = 8201;

const ORCH_URL = `http://127.0.0.1:${ORCH_PORT}`;
const SANDBOX_URL = `http://127.0.0.1:${SANDBOX_PORT}`;
const W1_URL = `http://127.0.0.1:${WORKER1_PORT}`;
const W2_URL = `http://127.0.0.1:${WORKER2_PORT}`;

const children = [];
function startService(name, cmd, args, cwd, extraEnv = {}) {
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", (d) => {
    const s = d.toString().trim();
    if (s) console.error(`[${name} ERR] ${s}`);
  });
  children.push(child);
  return child;
}

async function waitForHealth(url, label, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${label} did not become healthy at ${url}`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function main() {
  try {
    startService("SANDBOX", "node", ["services/sandbox/src/index.js"], rootDir, {
      SANDBOX_PORT: String(SANDBOX_PORT),
    });
    startService(
      "CHAOS-W1",
      venvPython,
      ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(WORKER1_PORT)],
      path.join(rootDir, "services", "chaos-engine")
    );
    startService(
      "CHAOS-W2",
      venvPython,
      ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(WORKER2_PORT)],
      path.join(rootDir, "services", "chaos-engine")
    );
    startService("ORCHESTRATOR", "node", ["services/orchestrator/src/index.js"], rootDir, {
      PORT: String(ORCH_PORT),
      CHAOS_ENGINE_URLS: `${W1_URL},${W2_URL}`,
    });

    await waitForHealth(`${SANDBOX_URL}/api/health`, "Sandbox");
    await waitForHealth(`${W1_URL}/health`, "Chaos Worker 1");
    await waitForHealth(`${W2_URL}/health`, "Chaos Worker 2");
    const orch = await waitForHealth(`${ORCH_URL}/api/health`, "Orchestrator");
    assert(orch.mongoConnected, "Orchestrator must connect to MongoDB");

    const demoKey = "fl_live_demo_9a2c3b4d5e6f7a8b";
    const headers = { "Content-Type": "application/json", "x-api-key": demoKey };

    const { projects } = await (await fetch(`${ORCH_URL}/api/projects`, { headers })).json();
    const projectId = projects[0]._id;

    // 1. Verify multi-worker queue pool status sees BOTH Python workers ONLINE
    const queueRes = await (await fetch(`${ORCH_URL}/api/analytics/queue`, { headers })).json();
    assert(queueRes.queue.workers.length === 2, "Expected 2 workers in queue pool");
    assert(queueRes.queue.workers.every((w) => w.online), "Expected both Chaos workers online");
    console.log("1. Multi-worker Chaos Queue pool (2 workers online) PASSED");

    // 2. Test queued async job dispatch (202 Accepted)
    await fetch(`${SANDBOX_URL}/api/sandbox/mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "vulnerable" }),
    });
    await fetch(`${SANDBOX_URL}/api/sandbox/reset`, { method: "POST" });

    const asyncResp = await fetch(`${ORCH_URL}/api/runs/launch?async=true`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        projectId,
        method: "POST",
        targetUrl: `${SANDBOX_URL}/api/wallet/transfer`,
        body: { fromUser: "nanda_01", toUser: "merchant_99", amount: 500 },
        probeType: "race_burst",
        concurrency: 8,
        expectedRule: "max_one_success",
      }),
    });
    assert(asyncResp.status === 202, `Expected 202 queued response, got ${asyncResp.status}`);
    const asyncBody = await asyncResp.json();
    assert(asyncBody.queued && asyncBody.jobId, "Expected queued jobId");
    await new Promise((r) => setTimeout(r, 1200));
    console.log(`2. Queued async probe dispatch (${asyncBody.queueMode} ${asyncBody.jobId}) PASSED`);

    // 3. Test Multi-Step Workflow Chaos (Partial Commit Risk on corrupted Step 2)
    await fetch(`${SANDBOX_URL}/api/sandbox/reset`, { method: "POST" });
    const wfResp = await fetch(`${ORCH_URL}/api/workflows/launch`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        projectId,
        name: "Partial Commit Checkout Saga",
        steps: [
          {
            name: "Claim Coupon",
            method: "POST",
            url: `${SANDBOX_URL}/api/coupons/claim`,
            body: { userId: "nanda_01", couponCode: "WELCOME50" },
            faultInjection: "none",
          },
          {
            name: "Create Order (Corrupted)",
            method: "POST",
            url: `${SANDBOX_URL}/api/orders/create`,
            body: { item: "mechanical-keyboard", qty: 1, price: 2499 },
            faultInjection: "corrupt_field",
          },
        ],
      }),
    });
    assert(wfResp.status === 201, `Workflow launch failed with ${wfResp.status}`);
    const { workflow } = await wfResp.json();
    assert(workflow.partialCommitRisk === true, `Expected partialCommitRisk=true, got ${workflow.partialCommitRisk}`);
    console.log("3. Multi-Step Workflow Chaos detected partialCommitRisk PASSED");

    // 4. Test Python p95/p99 Statistical Anomaly Engine
    const anomalyRes = await (
      await fetch(`${ORCH_URL}/api/analytics/anomalies?projectId=${projectId}`, { headers })
    ).json();
    assert(typeof anomalyRes.overallP95Ms === "number", "Expected numeric overallP95Ms");
    assert(Array.isArray(anomalyRes.endpointStats) && anomalyRes.endpointStats.length > 0, "Expected endpointStats");
    console.log(
      `4. Python p95/p99 Anomaly Engine PASSED (analyzed ${anomalyRes.totalRunsAnalyzed} runs, P95=${anomalyRes.overallP95Ms}ms)`
    );

    // 5. Test Binary PDF Compliance Audit Export
    const pdfResp = await fetch(`${ORCH_URL}/api/reports/${projectId}/audit.pdf`, { headers });
    assert(pdfResp.ok, `PDF audit export failed (${pdfResp.status})`);
    assert(pdfResp.headers.get("content-type")?.includes("application/pdf"), "Expected application/pdf header");
    const pdfBuf = Buffer.from(await pdfResp.arrayBuffer());
    assert(pdfBuf.subarray(0, 5).toString("ascii") === "%PDF-", "Expected valid %PDF- binary signature");
    console.log(`5. Binary PDF Compliance Audit Export PASSED (${pdfBuf.length} bytes)`);

    // Restore Sandbox defaults cleanly
    await fetch(`${SANDBOX_URL}/api/sandbox/reset`, { method: "POST" });
    console.log("\nALL PHASE 3 VERIFICATION CHECKS PASSED!");
  } finally {
    for (const c of children) {
      if (!c.killed) c.kill();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
