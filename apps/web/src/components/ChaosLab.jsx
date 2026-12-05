import { useRef, useState } from "react";
import { Play, FileJson, Zap, Shield, RefreshCw, Bug, Terminal } from "lucide-react";
import { api, SANDBOX_BASE } from "../api/client";

const PROBE_CARDS = [
  {
    id: "race_burst",
    title: "Concurrency Race Burst",
    desc: "Fires N simultaneous asyncio requests at the exact microsecond",
    defaultRule: "max_one_success",
    ruleLabel: "Success Rule: Max 1 request may return HTTP 200; others MUST reject (400/409)",
    icon: Zap,
  },
  {
    id: "payload_fuzzer",
    title: "Edge Payload Fuzzer",
    desc: "Tests null, -500, huge strings, Unicode & wrong field types (12 cases)",
    defaultRule: "no_500",
    ruleLabel: "Success Rule: Zero 500 Internal Server crashes allowed across all mutated inputs",
    icon: Bug,
  },
  {
    id: "jwt_expiry",
    title: "Auth / JWT Expiry Test",
    desc: "Drops, expires, or tampers Bearer JWT mid-run to verify strict 401/403 block",
    defaultRule: "strict_401",
    ruleLabel: "Success Rule: All missing, expired, or tampered tokens MUST return 401/403",
    icon: Shield,
  },
  {
    id: "retry_storm",
    title: "Retry Storm / Idempotency",
    desc: "Repeats request with same Idempotency-Key to check duplicate record guard",
    defaultRule: "idempotent_single",
    ruleLabel: "Success Rule: Duplicate retries must replay cached response or reject (409)",
    icon: RefreshCw,
  },
];

