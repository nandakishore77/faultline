import express from "express";
import { GoldenTrace } from "../models/GoldenTrace.js";
import { Project } from "../models/Project.js";
import { requireAuth } from "../middleware/auth.js";
import { validateChaosTarget } from "../utils/guardrails.js";
import { diffSchemas, extractSchemaFromValue } from "../utils/schemaDiff.js";
import { recordLiveTraceSchema, validateBody } from "../utils/validation.js";

const router = express.Router();

function resolveTargetUrl(project, trace) {
  if (trace.targetUrl) return trace.targetUrl;
  const base = project.baseUrl.replace(/\/+$/, "");
  let ep = (trace.endpoint || "").replace(/^(GET|POST|PUT|PATCH|DELETE)\s+/i, "").trim();
  if (base.endsWith("/api") && ep.startsWith("/api/")) {
    ep = ep.slice(4);
  }
  return `${base}${ep.startsWith("/") ? ep : `/${ep}`}`;
}

export async function replaySingleGoldenTrace(project, trace, overrideBaseUrl = null) {
  let targetUrl = resolveTargetUrl(project, trace);
  if (overrideBaseUrl) {
    const cleanBase = overrideBaseUrl.replace(/\/+$/, "");
    let ep = (trace.endpoint || "").replace(/^(GET|POST|PUT|PATCH|DELETE)\s+/i, "").trim();
    if (cleanBase.endsWith("/api") && ep.startsWith("/api/")) {
      ep = ep.slice(4);
    }
    targetUrl = `${cleanBase}${ep.startsWith("/") ? ep : `/${ep}`}`;
  }

  const guardrail = await validateChaosTarget({ targetUrl, project, concurrency: 1 });
  if (!guardrail.allowed) {
    return {
      ok: false,
      error: guardrail.reason,
      status: "ERROR",
      drifts: [],
    };
  }

  const method = (trace.method || "GET").toUpperCase();
  const resp = await fetch(targetUrl, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(trace.requestHeaders || {}),
    },
    body: method !== "GET" && trace.requestBody ? JSON.stringify(trace.requestBody) : undefined,
    signal: AbortSignal.timeout(8000),
  });

  const rawText = await resp.text();
  let candidatePayload;
  try {
    candidatePayload = rawText ? JSON.parse(rawText) : {};
  } catch {
    return {
      ok: false,
      status: "ERROR",
      statusCode: resp.status,
      error: `Expected JSON response from ${targetUrl}, got non-JSON (${resp.status})`,
      drifts: [],
    };
  }

  const expectedSchema =
    trace.expectedSchema && Object.keys(trace.expectedSchema).length > 0
      ? trace.expectedSchema
      : extractSchemaFromValue(trace.sampleResponse || {});
  const actualSchema = extractSchemaFromValue(candidatePayload);
  const drifts = diffSchemas(expectedSchema, actualSchema);
  const status = drifts.length > 0 ? "DRIFT" : "PASS";

  trace.lastReplayStatus = status;
  trace.lastReplayedAt = new Date();
  trace.driftReport = {
    targetUrl,
    httpStatus: resp.status,
    expectedSchema,
    actualSchema,
    candidatePayload,
    drifts,
  };
  await trace.save();

  return {
    ok: true,
    status,
    httpStatus: resp.status,
    targetUrl,
    drifts,
    expectedSchema,
    actualSchema,
    candidatePayload,
    trace,
  };
}

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const { projectId } = req.query;
    const filter = {};
    if (projectId) {
      const owns = await Project.findOne({ _id: projectId, ownerId: req.user.sub });
      if (!owns) return res.status(404).json({ error: "Project not found" });
      filter.projectId = projectId;
    } else {
      const projects = await Project.find({ ownerId: req.user.sub }).select("_id");
      filter.projectId = { $in: projects.map((p) => p._id) };
    }
    const traces = await GoldenTrace.find(filter).sort({ updatedAt: -1 }).lean();
    return res.json({ goldenTraces: traces });
  } catch (err) {
    next(err);
  }
});

/**
 * Ingest endpoint called automatically by @faultline/trace-recorder Express middleware
 * or manually from the UI to save a live Golden Trace contract.
 */
