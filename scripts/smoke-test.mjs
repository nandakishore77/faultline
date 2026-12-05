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

const children = [];
function startService(name, cmd, args, cwd) {
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env },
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
  throw new Error(`${label} did not become healthy at ${url} within ${timeoutMs}ms`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function main() {
  try {
    startService("SANDBOX", "node", ["services/sandbox/src/index.js"], rootDir);
    startService(
      "CHAOS-PY",
      venvPython,
      ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"],
      path.join(rootDir, "services", "chaos-engine")
    );
    startService("ORCHESTRATOR", "node", ["services/orchestrator/src/index.js"], rootDir);

    await waitForHealth("http://127.0.0.1:5050/api/health", "Sandbox");
    await waitForHealth("http://127.0.0.1:8000/health", "Python Chaos Engine");
    const orchHealth = await waitForHealth("http://127.0.0.1:5000/api/health", "Orchestrator");
    assert(orchHealth.mongoConnected, "Orchestrator must be connected to MongoDB");
    console.log("1. All 3 backend services + MongoDB healthy");

    // Demo login
    const loginRes = await fetch("http://127.0.0.1:5000/api/auth/demo", { method: "POST" });
    const loginData = await loginRes.json();
    assert(loginRes.ok && loginData.token, "Demo login failed");
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${loginData.token}`,
    };

    // Get seeded MiniWallet project
    const projRes = await fetch("http://127.0.0.1:5000/api/projects", { headers: authHeaders });
    const { projects } = await projRes.json();
    assert(projects.length >= 1, "Expected seeded project");
    const projectId = projects[0]._id;
    console.log(`2. Authenticated & loaded project: ${projects[0].name}`);

    // Reset sandbox & set vulnerable mode
    await fetch("http://127.0.0.1:5050/api/sandbox/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "vulnerable" }),
    });
    await fetch("http://127.0.0.1:5050/api/sandbox/reset", { method: "POST" });

    // Launch 15x race burst in VULNERABLE mode
    const vulnRaceRes = await fetch("http://127.0.0.1:5000/api/runs/launch", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        projectId,
        method: "POST",
        targetUrl: "http://127.0.0.1:5050/api/wallet/transfer",
        headers: { Authorization: "Bearer demo-valid-token" },
        body: { fromUser: "nanda_01", toUser: "merchant_99", amount: 500 },
        probeType: "race_burst",
        concurrency: 15,
        windowMs: 5,
        expectedRule: "max_one_success",
      }),
    });
    const vulnRace = await vulnRaceRes.json();
    assert(vulnRaceRes.ok, `Vuln race launch failed: ${JSON.stringify(vulnRace)}`);
    assert(vulnRace.run.status === "FAIL", `Expected FAIL in vulnerable mode, got ${vulnRace.run.status}`);
    assert(vulnRace.run.summaryMetrics.successCount > 1, "Expected double-spend > 1 success");
    const sbAfterVuln = await (await fetch("http://127.0.0.1:5050/api/sandbox/state")).json();
    assert(sbAfterVuln.wallets.nanda_01 < 0, `Expected negative balance, got ${sbAfterVuln.wallets.nanda_01}`);
    console.log(
      `3. Vulnerable Race Burst PASSED check: ${vulnRace.run.summaryMetrics.successCount}/15 succeeded, wallet balance=${sbAfterVuln.wallets.nanda_01}`
    );

    // Switch to HARDENED mode, reset wallet, re-run 15x race burst
    await fetch("http://127.0.0.1:5050/api/sandbox/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "hardened" }),
    });
    await fetch("http://127.0.0.1:5050/api/sandbox/reset", { method: "POST" });

    const hardRaceRes = await fetch("http://127.0.0.1:5000/api/runs/launch", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        projectId,
        method: "POST",
        targetUrl: "http://127.0.0.1:5050/api/wallet/transfer",
        headers: { Authorization: "Bearer demo-valid-token" },
        body: { fromUser: "nanda_01", toUser: "merchant_99", amount: 500 },
        probeType: "race_burst",
        concurrency: 15,
        windowMs: 5,
        expectedRule: "max_one_success",
      }),
    });
    const hardRace = await hardRaceRes.json();
    assert(hardRace.run.status === "PASS", `Expected PASS in hardened mode, got ${hardRace.run.status}`);
    assert(hardRace.run.summaryMetrics.successCount === 1, "Expected exactly 1 success in hardened mode");
    const sbAfterHard = await (await fetch("http://127.0.0.1:5050/api/sandbox/state")).json();
    assert(sbAfterHard.wallets.nanda_01 === 0, `Expected balance 0, got ${sbAfterHard.wallets.nanda_01}`);
    console.log("4. Hardened Race Burst PASSED: 1/15 succeeded, 14 rejected, wallet balance=0");

    // Test Payload Fuzzer in Vulnerable vs Hardened
    await fetch("http://127.0.0.1:5050/api/sandbox/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "vulnerable" }),
    });
    const fuzzVuln = await (
      await fetch("http://127.0.0.1:5000/api/runs/launch", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          projectId,
          method: "POST",
          targetUrl: "http://127.0.0.1:5050/api/orders/create",
          body: { item: "mechanical-keyboard", qty: 1, price: 2499 },
          probeType: "payload_fuzzer",
          expectedRule: "no_500",
        }),
      })
    ).json();
    assert(fuzzVuln.run.status === "WARN", `Expected WARN on vulnerable orders fuzz, got ${fuzzVuln.run.status}`);
    console.log(
      `5. Payload Fuzzer caught ${fuzzVuln.run.summaryMetrics.serverErrorCount} 500-crashes in Vulnerable mode`
    );

    // Test JWT Expiry Probe
    const jwtRes = await (
      await fetch("http://127.0.0.1:5000/api/runs/launch", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          projectId,
          method: "GET",
          targetUrl: "http://127.0.0.1:5050/api/users/profile",
          headers: { Authorization: "Bearer demo-valid-token" },
          probeType: "jwt_expiry",
          expectedRule: "strict_401",
        }),
      })
    ).json();
    assert(jwtRes.run.status === "PASS", `Expected PASS on JWT expiry probe, got ${jwtRes.run.status}`);
    console.log("6. JWT Expiry Probe PASSED");

    // Test Retry Storm in Hardened mode
    await fetch("http://127.0.0.1:5050/api/sandbox/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "hardened" }),
    });
    await fetch("http://127.0.0.1:5050/api/sandbox/reset", { method: "POST" });
    const retryRes = await (
      await fetch("http://127.0.0.1:5000/api/runs/launch", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          projectId,
          method: "POST",
          targetUrl: "http://127.0.0.1:5050/api/wallet/transfer",
          body: { fromUser: "nanda_01", toUser: "merchant_99", amount: 500 },
          probeType: "retry_storm",
          concurrency: 4,
          expectedRule: "idempotent_single",
        }),
      })
    ).json();
    assert(retryRes.run.status === "PASS", `Expected PASS on hardened retry storm, got ${retryRes.run.status}`);
    console.log("7. Retry Storm Idempotency Probe PASSED");

    // Reset sandbox back to vulnerable & ₹500 so it's ready for user's first live demo!
    await fetch("http://127.0.0.1:5050/api/sandbox/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "vulnerable" }),
    });
    await fetch("http://127.0.0.1:5050/api/sandbox/reset", { method: "POST" });

    console.log("\nALL END-TO-END SMOKE CHECKS PASSED!");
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
