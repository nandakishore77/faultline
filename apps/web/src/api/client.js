export const API_BASE = import.meta.env.VITE_API_URL || "http://127.0.0.1:5000";
export const SANDBOX_BASE = import.meta.env.VITE_SANDBOX_URL || "http://127.0.0.1:5050";

export function getStoredToken() {
  return localStorage.getItem("faultline_token") || "";
}

export function setStoredToken(token) {
  if (token) localStorage.setItem("faultline_token", token);
  else localStorage.removeItem("faultline_token");
}

const TRANSIENT_STATUSES = new Set([502, 503, 504]);

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: options.signal || controller.signal });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function request(url, options = {}) {
  const token = getStoredToken();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (token && !options.skipAuth) {
    headers.Authorization = `Bearer ${token}`;
  }

  const method = (options.method || "GET").toUpperCase();
  const maxAttempts = method === "GET" ? 2 : 1;
  const timeoutMs = options.timeoutMs || 15000;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let resp;
    try {
      resp = await fetchWithTimeout(url, { ...options, headers }, timeoutMs);
    } catch (err) {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw err;
    }

    if (TRANSIENT_STATUSES.has(resp.status) && attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 350));
      continue;
    }

    const text = await resp.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }

    if (!resp.ok) {
      const msg = data.error || data.message || `Request failed (${resp.status})`;
      if (resp.status === 404 && url.includes(API_BASE)) {
        throw new Error(`${msg} — restart "npm run dev" if you recently updated backend files.`);
      }
      throw new Error(msg);
    }
    return data;
  }
}

export const api = {
  demoLogin: () => request(`${API_BASE}/api/auth/demo`, { method: "POST", skipAuth: true }),
  login: (payload) =>
    request(`${API_BASE}/api/auth/login`, {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuth: true,
    }),
  register: (payload) =>
    request(`${API_BASE}/api/auth/register`, {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuth: true,
    }),
  me: () => request(`${API_BASE}/api/auth/me`),
  getApiKeys: () => request(`${API_BASE}/api/auth/api-keys`),
  createApiKey: (label) =>
    request(`${API_BASE}/api/auth/api-keys`, {
      method: "POST",
      body: JSON.stringify({ label }),
    }),
  deleteApiKey: (keyId) =>
    request(`${API_BASE}/api/auth/api-keys/${keyId}`, { method: "DELETE" }),
  getProjects: () => request(`${API_BASE}/api/projects`),
  createProject: (payload) =>
    request(`${API_BASE}/api/projects`, { method: "POST", body: JSON.stringify(payload) }),
  updateProject: (id, payload) =>
    request(`${API_BASE}/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  verifyDomain: (id) =>
    request(`${API_BASE}/api/projects/${id}/verify-domain`, { method: "POST" }),
  importOpenApi: (id, spec) =>
    request(`${API_BASE}/api/projects/${id}/import-openapi`, {
      method: "POST",
      body: JSON.stringify({ spec }),
    }),
  getRuns: (projectId) =>
    request(`${API_BASE}/api/runs${projectId ? `?projectId=${projectId}` : ""}`),
  getRun: (runId) => request(`${API_BASE}/api/runs/${runId}`),
  launchRun: (payload) =>
    request(`${API_BASE}/api/runs/launch`, {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 35000,
    }),
  getGoldenTraces: (projectId) =>
    request(`${API_BASE}/api/golden-traces${projectId ? `?projectId=${projectId}` : ""}`),
  recordGoldenTrace: (payload) =>
    request(`${API_BASE}/api/golden-traces/record-live`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  replayGoldenTrace: (traceId, overrideBaseUrl) =>
    request(`${API_BASE}/api/golden-traces/${traceId}/replay`, {
      method: "POST",
      body: JSON.stringify({ overrideBaseUrl }),
    }),
  deleteGoldenTrace: (traceId) =>
    request(`${API_BASE}/api/golden-traces/${traceId}`, { method: "DELETE" }),
  simulateDrift: (payload) =>
    request(`${API_BASE}/api/golden-traces/simulate-drift`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  runCiGate: async (payload) => {
    const token = getStoredToken();
    const resp = await fetchWithTimeout(
      `${API_BASE}/api/ci/gate`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      },
      35000
    );
    const text = await resp.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: `Unexpected server response (${resp.status}) — restart "npm run dev" to load Phase 2 routes.` };
    }
    if (!resp.ok && resp.status !== 422) {
      throw new Error(data.error || `CI Gate failed (${resp.status})`);
    }
    return data;
  },
  getWorkflows: (projectId) =>
    request(`${API_BASE}/api/workflows${projectId ? `?projectId=${projectId}` : ""}`),
  launchWorkflow: (payload) =>
    request(`${API_BASE}/api/workflows/launch`, {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 35000,
    }),
  getAnomalies: (projectId) =>
    request(`${API_BASE}/api/analytics/anomalies${projectId ? `?projectId=${projectId}` : ""}`),
  getQueueStatus: () => request(`${API_BASE}/api/analytics/queue`),
  downloadAuditPdf: async (projectId, projectName = "FaultLine") => {
    const token = getStoredToken();
    const resp = await fetchWithTimeout(
      `${API_BASE}/api/reports/${projectId}/audit.pdf`,
      { headers: { Authorization: `Bearer ${token}` } },
      20000
    );
    if (!resp.ok) {
      throw new Error(`Audit PDF generation failed (${resp.status})`);
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `FaultLine-Audit-${projectName.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  // Direct MiniWallet Demo Sandbox endpoints
  sandboxState: () => request(`${SANDBOX_BASE}/api/sandbox/state`, { skipAuth: true }),
  sandboxSetMode: (mode) =>
    request(`${SANDBOX_BASE}/api/sandbox/mode`, {
      method: "POST",
      body: JSON.stringify({ mode }),
      skipAuth: true,
    }),
  sandboxSetDriftMode: (schemaMode) =>
    request(`${SANDBOX_BASE}/api/sandbox/drift-mode`, {
      method: "POST",
      body: JSON.stringify({ schemaMode }),
      skipAuth: true,
    }),
  sandboxReset: () =>
    request(`${SANDBOX_BASE}/api/sandbox/reset`, { method: "POST", skipAuth: true }),
  sandboxOpenApi: () => request(`${SANDBOX_BASE}/openapi.json`, { skipAuth: true }),
};