router.post("/ingest", requireAuth, async (req, res, next) => {
  try {
    const {
      projectId,
      flowName,
      method = "GET",
      endpoint,
      targetUrl = "",
      requestHeaders = {},
      requestBody = {},
      expectedSchema,
      sampleResponse = {},
    } = req.body || {};

    if (!projectId || !endpoint) {
      return res.status(400).json({ error: "projectId and endpoint are required" });
    }

    const project = await Project.findOne({ _id: projectId, ownerId: req.user.sub });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const computedSchema =
      expectedSchema && Object.keys(expectedSchema).length > 0
        ? expectedSchema
        : extractSchemaFromValue(sampleResponse);

    const upperMethod = method.toUpperCase();
    const trace = await GoldenTrace.findOneAndUpdate(
      { projectId: project._id, method: upperMethod, endpoint },
      {
        $set: {
          flowName: flowName || `${upperMethod} ${endpoint}`,
          targetUrl,
          requestHeaders,
          requestBody,
          expectedSchema: computedSchema,
          sampleResponse,
          lastReplayStatus: "PASS",
        },
      },
      { new: true, upsert: true }
    );

    return res.status(201).json({ goldenTrace: trace });
  } catch (err) {
    next(err);
  }
});

/**
 * Record a Golden Trace directly by calling a live URL from FaultLine UI
 */
router.post("/record-live", requireAuth, validateBody(recordLiveTraceSchema), async (req, res, next) => {
  try {
    const { projectId, flowName, method, targetUrl, headers, body = {} } = req.body;
    const project = await Project.findOne({ _id: projectId, ownerId: req.user.sub });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const guardrail = await validateChaosTarget({ targetUrl, project, concurrency: 1 });
    if (!guardrail.allowed) {
      return res.status(403).json({ error: guardrail.reason });
    }

    const upperMethod = method.toUpperCase();
    const resp = await fetch(targetUrl, {
      method: upperMethod,
      headers: { "Content-Type": "application/json", ...headers },
      body: upperMethod !== "GET" ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });

    const sampleResponse = await resp.json();
    const expectedSchema = extractSchemaFromValue(sampleResponse);
    const parsedUrl = new URL(targetUrl);
    const endpoint = parsedUrl.pathname;

    const trace = await GoldenTrace.findOneAndUpdate(
      { projectId: project._id, method: upperMethod, endpoint },
      {
        $set: {
          flowName: flowName || `${upperMethod} ${endpoint}`,
          targetUrl,
          requestHeaders: headers,
          requestBody: body,
          expectedSchema,
          sampleResponse,
          lastReplayStatus: "PASS",
          lastReplayedAt: new Date(),
          driftReport: { drifts: [], httpStatus: resp.status },
        },
      },
      { new: true, upsert: true }
    );

    return res.status(201).json({ goldenTrace: trace });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/replay", requireAuth, async (req, res, next) => {
  try {
    const trace = await GoldenTrace.findById(req.params.id);
    if (!trace) return res.status(404).json({ error: "Golden trace not found" });

    const project = await Project.findOne({ _id: trace.projectId, ownerId: req.user.sub });
    if (!project) return res.status(403).json({ error: "Access denied" });

    const { overrideBaseUrl } = req.body || {};
    const result = await replaySingleGoldenTrace(project, trace, overrideBaseUrl || null);
    if (!result.ok) {
      return res.status(400).json({ error: result.error, result });
    }
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", requireAuth, async (req, res, next) => {
  try {
    const trace = await GoldenTrace.findById(req.params.id);
    if (!trace) return res.status(404).json({ error: "Golden trace not found" });
    const project = await Project.findOne({ _id: trace.projectId, ownerId: req.user.sub });
    if (!project) return res.status(403).json({ error: "Access denied" });
    await trace.deleteOne();
    return res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.post("/simulate-drift", requireAuth, async (req, res, next) => {
  try {
    const { goldenPayload, candidatePayload } = req.body || {};
    const golden = goldenPayload || {
      user_name: "Nanda",
      totalAmount: 500,
      currency: "INR",
    };
    const candidate = candidatePayload || {
      username: "Nanda",
      totalAmount: "500",
      currency: "INR",
    };

    const expectedSchema = extractSchemaFromValue(golden);
    const actualSchema = extractSchemaFromValue(candidate);
    const drifts = diffSchemas(expectedSchema, actualSchema);
    const status = drifts.length > 0 ? "DRIFT" : "PASS";
    const prComment =
      drifts.length > 0
        ? `Race Burst Probes: 4/4 Passed | Golden Trace Replay: ${drifts.length} Breaking Drift(s) — Merge Blocked until contract is fixed.`
        : "Race Burst Probes: 4/4 Passed | Golden Trace Replay: 0 Schema Drifts — Safe to Merge.";

    return res.json({ status, drifts, prComment, golden, candidate, expectedSchema, actualSchema });
  } catch (err) {
    next(err);
  }
});

export default router;
