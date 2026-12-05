import { useEffect, useState } from "react";
import {
  FlaskConical,
  RotateCcw,
  Play,
  GitPullRequest,
  Clock,
  ShieldCheck,
  AlertOctagon,
  Plus,
  Trash2,
  RefreshCw,
} from "lucide-react";
import { api, SANDBOX_BASE } from "../api/client";

export default function SandboxAndPhase2({
  project,
  onRunLaunched,
  initialShowPhase2 = false,
}) {
  const [sandbox, setSandbox] = useState(null);
  const [busyScenario, setBusyScenario] = useState("");
  const [error, setError] = useState("");

  // Live Golden Traces in MongoDB
  const [goldenTraces, setGoldenTraces] = useState([]);
  const [recordMethod, setRecordMethod] = useState("GET");
  const [recordUrl, setRecordUrl] = useState(`${SANDBOX_BASE}/api/user/checkout`);
  const [recording, setRecording] = useState(false);
  const [replayingId, setReplayingId] = useState("");
  const [ciGateResult, setCiGateResult] = useState(null);
  const [runningGate, setRunningGate] = useState(false);

  // Interactive JSON Schema Drift Playground
  const [goldenJson, setGoldenJson] = useState(
    JSON.stringify({ user_name: "Nanda", totalAmount: 500, currency: "INR" }, null, 2)
  );
  const [branchJson, setBranchJson] = useState(
    JSON.stringify({ username: "Nanda", totalAmount: "500", currency: "INR" }, null, 2)
  );
  const [driftResult, setDriftResult] = useState(null);

  async function refreshSandbox() {
    try {
      const data = await api.sandboxState();
      setSandbox(data);
    } catch (err) {
      setError(`Sandbox unreachable at ${SANDBOX_BASE}: ${err.message}`);
    }
  }

  async function refreshGoldenTraces() {
    if (!project?._id) return;
    try {
      const data = await api.getGoldenTraces(project._id);
      setGoldenTraces(data.goldenTraces || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function runDriftReplay() {
    setError("");
    try {
      const goldenPayload = JSON.parse(goldenJson);
      const candidatePayload = JSON.parse(branchJson);
      const res = await api.simulateDrift({ goldenPayload, candidatePayload });
      setDriftResult(res);
    } catch (err) {
      setError(`TraceReplay JSON error: ${err.message}`);
    }
  }

  useEffect(() => {
    refreshSandbox();
    refreshGoldenTraces();
    runDriftReplay();
  }, [project?._id]);

  async function toggleMode(mode) {
    setError("");
    try {
      const data = await api.sandboxSetMode(mode);
      setSandbox(data);
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleDriftMode(schemaMode) {
    setError("");
    try {
      await api.sandboxSetDriftMode(schemaMode);
      await refreshSandbox();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleReset() {
    setError("");
    try {
      const data = await api.sandboxReset();
      setSandbox(data);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRecordGolden(e) {
    e.preventDefault();
    if (!project?._id) return;
    setError("");
    setRecording(true);
    try {
      await api.recordGoldenTrace({
        projectId: project._id,
        method: recordMethod,
        targetUrl: recordUrl.trim(),
      });
      await refreshGoldenTraces();
    } catch (err) {
      setError(err.message);
    } finally {
      setRecording(false);
    }
  }

  async function handleReplayTrace(traceId) {
    setError("");
    setReplayingId(traceId);
    try {
      await api.replayGoldenTrace(traceId);
      await refreshGoldenTraces();
    } catch (err) {
      setError(err.message);
    } finally {
      setReplayingId("");
    }
  }

  async function handleDeleteTrace(traceId) {
    setError("");
    try {
      await api.deleteGoldenTrace(traceId);
      await refreshGoldenTraces();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRunCiGate() {
    if (!project?._id) return;
    setError("");
    setRunningGate(true);
    try {
      const res = await api.runCiGate({
        projectId: project._id,
        runProbes: true,
        runGoldenReplay: true,
        concurrency: 10,
      });
      setCiGateResult(res);
      await refreshGoldenTraces();
      await refreshSandbox();
    } catch (err) {
      setError(err.message);
    } finally {
      setRunningGate(false);
    }
  }

  async function triggerScenario(scenario) {
    setError("");
    setBusyScenario(scenario.id);
    try {
      if (scenario.resetFirst) {
        await api.sandboxReset();
      }
      const res = await api.launchRun({
        projectId: project._id,
        method: scenario.method,
        targetUrl: `${SANDBOX_BASE}/api${scenario.path}`,
        headers: scenario.headers || { Authorization: "Bearer demo-valid-token" },
        body: scenario.body,
        probeType: scenario.probeType,
        concurrency: scenario.concurrency,
        windowMs: 5,
        expectedRule: scenario.expectedRule,
      });
      await refreshSandbox();
      onRunLaunched(res.run);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyScenario("");
    }
  }

  const scenarios = [
    {
      id: "wallet_race",
      label: "1. Break Wallet (15x Race Attack)",
      method: "POST",
      path: "/wallet/transfer",
      body: { fromUser: "nanda_01", toUser: "merchant_99", amount: 500 },
      probeType: "race_burst",
      concurrency: 15,
      expectedRule: "max_one_success",
      resetFirst: true,
    },
    {
      id: "order_fuzz",
      label: "2. Crash Order API (Null Fuzz)",
      method: "POST",
      path: "/orders/create",
      body: { item: "mechanical-keyboard", qty: 1, price: 2499 },
      probeType: "payload_fuzzer",
      concurrency: 12,
      expectedRule: "no_500",
      resetFirst: false,
    },
    {
      id: "coupon_race",
      label: "3. Double-Coupon Claim Burst",
      method: "POST",
      path: "/coupons/claim",
      body: { userId: "nanda_01", couponCode: "WELCOME50" },
      probeType: "race_burst",
      concurrency: 10,
      expectedRule: "max_one_success",
      resetFirst: true,
    },
    {
      id: "auth_probe",
      label: "4. Verify Protected Auth Route",
      method: "GET",
      path: "/users/profile",
      body: {},
      probeType: "jwt_expiry",
      concurrency: 6,
      expectedRule: "strict_401",
      resetFirst: false,
    },
  ];

  const balance = sandbox?.wallets?.nanda_01 ?? 500;
  const isCorrupted = balance < 0;

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* BUILT-IN DEMO SANDBOX */}
      {!initialShowPhase2 && (
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-bold text-white flex items-center gap-2">
                <FlaskConical className="w-5 h-5 text-amber-400" />
                Built-In Demo Sandbox — "MiniWallet Target API"
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Flip between Vulnerable Mode and Hardened Mode in one click, then re-run any chaos attack.
              </p>
            </div>

            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 cursor-pointer transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Wallet Balance to ₹500
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* 1. Defense Mode Toggle */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
              <div className="text-xs font-bold text-slate-300">Sandbox Defense Mode</div>

              <button
                type="button"
                onClick={() => toggleMode("vulnerable")}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer transition ${
                  sandbox?.mode === "vulnerable"
                    ? "border-rose-500/60 bg-rose-500/15 text-rose-200"
                    : "border-slate-800 bg-slate-900/50 text-slate-400 hover:text-slate-200"
                }`}
              >
                <AlertOctagon className="w-4 h-4 shrink-0" />
                VULNERABLE MODE {sandbox?.mode === "vulnerable" && "(Active)"}
              </button>

              <button
                type="button"
                onClick={() => toggleMode("hardened")}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer transition ${
                  sandbox?.mode === "hardened"
                    ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                    : "border-slate-800 bg-slate-900/50 text-slate-400 hover:text-slate-200"
                }`}
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                HARDENED MODE (Atomic + Idempotent)
              </button>

              <div className="text-[11px] text-slate-400 pt-1">
                Coupons claimed: {sandbox?.coupons?.WELCOME50?.claimedBy?.length ?? 0} /{" "}
                {sandbox?.coupons?.WELCOME50?.maxClaims ?? 1} · Orders: {sandbox?.ordersCount ?? 0}
              </div>
            </div>

            {/* 2. Live Sandbox Database State */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 flex flex-col justify-between">
              <div>
                <div className="text-xs font-bold text-slate-300">Live Sandbox Database State</div>
                <div className="text-[11px] text-slate-500 mt-1 uppercase tracking-wider">
                  Current Balance (nanda_01)
                </div>
                <div
                  className={`text-4xl font-extrabold font-mono mt-1 ${
                    isCorrupted ? "text-rose-400" : "text-emerald-400"
                  }`}
                >
                  {balance < 0
                    ? `-₹${Math.abs(balance).toLocaleString()}`
                    : `₹${balance.toLocaleString()}`}
                </div>
                <div className="text-xs text-slate-400 mt-1">
                  {isCorrupted
                    ? `Ledger Corruption: ${sandbox?.transactionsCount || 0} concurrent debits slipped through!`
                    : sandbox?.transactionsCount > 0
                    ? `Atomic lock held (${sandbox.transactionsCount} debit recorded, balance safe)`
                    : "Ready for attack — ₹500 seeded in wallet"}
                </div>
              </div>

              <div className="mt-4 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-[11px] font-mono text-slate-300">
                Merchant Balance: ₹{(sandbox?.wallets?.merchant_99 ?? 0).toLocaleString()}
              </div>
            </div>

            {/* 3. 1-Click Demo Scenarios */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2.5">
              <div className="text-xs font-bold text-slate-300 mb-1">1-Click Demo Scenarios</div>
              {scenarios.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  disabled={!!busyScenario}
                  onClick={() => triggerScenario(sc)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-xs font-semibold text-indigo-200 flex items-center justify-between cursor-pointer transition disabled:opacity-50"
                >
                  <span>{sc.label}</span>
                  <Play className="w-3.5 h-3.5 fill-current" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* PHASE 2: LIVE GOLDEN TRACE REPLAY & GITHUB PR GATE */}
      <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-400" />
              TraceReplay (v2.0) — Live Golden Trace Contracts & CI PR Gate
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Record live API response schemas (via UI or <code className="text-indigo-300">@faultline/trace-recorder</code>), replay them against branches, and run the GitHub PR Gate.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                toggleDriftMode(sandbox?.checkoutSchemaMode === "v2-drift" ? "v1.4" : "v2-drift")
              }
              className={`px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                sandbox?.checkoutSchemaMode === "v2-drift"
                  ? "border-rose-500/50 bg-rose-500/15 text-rose-200"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              }`}
            >
              Sandbox Checkout: {sandbox?.checkoutSchemaMode === "v2-drift" ? "v2-drift (Breaking)" : "v1.4 (Clean)"}
            </button>

            <button
              type="button"
              onClick={handleRunCiGate}
              disabled={runningGate}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer transition disabled:opacity-50"
            >
              <GitPullRequest className="w-3.5 h-3.5" />
              {runningGate ? "Running CI Gate..." : "Run CI PR Gate"}
            </button>
          </div>
        </div>

        {/* Record Live Golden Trace Bar */}
        <form onSubmit={handleRecordGolden} className="flex flex-wrap gap-2">
          <select
            value={recordMethod}
            onChange={(e) => setRecordMethod(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-indigo-300"
          >
            <option value="GET">GET</option>
            <option value="POST">POST</option>
          </select>
          <input
            type="text"
            value={recordUrl}
            onChange={(e) => setRecordUrl(e.target.value)}
            placeholder="http://127.0.0.1:5050/api/user/checkout"
            className="flex-1 min-w-[240px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-white"
          />
          <button
            type="submit"
            disabled={recording}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {recording ? "Recording..." : "Record Golden Trace"}
          </button>
        </form>

        {/* Saved Golden Traces List */}
        <div className="space-y-3">
          {goldenTraces.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-400">
              No Golden Traces saved yet. Record one above or mount <code className="text-indigo-300">@faultline/trace-recorder</code> in Express.
            </div>
          ) : (
            goldenTraces.map((trace) => {
              const isDrift = trace.lastReplayStatus === "DRIFT";
              const drifts = trace.driftReport?.drifts || [];
              return (
                <div
                  key={trace._id}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          isDrift
                            ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                            : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                        }`}
                      >
                        {trace.lastReplayStatus || "PASS"}
                      </span>
                      <span className="font-mono text-xs font-bold text-white">
                        {trace.method || "GET"} {trace.endpoint}
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono">
                        {trace.targetUrl}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={replayingId === trace._id}
                        onClick={() => handleReplayTrace(trace._id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-xs font-semibold text-indigo-200 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${replayingId === trace._id ? "animate-spin" : ""}`}
                        />
                        Replay Live
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTrace(trace._id)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 cursor-pointer"
                        title="Delete trace"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {drifts.length > 0 && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 space-y-1">
                      {drifts.map((d, idx) => (
                        <div key={idx} className="text-xs font-mono text-rose-300">
                          ✕ [{d.type}] {d.detail}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] font-mono">
                    <div className="rounded-lg bg-black/40 border border-slate-800 p-2.5">
                      <div className="text-emerald-400 font-bold mb-1">Expected Schema Contract</div>
                      <pre className="text-slate-300 overflow-x-auto">
                        {JSON.stringify(trace.expectedSchema || {}, null, 2)}
                      </pre>
                    </div>
                    <div className="rounded-lg bg-black/40 border border-slate-800 p-2.5">
                      <div className="text-indigo-300 font-bold mb-1">
                        {trace.driftReport?.actualSchema ? "Latest Live Schema" : "Baseline Sample"}
                      </div>
                      <pre className="text-slate-300 overflow-x-auto">
                        {JSON.stringify(
                          trace.driftReport?.actualSchema || trace.sampleResponse || {},
                          null,
                          2
                        )}
                      </pre>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Live CI Gate Output */}
        {ciGateResult && (
          <div
            className={`rounded-xl border p-4 space-y-2 ${
              ciGateResult.passed
                ? "border-emerald-500/40 bg-emerald-500/10"
                : "border-rose-500/40 bg-rose-500/10"
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <GitPullRequest className="w-4 h-4 text-indigo-300" />
              faultline-bot CI PR Gate Verdict:{" "}
              <span className={ciGateResult.passed ? "text-emerald-300" : "text-rose-300"}>
                {ciGateResult.passed ? "PASSED (Safe to Merge)" : "BLOCKED (422 Failure)"}
              </span>
            </div>
            <pre className="rounded-lg bg-black/50 p-3 text-xs font-mono text-slate-200 whitespace-pre-wrap">
              {ciGateResult.prComment}
            </pre>
          </div>
        )}
      </div>

      {/* Interactive JSON Diff Sandbox */}
      <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-white">JSON Contract Diff Playground</h2>
            <p className="text-xs text-slate-400">
              Test arbitrary nested JSON payload pairs with FaultLine's recursive schema diff engine.
            </p>
          </div>
          <button
            type="button"
            onClick={runDriftReplay}
            className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer transition"
          >
            Compare Payloads
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
            <div className="text-xs font-bold text-emerald-400">GOLDEN TRACE (v1.4)</div>
            <textarea
              rows={5}
              value={goldenJson}
              onChange={(e) => setGoldenJson(e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-xs text-emerald-300"
            />
          </div>

          <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 space-y-2">
            <div className="text-xs font-bold text-rose-400">NEW BRANCH (Candidate)</div>
            <textarea
              rows={5}
              value={branchJson}
              onChange={(e) => setBranchJson(e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-xs text-rose-300"
            />
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-300">
              <GitPullRequest className="w-4 h-4" />
              faultline-bot PR Preview
            </div>
            {driftResult?.drifts?.length > 0 ? (
              <div className="space-y-1">
                <div className="text-xs font-mono text-rose-400">
                  ✕ Golden Trace Replay: {driftResult.drifts.length} Breaking Drift(s)
                </div>
                {driftResult.drifts.map((d, i) => (
                  <div key={i} className="text-[11px] font-mono text-slate-300 pl-2">
                    • {d.detail}
                  </div>
                ))}
                <div className="text-[11px] font-semibold text-indigo-300 pt-1">
                  Merge Blocked until contract is fixed.
                </div>
              </div>
            ) : (
              <div className="text-xs font-mono text-emerald-300">
                ✓ Golden Trace Replay: 0 Breaking Drifts — Safe to Merge!
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
