import { Plus, ShieldCheck, ShieldAlert, ArrowRight, Activity, FileDown } from "lucide-react";
import { api } from "../api/client";

const PROBE_LABELS = {
  race_burst: "Race Burst",
  payload_fuzzer: "Payload Fuzzer",
  jwt_expiry: "JWT Expiry Mid-Flow",
  retry_storm: "Retry Storm",
};

export default function OverviewDashboard({
  project,
  runs,
  onNewProbe,
  onOpenWaterfall,
  onOpenVerification,
}) {
  const metrics = project?.metrics || {
    healthScore: project?.healthScore ?? 100,
    bugsUncovered: { total: 0, race: 0, fuzz: 0, auth: 0, retry: 0 },
    p95LatencyMs: 0,
    totalRequestsSimulated: 0,
    endpointBreakdown: [],
  };

  const score = metrics.healthScore ?? 100;
  const scoreColor =
    score >= 85 ? "text-emerald-400" : score >= 60 ? "text-amber-400" : "text-rose-400";

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0f1625] px-6 py-4">
        <div>
          <h1 className="text-lg font-bold text-white">
            Project: <span className="text-indigo-300">{project?.name || "MiniWallet-Backend-API"}</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5 font-mono">
            Target: {project?.baseUrl || "http://localhost:5050/api"} ·{" "}
            {project?.isVerified ? "Verified Target" : "Pending Verification"}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenVerification}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition ${
              project?.isVerified
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                : "bg-amber-500/15 text-amber-300 border-amber-500/30"
            }`}
          >
            {project?.isVerified ? (
              <>
                <ShieldCheck className="w-3.5 h-3.5" />
                TARGET VERIFIED
              </>
            ) : (
              <>
                <ShieldAlert className="w-3.5 h-3.5" />
                VERIFY DOMAIN
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => project?._id && api.downloadAuditPdf(project._id, project.name)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold transition cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-rose-400" />
            Export Audit PDF
          </button>

          <button
            type="button"
            onClick={onNewProbe}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition cursor-pointer shadow-lg shadow-indigo-500/20"
          >
            <Plus className="w-4 h-4" />
            New Chaos Probe Run
          </button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            API Health Score
          </div>
          <div className={`text-3xl font-extrabold mt-2 ${scoreColor}`}>
            {score}
            <span className="text-base font-medium text-slate-500">/100</span>
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {score >= 85
              ? "Resilient under tested probes"
              : score >= 60
              ? "Moderate edge-case exposure"
              : "Critical Race / Auth Risk Detected"}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Total Probes Run
          </div>
          <div className="text-3xl font-extrabold text-white mt-2">{runs.length}</div>
          <div className="text-xs text-slate-400 mt-1">
            {metrics.totalRequestsSimulated} total requests simulated
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Bugs Uncovered
          </div>
          <div className="text-3xl font-extrabold text-amber-400 mt-2">
            {metrics.bugsUncovered?.total ?? 0}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {metrics.bugsUncovered?.race ?? 0} Race · {metrics.bugsUncovered?.fuzz ?? 0} Fuzz ·{" "}
            {metrics.bugsUncovered?.auth ?? 0} Auth · {metrics.bugsUncovered?.retry ?? 0} Retry
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            P95 Latency
          </div>
          <div className="text-3xl font-extrabold text-emerald-400 mt-2">
            {metrics.p95LatencyMs || 0}
            <span className="text-base font-medium text-slate-500">ms</span>
          </div>
          <div className="text-xs text-slate-400 mt-1">Measured across latest async burst</div>
        </div>
      </div>

      {/* Endpoint Vulnerability Breakdown */}
      <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-400" />
            Endpoint Vulnerability Breakdown (Click any bar to inspect)
          </h2>
        </div>

        {metrics.endpointBreakdown.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-sm text-slate-400">
            No chaos probes executed yet. Head to{" "}
            <button
              type="button"
              onClick={onNewProbe}
              className="text-indigo-400 hover:underline cursor-pointer"
            >
              Chaos Lab
            </button>{" "}
            or the <span className="text-indigo-300 font-medium">Buggy Demo Sandbox</span> to launch
            your first 15-thread race attack!
          </div>
        ) : (
          <div className="space-y-3">
            {metrics.endpointBreakdown.map((ep) => {
              const barColor =
                ep.status === "FAIL"
                  ? "bg-rose-500"
                  : ep.status === "WARN"
                  ? "bg-amber-400"
                  : "bg-emerald-500";
              const barWidth =
                ep.status === "FAIL" ? "w-5/6" : ep.status === "WARN" ? "w-3/5" : "w-full";
              const labelColor =
                ep.status === "FAIL"
                  ? "text-rose-400"
                  : ep.status === "WARN"
                  ? "text-amber-300"
                  : "text-emerald-400";

              return (
                <button
                  key={ep.key}
                  type="button"
                  onClick={() => onOpenWaterfall(ep.lastRunId)}
                  className="w-full grid grid-cols-12 items-center gap-4 text-left rounded-xl px-3 py-2 hover:bg-slate-800/40 transition cursor-pointer"
                >
                  <div className="col-span-12 md:col-span-4 font-mono text-xs text-slate-200 truncate">
                    {ep.key}
                  </div>
                  <div className="col-span-8 md:col-span-5 h-3 rounded-full bg-slate-800 overflow-hidden">
                    <div className={`h-full rounded-full ${barColor} ${barWidth}`} />
                  </div>
                  <div className={`col-span-4 md:col-span-3 text-xs font-semibold text-right ${labelColor}`}>
                    {ep.summary}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Chaos Runs Table */}
      <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6">
        <h2 className="text-sm font-bold text-white mb-4">Recent Chaos Runs</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 uppercase tracking-wider">
                <th className="py-2.5 pr-4">Run ID</th>
                <th className="py-2.5 pr-4">Endpoint</th>
                <th className="py-2.5 pr-4">Probe Type</th>
                <th className="py-2.5 pr-4">Result</th>
                <th className="py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {runs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    No runs recorded in MongoDB yet.
                  </td>
                </tr>
              ) : (
                runs.map((run) => {
                  const pillStyle =
                    run.status === "FAIL"
                      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                      : run.status === "WARN"
                      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
                  const okCount = run.summaryMetrics?.successCount ?? 0;
                  const total = run.summaryMetrics?.totalRequests ?? run.concurrency;
                  const resultDetail =
                    run.status === "FAIL" && run.probeType === "race_burst"
                      ? `FAIL · Double Spend (${okCount}/${total})`
                      : run.status === "WARN"
                      ? `WARN · 500 Server Crash (${run.summaryMetrics?.serverErrorCount || 1})`
                      : `${run.status} · ${run.severity}`;

                  return (
                    <tr key={run._id} className="hover:bg-slate-800/30">
                      <td className="py-3 pr-4 font-mono font-semibold text-indigo-300">
                        {run.runCode}
                      </td>
                      <td className="py-3 pr-4 font-mono text-slate-200">
                        {run.method} {run.endpoint}
                      </td>
                      <td className="py-3 pr-4 text-slate-300">
                        {run.probeType === "race_burst"
                          ? `${run.concurrency}x Race Burst`
                          : PROBE_LABELS[run.probeType] || run.probeType}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${pillStyle}`}
                        >
                          {resultDetail}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenWaterfall(run._id)}
                          className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
                        >
                          {run.probeType === "payload_fuzzer" ? "View Diff" : "View Waterfall"}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
