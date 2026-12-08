import { useEffect, useState } from "react";
import { GitBranch, Play, Plus, Trash2, AlertTriangle, CheckCircle2 } from "lucide-react";
import { api, SANDBOX_BASE } from "../api/client";

const FAULT_OPTIONS = [
  { id: "none", label: "None (Clean Step)" },
  { id: "drop_auth", label: "Drop Auth Mid-Flow" },
  { id: "delay_ms", label: "Inject Network Delay (350ms)" },
  { id: "duplicate_burst", label: "Concurrent Burst (5x Race)" },
  { id: "corrupt_field", label: "Corrupt Body Field (null)" },
];

export default function WorkflowChaos({ project }) {
  const base = (project?.baseUrl || `${SANDBOX_BASE}/api`).replace(/\/+$/, "");

  const [workflowName, setWorkflowName] = useState("Checkout & Coupon Saga Chain");
  const [steps, setSteps] = useState([
    {
      name: "Verify User Profile",
      method: "GET",
      url: `${base}/users/profile`,
      bodyText: "{}",
      faultInjection: "none",
    },
    {
      name: "Claim Promo Coupon",
      method: "POST",
      url: `${base}/coupons/claim`,
      bodyText: JSON.stringify({ userId: "nanda_01", couponCode: "WELCOME50" }),
      faultInjection: "duplicate_burst",
      faultValue: 5,
    },
    {
      name: "Transfer Wallet Balance",
      method: "POST",
      url: `${base}/wallet/transfer`,
      bodyText: JSON.stringify({ fromUser: "nanda_01", toUser: "merchant_99", amount: 500 }),
      faultInjection: "none",
    },
  ]);

  const [workflows, setWorkflows] = useState([]);
  const [activeWf, setActiveWf] = useState(null);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState("");

  async function loadWorkflows() {
    if (!project?._id) return;
    try {
      const res = await api.getWorkflows(project._id);
      setWorkflows(res.workflows || []);
      if (!activeWf && res.workflows?.[0]) {
        setActiveWf(res.workflows[0]);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadWorkflows();
  }, [project?._id]);

  function applyPreset(presetId) {
    if (presetId === "partial_commit") {
      setWorkflowName("Partial Commit / Orphan Coupon Risk");
      setSteps([
        {
          name: "Claim Coupon (Mutates DB)",
          method: "POST",
          url: `${base}/coupons/claim`,
          bodyText: JSON.stringify({ userId: "nanda_01", couponCode: "WELCOME50" }),
          faultInjection: "none",
        },
        {
          name: "Create Order (Corrupted Mid-Flow)",
          method: "POST",
          url: `${base}/orders/create`,
          bodyText: JSON.stringify({ item: "keyboard", qty: 1, price: 2499 }),
          faultInjection: "corrupt_field",
        },
      ]);
    } else {
      setWorkflowName("Checkout & Coupon Saga Chain");
      setSteps([
        {
          name: "Verify User Profile",
          method: "GET",
          url: `${base}/users/profile`,
          bodyText: "{}",
          faultInjection: "none",
        },
        {
          name: "Claim Promo Coupon",
          method: "POST",
          url: `${base}/coupons/claim`,
          bodyText: JSON.stringify({ userId: "nanda_01", couponCode: "WELCOME50" }),
          faultInjection: "duplicate_burst",
          faultValue: 5,
        },
        {
          name: "Transfer Wallet Balance",
          method: "POST",
          url: `${base}/wallet/transfer`,
          bodyText: JSON.stringify({ fromUser: "nanda_01", toUser: "merchant_99", amount: 500 }),
          faultInjection: "none",
        },
      ]);
    }
  }

  function updateStep(idx, field, val) {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, [field]: val } : s)));
  }

  function addStep() {
    setSteps((prev) => [
      ...prev,
      {
        name: `Step ${prev.length + 1}`,
        method: "POST",
        url: `${base}/orders/create`,
        bodyText: JSON.stringify({ item: "mechanical-keyboard", qty: 1, price: 2499 }),
        faultInjection: "none",
      },
    ]);
  }

  function removeStep(idx) {
    if (steps.length <= 2) return;
    setSteps((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleLaunch(e) {
    e.preventDefault();
    setError("");
    let preparedSteps;
    try {
      preparedSteps = steps.map((s) => ({
        name: s.name,
        method: s.method,
        url: s.url.trim(),
        headers: { Authorization: "Bearer demo-valid-token" },
        body: s.method === "GET" ? {} : JSON.parse(s.bodyText || "{}"),
        faultInjection: s.faultInjection,
        faultValue:
          s.faultInjection === "duplicate_burst"
            ? Number(s.faultValue || 5)
            : s.faultInjection === "delay_ms"
            ? 350
            : undefined,
      }));
    } catch {
      setError("One of the workflow steps contains invalid JSON body.");
      return;
    }

    setLaunching(true);
    try {
      await api.sandboxReset().catch(() => {});
      const res = await api.launchWorkflow({
        projectId: project._id,
        name: workflowName,
        steps: preparedSteps,
      });
      setActiveWf(res.workflow);
      await loadWorkflows();
    } catch (err) {
      setError(err.message);
    } finally {
      setLaunching(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0f1625] px-6 py-4">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <GitBranch className="w-5 h-5 text-indigo-400" />
            Multi-Step Workflow Chaos (v3.0)
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Chain multiple API calls, inject mid-flow faults (auth drop, 5x step race, null corruption), and catch orphan partial commits.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => applyPreset("saga")}
            className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-200 cursor-pointer"
          >
            Preset: Mid-Flow Race Chain
          </button>
          <button
            type="button"
            onClick={() => applyPreset("partial_commit")}
            className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-amber-300 cursor-pointer"
          >
            Preset: Partial Commit Crash
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Builder */}
      <form onSubmit={handleLaunch} className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={workflowName}
            onChange={(e) => setWorkflowName(e.target.value)}
            className="flex-1 min-w-[220px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={addStep}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Step
            </button>
            <button
              type="submit"
              disabled={launching}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {launching ? "Executing Chain..." : "Launch Workflow Chaos"}
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {steps.map((step, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 grid grid-cols-1 lg:grid-cols-12 gap-3 items-start"
            >
              <div className="lg:col-span-3 space-y-1.5">
                <div className="text-[11px] font-bold text-indigo-300">STEP {idx + 1}</div>
                <input
                  type="text"
                  value={step.name}
                  onChange={(e) => updateStep(idx, "name", e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>

              <div className="lg:col-span-4 space-y-1.5">
                <div className="text-[11px] text-slate-400">Endpoint</div>
                <div className="flex gap-1.5">
                  <select
                    value={step.method}
                    onChange={(e) => updateStep(idx, "method", e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-mono text-indigo-300"
                  >
                    {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={step.url}
                    onChange={(e) => updateStep(idx, "url", e.target.value)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                </div>
              </div>

              <div className="lg:col-span-2 space-y-1.5">
                <div className="text-[11px] text-slate-400">JSON Body</div>
                <input
                  type="text"
                  disabled={step.method === "GET"}
                  value={step.bodyText}
                  onChange={(e) => updateStep(idx, "bodyText", e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-emerald-300 disabled:opacity-40"
                />
              </div>

              <div className="lg:col-span-3 flex items-end gap-2">
                <div className="flex-1 space-y-1.5">
                  <div className="text-[11px] text-slate-400">Inject Fault</div>
                  <select
                    value={step.faultInjection}
                    onChange={(e) => updateStep(idx, "faultInjection", e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-amber-300"
                  >
                    {FAULT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                {steps.length > 2 && (
                  <button
                    type="button"
                    onClick={() => removeStep(idx)}
                    className="p-2 text-slate-500 hover:text-rose-400 cursor-pointer"
                    title="Remove step"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </form>

      {/* Active Workflow Execution Result */}
      {activeWf && (
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {activeWf.status === "PASS" ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-rose-400" />
              )}
              <div>
                <div className="text-sm font-bold text-white">
                  {activeWf.runCode} · {activeWf.name} ({activeWf.status})
                </div>
                <div className="text-xs text-slate-400">{activeWf.diagnosis}</div>
              </div>
            </div>
            <div className="text-xs font-mono text-slate-300">
              Total Time: {activeWf.totalDurationMs}ms
            </div>
          </div>

          <div className="space-y-2">
            {(activeWf.steps || []).map((st) => {
              const ok = st.statusCode >= 200 && st.statusCode < 300;
              return (
                <div
                  key={st.stepIndex}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-indigo-300">#{st.stepIndex}</span>
                    <span className="font-semibold text-white">{st.name}</span>
                    <span className="font-mono text-slate-400">
                      {st.method} {st.url}
                    </span>
                    {st.faultInjection !== "none" && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-mono">
                        fault:{st.faultInjection}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 font-mono">
                    {st.burstTotal && (
                      <span className="text-rose-300">
                        burst 2xx: {st.burstSuccessCount}/{st.burstTotal}
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        ok ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"
                      }`}
                    >
                      HTTP {st.statusCode || "ERR"}
                    </span>
                    <span className="text-slate-400">{st.durationMs}ms</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* History */}
      {workflows.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-5">
          <div className="text-xs font-bold text-slate-300 mb-3">Recent Workflow Chaos Runs</div>
          <div className="flex flex-wrap gap-2">
            {workflows.map((wf) => (
              <button
                key={wf._id}
                type="button"
                onClick={() => setActiveWf(wf)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-mono cursor-pointer transition ${
                  activeWf?._id === wf._id
                    ? "border-indigo-500 bg-indigo-500/15 text-indigo-200"
                    : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
                }`}
              >
                {wf.runCode} · {wf.status} · {wf.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
