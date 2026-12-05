const DEFAULT_REDACT = new Set([
  "password",
  "passwordhash",
  "token",
  "secret",
  "authorization",
  "apikey",
  "api_key",
  "cvv",
  "pin",
]);

/**
 * Recursively extracts a lightweight structural type schema from any JSON value.
 */
export function extractSchema(value, depth = 0) {
  if (depth > 8) return "any";
  if (value === null) return "null";
  if (Array.isArray(value)) {
    if (value.length === 0) return ["any"];
    return [extractSchema(value[0], depth + 1)];
  }
  const t = typeof value;
  if (t !== "object") return t;

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    out[key] = extractSchema(val, depth + 1);
  }
  return out;
}

/**
 * Recursively redacts sensitive fields before sending sample payloads to FaultLine.
 */
export function redactPayload(value, redactSet = DEFAULT_REDACT, depth = 0) {
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 5).map((item) => redactPayload(item, redactSet, depth + 1));
  }
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (redactSet.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = redactPayload(val, redactSet, depth + 1);
    }
  }
  return out;
}

/**
 * Express middleware that passively captures 2xx JSON responses and ships
 * Golden Traces to FaultLine Orchestrator without blocking the API response.
 *
 * @param {object} options
 * @param {string} options.apiKey - FaultLine API Key (x-api-key)
 * @param {string} options.projectId - FaultLine Project ID
 * @param {string} [options.orchestratorUrl="http://127.0.0.1:5000"]
 * @param {number} [options.sampleRate=1.0] - Fraction of requests to capture (0..1)
 * @param {string[]} [options.ignorePaths=["/health", "/api/health"]]
 * @param {string[]} [options.redactFields]
 */
export function faultlineTraceRecorder(options = {}) {
  const {
    apiKey,
    projectId,
    orchestratorUrl = "http://127.0.0.1:5000",
    sampleRate = 1.0,
    ignorePaths = ["/health", "/api/health", "/favicon.ico"],
    redactFields = [],
  } = options;

  if (!apiKey || !projectId) {
    throw new Error("@faultline/trace-recorder requires both 'apiKey' and 'projectId'");
  }

  const normalizedBase = orchestratorUrl.replace(/\/+$/, "");
  const redactSet = new Set([
    ...DEFAULT_REDACT,
    ...redactFields.map((f) => String(f).toLowerCase()),
  ]);

  return function traceRecorderMiddleware(req, res, next) {
    const reqPath = (req.originalUrl || req.path || req.url || "/").split("?")[0];
    if (ignorePaths.some((p) => reqPath === p || reqPath.startsWith(p + "/"))) {
      return next();
    }
    if (sampleRate < 1 && Math.random() > sampleRate) {
      return next();
    }

    const startedAt = Date.now();
    let capturedBody;
    let captured = false;

    if (typeof res.json === "function") {
      const originalJson = res.json.bind(res);
      res.json = function wrappedJson(body) {
        if (!captured) {
          captured = true;
          capturedBody = body;
        }
        return originalJson(body);
      };
    }

    res.on("finish", () => {
      if (!captured || res.statusCode < 200 || res.statusCode >= 300) return;
      if (capturedBody === undefined || capturedBody === null || typeof capturedBody !== "object") {
        return;
      }

      const payload = {
        projectId,
        flowName: `${req.method.toUpperCase()} ${reqPath}`,
        method: req.method.toUpperCase(),
        endpoint: reqPath,
        statusCode: res.statusCode,
        latencyMs: Date.now() - startedAt,
        requestBody: req.method !== "GET" ? redactPayload(req.body || {}, redactSet) : {},
        expectedSchema: extractSchema(capturedBody),
        sampleResponse: redactPayload(capturedBody, redactSet),
        recordedAt: new Date().toISOString(),
      };

      // Fire-and-forget async ingest so target API latency is unaffected
      fetch(`${normalizedBase}/api/golden-traces/ingest`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(3000),
      }).catch(() => {
        // Never crash or slow down host Express app if FaultLine is offline
      });
    });

    return next();
  };
}

export default faultlineTraceRecorder;
