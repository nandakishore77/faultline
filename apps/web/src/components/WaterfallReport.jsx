import { useState } from "react";
import { AlertTriangle, CheckCircle2, Printer, Lightbulb, ArrowRight } from "lucide-react";

export default function WaterfallReport({ runs, activeRun, onSelectRun, onGoToChaosLab }) {
  const [selectedTraceIdx, setSelectedTraceIdx] = useState(null);

  if (!activeRun) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-10 text-center space-y-3">
        <div className="text-base font-bold text-white">No Breakage Report Selected Yet</div>
        <p className="text-xs text-slate-400">
          Launch a Chaos Probe from Chaos Lab or the Buggy Demo Sandbox to inspect its millisecond
          waterfall and root-cause fix pattern.
        </p>
        <button
          type="button"
          onClick={onGoToChaosLab}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
        >
          Open Chaos Lab <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const traces = activeRun.requestTraces || [];
  const maxEndMs = Math.max(10, ...traces.map((t) => t.endMs || 0));
  const overlapMs = activeRun.summaryMetrics?.overlapMs || 0;
  const overlapPct = Math.min(100, Math.max(0, (overlapMs / maxEndMs) * 100));
  const isCritical = activeRun.status === "FAIL";
  const isWarn = activeRun.status === "WARN";

  const bannerColors = isCritical
    ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
    : isWarn
    ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200";

  const selectedTrace =
    selectedTraceIdx !== null ? traces[selectedTraceIdx] : traces.find((t) => t.slippedOverlap) || traces[0];

  return (
    <div className="space-y-6">
      {/* Run Switcher */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <label className="text-xs text-slate-400">Inspect Run:</label>
          <select
            value={activeRun._id}
            onChange={(e) => {
              setSelectedTraceIdx(null);
              onSelectRun(e.target.value);
            }}
            className="rounded-xl border border-slate-700 bg-[#0f1625] px-3 py-1.5 text-xs font-mono text-white"
          >
            {runs.map((r) => (
              <option key={r._id} value={r._id}>
                {r.runCode} · {r.method} {r.endpoint} ({r.status})
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer transition"
        >
          <Printer className="w-4 h-4" />
          Export PDF Report
        </button>
      </div>

      {/* 1. Severity Diagnosis Header */}
      <div className={`print-card rounded-2xl border p-5 ${bannerColors}`}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {activeRun.status === "PASS" ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            )}
            <div>
              <div className="text-sm font-bold">
                {activeRun.status === "FAIL"
                  ? `CRITICAL BUG DETECTED IN ${activeRun.runCode}`
                  : activeRun.status === "WARN"
                  ? `SERVER STABILITY WARNING IN ${activeRun.runCode}`
                  : `INVARIANT VERIFIED IN ${activeRun.runCode}`}
                <span className="ml-2 font-mono text-xs opacity-80">
                  ({activeRun.method} {activeRun.endpoint})
                </span>
              </div>
              <p className="text-xs mt-1 leading-relaxed opacity-90">{activeRun.diagnosis}</p>
            </div>
          </div>
          <div className="text-right font-mono text-xs shrink-0">
            <div>P95: {activeRun.summaryMetrics?.p95LatencyMs ?? 0}ms</div>
            <div>2xx: {activeRun.summaryMetrics?.successCount ?? 0}/{traces.length}</div>
          </div>
        </div>
      </div>

      {/* 2. Concurrent Request Overlap Waterfall */}
      <div className="print-card rounded-2xl border border-slate-800 bg-[#0f1625] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="text-sm font-bold text-white">
            Concurrent Request Overlap Waterfall (0ms → {Math.ceil(maxEndMs)}ms)
          </h2>
          {overlapMs > 0 && activeRun.summaryMetrics?.dangerOverlapCount > 1 && (
            <span className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-rose-500/15 border border-rose-500/40 text-rose-300">
              DANGER OVERLAP ZONE: 0ms → {overlapMs}ms ({activeRun.summaryMetrics.dangerOverlapCount} read stale state)
            </span>
          )}
        </div>

        {/* Time Scale Header */}
        <div className="grid grid-cols-12 items-center text-[10px] font-mono text-slate-500 mb-2">
          <div className="col-span-3">Request / Vector</div>
          <div className="col-span-9 flex justify-between px-1">
            <span>0ms</span>
            <span>{Math.round(maxEndMs * 0.25)}ms</span>
            <span>{Math.round(maxEndMs * 0.5)}ms</span>
            <span>{Math.round(maxEndMs * 0.75)}ms</span>
            <span>{Math.ceil(maxEndMs)}ms</span>
          </div>
        </div>

        {/* Waterfall Bars */}
        <div className="relative space-y-2 border-t border-slate-800 pt-3">
          {traces.map((t, idx) => {
            const leftPct = Math.max(0, (t.startMs / maxEndMs) * 100);
            const widthPct = Math.max(2.5, ((t.endMs - t.startMs) / maxEndMs) * 100);
            const is2xx = t.statusCode >= 200 && t.statusCode < 300;
            const is5xx = t.statusCode >= 500 || t.statusCode === 0;

            let barColor = "bg-emerald-500";
            if (activeRun.probeType === "race_burst" || activeRun.probeType === "retry_storm") {
              if (t.slippedOverlap && activeRun.status === "FAIL") barColor = "bg-rose-500";
              else if (is2xx && activeRun.status === "FAIL") barColor = "bg-orange-500";
              else if (is5xx) barColor = "bg-amber-500";
              else barColor = "bg-emerald-500";
            } else if (is5xx || (activeRun.status === "FAIL" && is2xx && t.label !== "valid_baseline")) {
              barColor = "bg-rose-500";
            }

            const active = selectedTraceIdx === idx;
            return (
              <button
                key={`${t.requestIndex}-${idx}`}
                type="button"
                onClick={() => setSelectedTraceIdx(idx)}
                className={`w-full grid grid-cols-12 items-center gap-2 py-1 px-1.5 rounded-lg text-left transition cursor-pointer ${
                  active ? "bg-slate-800/80 ring-1 ring-indigo-500/50" : "hover:bg-slate-800/40"
                }`}
              >
                <div className="col-span-3 flex items-center justify-between pr-2 font-mono text-[11px]">
                  <span className="truncate text-slate-200">{t.label}</span>
                  <span
                    className={`ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      is5xx
                        ? "bg-amber-500/20 text-amber-300"
                        : is2xx
                        ? "bg-indigo-500/20 text-indigo-300"
                        : "bg-emerald-500/20 text-emerald-300"
                    }`}
                  >
                    {t.statusCode || "ERR"}
                  </span>
                </div>

                <div className="col-span-9 relative h-6 rounded bg-slate-900/90 overflow-hidden">
                  {overlapMs > 0 && activeRun.summaryMetrics?.dangerOverlapCount > 1 && (
                    <div
                      style={{ width: `${overlapPct}%` }}
                      className="absolute inset-y-0 left-0 bg-rose-500/10 border-r border-dashed border-rose-500/60 pointer-events-none"
                    />
                  )}
                  <div
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    className={`absolute top-1 bottom-1 rounded ${barColor} flex items-center px-2`}
                  >
                    <span className="text-[10px] font-mono text-white font-semibold whitespace-nowrap drop-shadow">
                      {t.startMs}→{t.endMs}ms
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Request Inspector */}
        {selectedTrace && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs font-mono">
            <div className="flex flex-wrap items-center justify-between gap-2 text-slate-300 mb-2">
              <span className="font-bold text-indigo-300">
                Trace Inspector: {selectedTrace.label} (HTTP {selectedTrace.statusCode})
              </span>
              <span className="text-slate-400">
                Start: {selectedTrace.startMs}ms · End: {selectedTrace.endMs}ms · Duration:{" "}
                {selectedTrace.durationMs}ms
              </span>
            </div>
            <pre className="overflow-x-auto text-[11px] text-emerald-300">
              {JSON.stringify(
                {
                  requestBody: selectedTrace.requestBody,
                  responseBody: selectedTrace.responseBody || selectedTrace.error,
                },
                null,
                2
              )}
            </pre>
          </div>
        )}
      </div>

      {/* 3. Expected vs Actual Diff + Fix Advisor */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="print-card rounded-2xl border border-slate-800 bg-[#0f1625] p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Expected vs Actual Response Comparison</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
              <div className="text-[11px] font-bold text-emerald-400 mb-1">
                {activeRun.expectedVsActual?.expected?.label || "EXPECTED"}
              </div>
              <div className="text-slate-300 mb-2">
                Status: {activeRun.expectedVsActual?.expected?.status}
              </div>
              <pre className="text-[11px] text-emerald-300 overflow-x-auto">
                {JSON.stringify(activeRun.expectedVsActual?.expected?.body || {}, null, 2)}
              </pre>
            </div>

            <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
              <div className="text-[11px] font-bold text-rose-400 mb-1">
                {activeRun.expectedVsActual?.actual?.label || "ACTUAL"}
              </div>
              <div className="text-slate-300 mb-2">
                Status: {activeRun.expectedVsActual?.actual?.status}
              </div>
              <pre className="text-[11px] text-rose-300 overflow-x-auto">
                {JSON.stringify(activeRun.expectedVsActual?.actual?.body || {}, null, 2)}
              </pre>
            </div>
          </div>
        </div>

        <div className="print-card rounded-2xl border border-slate-800 bg-[#0f1625] p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-amber-400" />
            Root-Cause Diagnosis & Recommended Fix Pattern
          </h3>
          <div className="space-y-3">
            {(activeRun.fixPatterns || []).map((fix, i) => (
              <div
                key={i}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-2"
              >
                <div className="text-xs font-bold text-indigo-300">{fix.title}</div>
                <p className="text-xs text-slate-300">{fix.summary}</p>
                <pre className="rounded-lg bg-black/60 p-2.5 text-[11px] font-mono text-emerald-300 overflow-x-auto">
                  {fix.snippet}
                </pre>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
