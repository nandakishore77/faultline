import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { faultlineTraceRecorder } from "../packages/trace-recorder/src/index.js";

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

// Use isolated ports so smoke tests never collide with a live `npm run dev` session
const ORCH_PORT = 5100;
const SANDBOX_PORT = 5150;
const CHAOS_PORT = 8100;
const SDK_APP_PORT = 5199;

const ORCH_URL = `http://127.0.0.1:${ORCH_PORT}`;
const SANDBOX_URL = `http://127.0.0.1:${SANDBOX_PORT}`;
const CHAOS_URL = `http://127.0.0.1:${CHAOS_PORT}`;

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
  let targetAppServer;
  try {
    startService("SANDBOX", "node", ["services/sandbox/src/index.js"], rootDir, {
      SANDBOX_PORT: String(SANDBOX_PORT),
    });
    startService(
      "CHAOS-PY",
      venvPython,
      ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(CHAOS_PORT)],
      path.join(rootDir, "services", "chaos-engine")
    );
    startService("ORCHESTRATOR", "node", ["services/orchestrator/src/index.js"], rootDir, {
      PORT: String(ORCH_PORT),
      CHAOS_ENGINE_URL: CHAOS_URL,
    });

    await waitForHealth(`${SANDBOX_URL}/api/health`, "Sandbox");
    await waitForHealth(`${CHAOS_URL}/health`, "Chaos Engine");
    const orch = await waitForHealth(`${ORCH_URL}/api/health`, "Orchestrator");
    assert(orch.mongoConnected, "Orchestrator must connect to MongoDB");

    // 1. Verify API Key authentication (x-api-key)
    const demoKey = "fl_live_demo_9a2c3b4d5e6f7a8b";
    const projRes = await fetch(`${ORCH_URL}/api/projects`, {
      headers: { "x-api-key": demoKey },
    });
    assert(projRes.ok, "API Key auth failed for /api/projects");
    const { projects } = await projRes.json();
    const projectId = projects[0]._id;
    console.log("1. x-api-key authentication PASSED");

    // 2. Test @faultline/trace-recorder middleware against an HTTP server
    const recorder = faultlineTraceRecorder({
      apiKey: demoKey,
      projectId,
      orchestratorUrl: ORCH_URL,
    });

    targetAppServer = http.createServer((req, res) => {
      const expressLikeRes = Object.assign(res, {
        statusCode: 200,
        json(body) {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        },
      });
      recorder(req, expressLikeRes, () => {
        expressLikeRes.json({
          orderId: "ord_101",
          total: 999,
          password: "secret_should_be_redacted",
          customer: { full_name: "Nanda", tier: "pro" },
        });
      });
    });

    await new Promise((resolve) => targetAppServer.listen(SDK_APP_PORT, "127.0.0.1", resolve));
    const middlewareResp = await fetch(`http://127.0.0.1:${SDK_APP_PORT}/api/sdk-test`);
    assert(middlewareResp.ok, "Target app with @faultline/trace-recorder failed");
    await new Promise((r) => setTimeout(r, 600));

    const tracesData = await (
      await fetch(`${ORCH_URL}/api/golden-traces?projectId=${projectId}`, {
        headers: { "x-api-key": demoKey },
      })
    ).json();
    const sdkTrace = tracesData.goldenTraces.find((t) => t.endpoint === "/api/sdk-test");
    assert(sdkTrace, "@faultline/trace-recorder did not ingest /api/sdk-test into MongoDB");
    assert(sdkTrace.sampleResponse?.password === "[REDACTED]", "Expected password to be redacted");
    assert(sdkTrace.expectedSchema?.customer?.full_name === "string", "Expected nested schema capture");
    console.log("2. @faultline/trace-recorder middleware ingest & redaction PASSED");

    await fetch(`${ORCH_URL}/api/golden-traces/${sdkTrace._id}`, {
      method: "DELETE",
      headers: { "x-api-key": demoKey },
    });

    // 3. Test live Golden Trace Replay against Sandbox /api/user/checkout in v1.4 and v2-drift
    await fetch(`${SANDBOX_URL}/api/sandbox/drift-mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schemaMode: "v1.4" }),
    });

    const recordRes = await fetch(`${ORCH_URL}/api/golden-traces/record-live`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": demoKey },
      body: JSON.stringify({
        projectId,
        flowName: "Checkout Golden Flow",
        method: "GET",
        targetUrl: `${SANDBOX_URL}/api/user/checkout`,
      }),
    });
    assert(recordRes.ok, "Failed to record v1.4 Golden Trace baseline");
    const { goldenTrace: checkoutTrace } = await recordRes.json();
    assert(checkoutTrace, "Expected recorded Checkout Golden Trace");

    const passReplay = await (
      await fetch(`${ORCH_URL}/api/golden-traces/${checkoutTrace._id}/replay`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": demoKey },
        body: JSON.stringify({ overrideBaseUrl: `${SANDBOX_URL}/api` }),
      })
    ).json();
    assert(passReplay.status === "PASS" && passReplay.drifts.length === 0, "Expected PASS on v1.4");
    console.log("3. Live TraceReplay (v1.4 clean) PASSED");

    await fetch(`${SANDBOX_URL}/api/sandbox/drift-mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schemaMode: "v2-drift" }),
    });
    const driftReplay = await (
      await fetch(`${ORCH_URL}/api/golden-traces/${checkoutTrace._id}/replay`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": demoKey },
        body: JSON.stringify({ overrideBaseUrl: `${SANDBOX_URL}/api` }),
      })
    ).json();
    assert(
      driftReplay.status === "DRIFT" && driftReplay.drifts.length === 2,
      `Expected 2 drifts, got ${JSON.stringify(driftReplay)}`
    );
    console.log("4. Live TraceReplay (v2-drift) caught FIELD_RENAMED + TYPE_CHANGED");

    // Ensure project OpenAPI endpoints carry correct probe types (e.g. payload_fuzzer for /orders/create)
    const spec = await (await fetch(`${SANDBOX_URL}/openapi.json`)).json();
    await fetch(`${ORCH_URL}/api/projects/${projectId}/import-openapi`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": demoKey },
      body: JSON.stringify({ spec }),
    });

    // 4. Test @faultline/cli CI Gate (expects exit 1 when vulnerable/drifted, exit 0 when hardened + v1.4)
    await fetch(`${SANDBOX_URL}/api/sandbox/mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "vulnerable" }),
    });
    await fetch(`${SANDBOX_URL}/api/sandbox/reset`, { method: "POST" });

    const failGateExit = await new Promise((resolve) => {
      const cli = spawn("node", ["packages/cli/bin/faultline-gate.mjs"], {
        cwd: rootDir,
        env: {
          ...process.env,
          FAULTLINE_URL: ORCH_URL,
          FAULTLINE_API_KEY: demoKey,
          FAULTLINE_PROJECT_ID: projectId,
          TARGET_BASE_URL: `${SANDBOX_URL}/api`,
        },
        stdio: "inherit",
      });
      cli.on("exit", resolve);
    });
    assert(failGateExit === 1, `Expected CI Gate CLI to exit 1 when vulnerable/drifted, got ${failGateExit}`);
    console.log("5. faultline-gate CLI correctly blocked PR (exit code 1) on bugs/drift");

    await fetch(`${SANDBOX_URL}/api/sandbox/mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "hardened" }),
    });
    await fetch(`${SANDBOX_URL}/api/sandbox/drift-mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schemaMode: "v1.4" }),
    });
    await fetch(`${SANDBOX_URL}/api/sandbox/reset`, { method: "POST" });

    const passGateExit = await new Promise((resolve) => {
      const cli = spawn("node", ["packages/cli/bin/faultline-gate.mjs"], {
        cwd: rootDir,
        env: {
          ...process.env,
          FAULTLINE_URL: ORCH_URL,
          FAULTLINE_API_KEY: demoKey,
          FAULTLINE_PROJECT_ID: projectId,
          TARGET_BASE_URL: `${SANDBOX_URL}/api`,
        },
        stdio: "inherit",
      });
      cli.on("exit", resolve);
    });
    assert(passGateExit === 0, `Expected CI Gate CLI to exit 0 when hardened + v1.4, got ${passGateExit}`);
    console.log("6. faultline-gate CLI PASSED (exit code 0) when Hardened + v1.4");

    // Restore MiniWallet project baseUrl to default 5050 so live UI works seamlessly
    await fetch(`${ORCH_URL}/api/projects/${projectId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-api-key": demoKey },
      body: JSON.stringify({ baseUrl: "http://localhost:5050/api" }),
    });

    // Reset sandbox checkout trace status back to PASS
    await fetch(`${ORCH_URL}/api/golden-traces/${checkoutTrace._id}/replay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": demoKey },
      body: JSON.stringify({ overrideBaseUrl: `${SANDBOX_URL}/api` }),
    });

    console.log("\nALL PHASE 2 VERIFICATION CHECKS PASSED!");
  } finally {
    if (targetAppServer) targetAppServer.close();
    for (const c of children) {
      if (!c.killed) c.kill();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
