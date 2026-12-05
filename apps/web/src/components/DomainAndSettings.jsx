import { useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert, Plus, Save, KeyRound, Trash2, Copy, Check } from "lucide-react";
import { api, API_BASE } from "../api/client";

export default function DomainAndSettings({
  project,
  projects,
  mode,
  onSelectProject,
  onProjectUpdated,
  onProjectCreated,
}) {
  const [name, setName] = useState(project?.name || "");
  const [baseUrl, setBaseUrl] = useState(project?.baseUrl || "");
  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("http://localhost:5050/api");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  // Phase 2 API Keys for @faultline/trace-recorder & GitHub Action CI Gate
  const [apiKeys, setApiKeys] = useState([]);
  const [keyLabel, setKeyLabel] = useState("GitHub Actions PR Gate");
  const [newRawKey, setNewRawKey] = useState("");
  const [copiedKey, setCopiedKey] = useState(false);

  async function loadKeys() {
    try {
      const res = await api.getApiKeys();
      setApiKeys(res.apiKeys || []);
    } catch {
      // ignore if unmounted
    }
  }

  useEffect(() => {
    setName(project?.name || "");
    setBaseUrl(project?.baseUrl || "");
  }, [project?._id]);

  useEffect(() => {
    if (mode === "settings") {
      loadKeys();
    }
  }, [mode]);

  async function handleVerify() {
    setMsg("");
    setError("");
    try {
      const res = await api.verifyDomain(project._id);
      onProjectUpdated(res.project);
      setMsg(res.reason || "Domain ownership verified successfully!");
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleUpdateProject(e) {
    e.preventDefault();
    setMsg("");
    setError("");
    try {
      const res = await api.updateProject(project._id, { name, baseUrl });
      onProjectUpdated(res.project);
      setMsg("Project settings saved.");
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCreateProject(e) {
    e.preventDefault();
    setMsg("");
    setError("");
    try {
      const res = await api.createProject({ name: newName, baseUrl: newUrl });
      onProjectCreated(res.project);
      setNewName("");
      setMsg(`Created project '${res.project.name}'`);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCreateApiKey(e) {
    e.preventDefault();
    setError("");
    try {
      const res = await api.createApiKey(keyLabel);
      setNewRawKey(res.rawKey);
      await loadKeys();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDeleteKey(id) {
    setError("");
    try {
      await api.deleteApiKey(id);
      await loadKeys();
    } catch (err) {
      setError(err.message);
    }
  }

  function copyText(txt) {
    navigator.clipboard?.writeText(txt);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-300">
          {msg}
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {mode === "verification" ? (
        <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold text-white flex items-center gap-2">
                {project?.isVerified ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                ) : (
                  <ShieldAlert className="w-5 h-5 text-amber-400" />
                )}
                Domain Ownership & SSRF Abuse Guardrails
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Prevents FaultLine from being misused against unverified external domains or cloud metadata IPs.
              </p>
            </div>
            <button
              type="button"
              onClick={handleVerify}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
            >
              Verify Domain Now
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
              <div className="font-bold text-slate-200">Verification Token</div>
              <div className="font-mono text-indigo-300 bg-black/50 px-3 py-2 rounded-lg">
                {project?.verifyToken}
              </div>
              <p className="text-slate-400 leading-relaxed">
                For external staging URLs, host a plain-text file at{" "}
                <code className="text-slate-200">/.well-known/faultline-verify.txt</code> containing
                this token. Localhost targets (like the MiniWallet Sandbox) are auto-verified.
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
              <div className="font-bold text-slate-200">Active Guardrails</div>
              <ul className="space-y-1.5 text-slate-400">
                <li>✓ Cloud metadata IPs (`169.254.169.254`) strictly blocked</li>
                <li>✓ Private non-localhost RFC1918 ranges blocked</li>
                <li>✓ Burst concurrency hard-capped at 50 threads per run</li>
                <li>✓ MongoDB `chaos_runs` auto-expire after 30 days (TTL index)</li>
              </ul>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleUpdateProject}
              className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-4"
            >
              <h2 className="text-base font-bold text-white">Active Project Settings</h2>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Switch Active Project</label>
                <select
                  value={project?._id || ""}
                  onChange={(e) => {
                    const p = projects.find((x) => x._id === e.target.value);
                    if (p) {
                      onSelectProject(p);
                      setName(p.name);
                      setBaseUrl(p.baseUrl);
                    }
                  }}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  {projects.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name} ({p.baseUrl})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Project Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Target Base URL</label>
                <input
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-white"
                />
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save Settings
              </button>
            </form>

            <form
              onSubmit={handleCreateProject}
              className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-4"
            >
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-indigo-400" />
                Create New Target Project
              </h2>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Payments-Staging-API"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Base URL</label>
                <input
                  type="text"
                  required
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-white"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Project
              </button>
            </form>
          </div>

          {/* Phase 2 SDK & CI/CD API Keys */}
          <div className="rounded-2xl border border-slate-800 bg-[#0f1625] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-indigo-400" />
                  Phase 2 SDK & CI/CD API Keys
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Use an API key with <code className="text-indigo-300">@faultline/trace-recorder</code> and the GitHub Actions PR Gate.
                </p>
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                Project ID: <span className="text-indigo-300">{project?._id}</span>
              </div>
            </div>

            <form onSubmit={handleCreateApiKey} className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                value={keyLabel}
                onChange={(e) => setKeyLabel(e.target.value)}
                placeholder="Key label (e.g. GitHub Actions)"
                className="flex-1 min-w-[200px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Generate API Key
              </button>
            </form>

            {newRawKey && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold text-emerald-300">New API Key Created (copy now):</div>
                  <div className="font-mono text-white mt-0.5">{newRawKey}</div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(newRawKey)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-200 font-semibold cursor-pointer"
                >
                  {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey ? "Copied" : "Copy Key"}
                </button>
              </div>
            )}

            <div className="space-y-2">
              {apiKeys.map((k) => (
                <div
                  key={k._id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-semibold text-white">{k.label}</span>
                    <span className="ml-3 font-mono text-slate-400">{k.tokenPrefix}••••••••</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteKey(k._id)}
                    className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                    title="Revoke API key"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-800 bg-black/50 p-4 text-[11px] font-mono text-emerald-300 overflow-x-auto">
              <div className="text-slate-400 mb-1.5">// 1-Line Express Middleware Setup (@faultline/trace-recorder)</div>
              {`import { faultlineTraceRecorder } from "@faultline/trace-recorder";\napp.use(faultlineTraceRecorder({\n  apiKey: "${newRawKey || "fl_live_demo_9a2c3b4d5e6f7a8b"}",\n  projectId: "${project?._id || "<PROJECT_ID>"}",\n  orchestratorUrl: "${API_BASE}"\n}));`}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
