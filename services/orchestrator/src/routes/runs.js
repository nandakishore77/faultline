import express from "express";
import { ChaosRun } from "../models/ChaosRun.js";
import { Project } from "../models/Project.js";
import { requireAuth } from "../middleware/auth.js";
import { validateChaosTarget } from "../utils/guardrails.js";
import { computeProjectHealth } from "../utils/healthScore.js";
import { normalizeServiceUrl } from "../utils/urls.js";
import { launchRunSchema, validateBody } from "../utils/validation.js";

const router = express.Router();

const CHAOS_ENGINE_URL = normalizeServiceUrl(
  process.env.CHAOS_ENGINE_URL,
  "http://127.0.0.1:8000"
);
const PORT = Number(process.env.PORT || 5000);
const PUBLIC_SELF_URL = normalizeServiceUrl(
  process.env.RENDER_EXTERNAL_URL || process.env.ORCHESTRATOR_PUBLIC_URL,
  `http://127.0.0.1:${PORT}`
);
const INTERNAL_SHARED_SECRET = process.env.INTERNAL_SHARED_SECRET || "faultline_internal_secret";

function nowTag() {
  const d = new Date();
  return d.toTimeString().split(" ")[0] + "." + String(d.getMilliseconds()).padStart(3, "0");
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
      const userProjects = await Project.find({ ownerId: req.user.sub }).select("_id");
      filter.projectId = { $in: userProjects.map((p) => p._id) };
    }

    const runs = await ChaosRun.find(filter)
      .sort({ createdAt: -1 })
      .limit(40)
      .select("-requestTraces.headers")
      .lean();
    return res.json({ runs });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requireAuth, async (req, res, next) => {
  try {
    const run = await ChaosRun.findById(req.params.id).lean();
    if (!run) return res.status(404).json({ error: "Chaos run not found" });

    const project = await Project.findOne({ _id: run.projectId, ownerId: req.user.sub });
    if (!project) return res.status(403).json({ error: "Access denied" });

    return res.json({ run });
  } catch (err) {
    next(err);
  }
});

router.post("/launch", requireAuth, validateBody(launchRunSchema), async (req, res, next) => {
  const io = req.app.get("io");
  try {
    const {
      projectId,
      method,
      targetUrl,
      headers,
      body = {},
      probeType,
      concurrency,
      windowMs,
      expectedRule,
    } = req.body;

    const project = await Project.findOne({ _id: projectId, ownerId: req.user.sub });
    if (!project) {
      return res.status(404).json({ error: "Project not found" });
    }

    const guardrail = await validateChaosTarget({ targetUrl, project, concurrency });
    if (!guardrail.allowed) {
      return res.status(403).json({ error: guardrail.reason });
    }

    const parsedUrl = new URL(targetUrl);
    const endpointPath = parsedUrl.pathname.replace(/^\/api/, "") || parsedUrl.pathname;
    const totalRuns = await ChaosRun.countDocuments({ projectId: project._id });
    const runCode = `#RUN-${String(totalRuns + 1).padStart(3, "0")}`;

    const run = await ChaosRun.create({
      runCode,
      projectId: project._id,
      method: method.toUpperCase(),
      endpoint: endpointPath,
      targetUrl,
      probeType,
      concurrency: guardrail.cappedConcurrency,
      expectedRule,
      status: "RUNNING",
      severity: "OK",
    });

    const emitTelemetry = (message, level = "info") => {
      if (io) {
        io.emit("probe:log", {
          runId: run._id.toString(),
          runCode,
          ts: nowTag(),
          level,
          message,
        });
      }
    };

    emitTelemetry(
      `Express verified ${guardrail.isLocal ? "localhost" : "domain-verified"} target & dispatched ${runCode} to Python Engine`,
      "info"
    );

    const engineResp = await fetch(`${CHAOS_ENGINE_URL}/run-probe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runId: run._id.toString(),
        runCode,
        method: method.toUpperCase(),
        url: targetUrl,
        headers,
        body,
        probeType,
        concurrency: guardrail.cappedConcurrency,
        windowMs: Number(windowMs) || 5,
        expectedRule,
        callbackUrl: `${PUBLIC_SELF_URL}/api/internal/telemetry`,
        internalSecret: INTERNAL_SHARED_SECRET,
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (!engineResp.ok) {
      const text = await engineResp.text();
      run.status = "WARN";
      run.diagnosis = `Python Chaos Engine returned HTTP ${engineResp.status}: ${text}`;
      await run.save();
      return res.status(502).json({ error: run.diagnosis, run });
    }

    const result = await engineResp.json();

    run.status = result.status;
    run.severity = result.severity;
    run.summaryMetrics = result.summaryMetrics;
    run.requestTraces = result.requestTraces;
    run.expectedVsActual = result.expectedVsActual;
    run.diagnosis = result.diagnosis;
    run.fixPatterns = result.fixPatterns;
    await run.save();

    const recentRuns = await ChaosRun.find({ projectId: project._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    const health = computeProjectHealth(recentRuns);
    project.healthScore = health.healthScore;
    await project.save();

    if (io) {
      io.emit("probe:complete", {
        runId: run._id.toString(),
        runCode,
        status: run.status,
        healthScore: project.healthScore,
      });
    }

    return res.status(201).json({ run, projectHealth: health });
  } catch (err) {
    next(err);
  }
});

export default router;
