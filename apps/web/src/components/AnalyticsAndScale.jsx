import { useEffect, useState } from "react";
import { Cpu, FileDown, RefreshCw, AlertTriangle, CheckCircle2, Server } from "lucide-react";
import { api } from "../api/client";

export default function AnalyticsAndScale({ project }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState("");

  async function refreshAll() {
    if (!project?._id) return;
    setError("");
    setLoading(true);
    try {
      const res = await api.getAnomalies(project._id);
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshAll();
  }, [project?._id]);

  async function handleDownloadPdf() {
    if (!project?._id) return;
    setError("");
    setDownloadingPdf(true);
    try {
      await api.downloadAuditPdf(project._id, project.name);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloadingPdf(false);
    }
  }

  const queue = data?.queue;
  const alerts = data?.alerts || [];
  const stats = data?.endpointStats || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0f1625] px-6 py-4">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <Cpu className="w-5 h-5 text-indigo-400" />
            Distributed Worker Queue & p95/p99 Anomaly Engine (v3.0)
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            BullMQ/Worker pool telemetry, Python Z-score latency spike detection, and binary PDF compliance audit export.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={refreshAll}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh Stats
          </button>

          <button
            type="button"
            disabled={downloadingPdf}
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
          >
            <FileDown className="w-4 h-4" />
            {downloadingPdf ? "Generating PDF..." : "Download Compliance Audit PDF"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Overall Statistical KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Overall P50 / Median
          </div>
          <div className="text-3xl font-extrabold text-emerald-400 mt-2 font-mono">
            {data?.overallP50Ms ?? 0}ms
          </div>
          <div className="text-xs text-slate-400 mt-1">
            Across {data?.totalRunsAnalyzed ?? 0} historical runs
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Overall P95 Latency
          </div>
          <div className="text-3xl font-extrabold text-indigo-300 mt-2 font-mono">
            {data?.overallP95Ms ?? 0}ms
          </div>
          <div className="text-xs text-slate-400 mt-1">95th percentile tail latency</div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Overall P99 Spike Ceiling
          </div>
          <div className="text-3xl font-extrabold text-amber-300 mt-2 font-mono">
            {data?.overallP99Ms ?? 0}ms
          </div>
          <div className="text-xs text-slate-400 mt-1">99th percentile worst-case</div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            AI Anomaly Alerts
          </div>
          <div
            className={`text-3xl font-extrabold mt-2 font-mono ${
              (data?.anomalyCount || 0) > 0 ? "text-rose-400" : "text-emerald-400"
            }`}
          >
            {data?.anomalyCount ?? 0}
          </div>
          <div className="text-xs text-slate-400 mt-1">Modified Z-score + regression check</div>
        </div>
      </div>

      {/* Anomaly Alerts */}
      <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-3">
        <h2 className="text-sm font-bold text-white">Statistical Anomaly Alerts (Python Engine)</h2>
        {alerts.length === 0 ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            No latency spikes or reliability regressions detected across recent probe runs.
          </div>
        ) : (
          <div className="space-y-2">
            {alerts.map((al, i) => (
              <div
                key={i}
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold mr-2">[{al.type}]</span>
                  {al.message}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Endpoint Latency Distributions */}
      {stats.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-4">
          <h2 className="text-sm font-bold text-white">Per-Endpoint P50 / P95 / P99 Trend</h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {stats.map((ep) => {
              const maxBar = Math.max(10, ...ep.series.map((s) => s.p95LatencyMs || 0));
              return (
                <div
                  key={ep.endpoint}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-white">{ep.endpoint}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        ep.status === "STABLE"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                      }`}
                    >
                      {ep.status} (Z={ep.zScore})
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-[11px] font-mono text-slate-300">
                    <div>P50: {ep.p50Ms}ms</div>
                    <div>P95: {ep.p95Ms}ms</div>
                    <div>P99: {ep.p99Ms}ms</div>
                    <div>Err: {ep.avgErrorRatePct}%</div>
                  </div>

                  <div className="flex items-end gap-1.5 h-16 pt-2 border-t border-slate-800/70">
                    {ep.series.map((pt, idx) => {
                      const pct = Math.max(12, Math.round((pt.p95LatencyMs / maxBar) * 100));
                      const barColor =
                        pt.status === "FAIL"
                          ? "bg-rose-500"
                          : pt.status === "WARN"
                          ? "bg-amber-400"
                          : "bg-indigo-500";
                      return (
                        <div
                          key={idx}
                          title={`${pt.runCode}: ${pt.p95LatencyMs}ms (${pt.status})`}
                          style={{ height: `${pct}%` }}
                          className={`flex-1 rounded-t ${barColor}`}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Worker Queue & Cluster Status */}
      <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Server className="w-4 h-4 text-indigo-400" />
            Chaos Job Queue & Worker Nodes
          </h2>
          <span className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
            Backend: {queue?.mode || "local-worker-pool"}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center font-mono">
          {["waiting", "active", "completed", "failed"].map((k) => (
            <div key={k} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="text-[11px] uppercase text-slate-400">{k}</div>
              <div className="text-2xl font-bold text-white mt-1">{queue?.counts?.[k] ?? 0}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(queue?.workers || []).map((w) => (
            <div
              key={w.name}
              className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 flex items-center justify-between text-xs font-mono"
            >
              <div>
                <div className="font-bold text-white">{w.name}</div>
                <div className="text-[11px] text-slate-400">{w.url}</div>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  w.online ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"
                }`}
              >
                {w.online ? `ONLINE (${w.workerId})` : "OFFLINE"}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