export default function ChaosLab({
  project,
  logs,
  onClearLogs,
  onRunComplete,
  onProjectUpdated,
  initialConfig,
}) {
  const fileInputRef = useRef(null);
  const [method, setMethod] = useState(initialConfig?.method || "POST");
  const [targetUrl, setTargetUrl] = useState(
    initialConfig?.targetUrl || `${project?.baseUrl || `${SANDBOX_BASE}/api`}/wallet/transfer`
  );
  const [authHeader, setAuthHeader] = useState(
    initialConfig?.authHeader || "Bearer demo-valid-token"
  );
  const [bodyText, setBodyText] = useState(
    initialConfig?.bodyText ||
      JSON.stringify({ fromUser: "nanda_01", toUser: "merchant_99", amount: 500 }, null, 2)
  );
  const [probeType, setProbeType] = useState(initialConfig?.probeType || "race_burst");
  const [concurrency, setConcurrency] = useState(initialConfig?.concurrency || 15);
  const [windowMs, setWindowMs] = useState(5);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState("");
  const [importMsg, setImportMsg] = useState("");

  const activeProbe = PROBE_CARDS.find((p) => p.id === probeType) || PROBE_CARDS[0];

  function selectSavedEndpoint(ep) {
    setMethod(ep.method || "POST");
    const base = (project?.baseUrl || `${SANDBOX_BASE}/api`).replace(/\/+$/, "");
    setTargetUrl(`${base}${ep.path.startsWith("/") ? ep.path : `/${ep.path}`}`);
    setBodyText(JSON.stringify(ep.sampleBody || {}, null, 2));
    if (ep.defaultProbeType) setProbeType(ep.defaultProbeType);
  }

  async function handleOpenApiSpec(spec) {
    setError("");
    setImportMsg("");
    try {
      const res = await api.importOpenApi(project._id, spec);
      onProjectUpdated(res.project);
      setImportMsg(`Imported ${res.importedCount} endpoints from OpenAPI spec!`);
      if (res.project.endpoints?.[0]) {
        selectSavedEndpoint(res.project.endpoints[0]);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const spec = JSON.parse(text);
      await handleOpenApiSpec(spec);
    } catch (err) {
      setError(`OpenAPI JSON parse error: ${err.message}`);
    } finally {
      e.target.value = "";
    }
  }

  async function handleLoadSandboxOpenApi() {
    setError("");
    try {
      const spec = await api.sandboxOpenApi();
      await handleOpenApiSpec(spec);
    } catch (err) {
      setError(`Could not load Sandbox OpenAPI spec: ${err.message}`);
    }
  }

  async function handleLaunch() {
    setError("");
    let parsedBody = {};
    if (method !== "GET" && bodyText.trim()) {
      try {
        parsedBody = JSON.parse(bodyText);
      } catch {
        setError("Baseline JSON Request Body is not valid JSON.");
        return;
      }
    }

    onClearLogs();
    setLaunching(true);
    try {
      const headers = {};
      if (authHeader.trim()) {
        headers.Authorization = authHeader.trim();
      }
      const res = await api.launchRun({
        projectId: project._id,
        method,
        targetUrl: targetUrl.trim(),
        headers,
        body: parsedBody,
        probeType,
        concurrency: Number(concurrency),
        windowMs: Number(windowMs),
        expectedRule: activeProbe.defaultRule,
      });
      onRunComplete(res.run);
    } catch (err) {
      setError(err.message);
    } finally {
      setLaunching(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0f1625] px-6 py-4">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <Zap className="w-5 h-5 text-indigo-400" />
            Chaos Lab — Configure & Launch Reliability Probes
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Select an endpoint or import OpenAPI JSON, pick a chaos attack, and watch Python execute via WebSockets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 cursor-pointer transition"
          >
            <FileJson className="w-4 h-4 text-indigo-400" />
            Import OpenAPI JSON
          </button>

          <button
            type="button"
            onClick={handleLoadSandboxOpenApi}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-indigo-300 cursor-pointer transition"
          >
            Load Sandbox Spec
          </button>

          <button
            type="button"
            onClick={handleLaunch}
            disabled={launching}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold transition cursor-pointer disabled:opacity-60 shadow-lg shadow-rose-500/20"
          >
            <Play className="w-4 h-4 fill-current" />
            {launching ? "Executing Probe..." : "Launch Chaos Probe"}
          </button>
        </div>
      </div>

      {/* Saved / Imported Endpoints Quick Pills */}
      {project?.endpoints?.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 mr-1">Endpoints:</span>
          {project.endpoints.map((ep, idx) => (
            <button
              key={`${ep.method}-${ep.path}-${idx}`}
              type="button"
              onClick={() => selectSavedEndpoint(ep)}
              className="px-3 py-1.5 rounded-lg border border-slate-800 bg-[#0f1625] hover:border-indigo-500/50 text-xs font-mono text-slate-200 transition cursor-pointer"
            >
              <span className="text-indigo-400 font-bold mr-1.5">{ep.method}</span>
              {ep.path}
            </button>
          ))}
        </div>
      )}

      {importMsg && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-300">
          {importMsg}
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Main Config Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Target Endpoint Specification */}
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5 space-y-4">
          <div className="text-sm font-bold text-white">1. Target Endpoint Specification</div>

          <div className="flex gap-2">
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="rounded-xl border border-slate-700 bg-indigo-600/20 text-indigo-300 font-mono text-xs font-bold px-3 py-2.5 focus:outline-none"
            >
              {["POST", "GET", "PUT", "PATCH", "DELETE"].map((m) => (
                <option key={m} value={m} className="bg-slate-900 text-white">
                  {m}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="flex-1 rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Auth Header (Bearer JWT)</label>
            <input
              type="text"
              value={authHeader}
              onChange={(e) => setAuthHeader(e.target.value)}
              placeholder="Bearer <token>"
              className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-mono text-slate-200 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Baseline JSON Request Body</label>
            <textarea
              rows={7}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              disabled={method === "GET"}
              className="w-full rounded-xl border border-slate-700 bg-slate-950/80 p-3 text-xs font-mono text-emerald-300 focus:border-indigo-500 focus:outline-none disabled:opacity-40"
            />
          </div>
        </div>

        {/* 2. Select Chaos Probes & Expected Rule */}
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="text-sm font-bold text-white">2. Select Chaos Probe & Expected Rule</div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {PROBE_CARDS.map((card) => {
                const Icon = card.icon;
                const selected = probeType === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setProbeType(card.id)}
                    className={`text-left rounded-xl p-3.5 border transition cursor-pointer ${
                      selected
                        ? "border-indigo-500 bg-indigo-500/15"
                        : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-white">
                      <Icon
                        className={`w-4 h-4 ${selected ? "text-indigo-400" : "text-slate-400"}`}
                      />
                      {card.title}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">{card.desc}</p>
                  </button>
                );
              })}
            </div>

            {probeType === "race_burst" && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Parallel Threads (2–50)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={concurrency}
                    onChange={(e) => setConcurrency(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Burst Window (ms)</label>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={windowMs}
                    onChange={(e) => setWindowMs(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-mono text-white"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300 font-medium">
            {activeProbe.ruleLabel}
          </div>
        </div>
      </div>

      {/* Live WebSocket Telemetry Stream */}
      <div className="rounded-2xl border border-slate-800 bg-[#080c15] p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <Terminal className="w-4 h-4" />
            Live WebSocket Telemetry (Python FastAPI → Express → React)
          </div>
          <button
            type="button"
            onClick={onClearLogs}
            className="text-[11px] text-slate-500 hover:text-slate-300 cursor-pointer"
          >
            Clear Log
          </button>
        </div>

        <div className="rounded-xl bg-black/50 border border-slate-800/80 p-4 font-mono text-xs space-y-1.5 max-h-56 overflow-y-auto">
          {logs.length === 0 ? (
            <div className="text-slate-500">Waiting for probe execution...</div>
          ) : (
            logs.map((entry, idx) => {
              const color =
                entry.level === "alert"
                  ? "text-rose-400"
                  : entry.level === "warn"
                  ? "text-amber-300"
                  : entry.level === "success"
                  ? "text-emerald-400"
                  : "text-slate-300";
              return (
                <div key={idx} className={color}>
                  <span className="text-slate-500 mr-2">[{entry.ts}]</span>
                  {entry.message}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
