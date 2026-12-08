import express from "express";
import { ChaosRun } from "../models/ChaosRun.js";
import { Project } from "../models/Project.js";
import { requireAuth } from "../middleware/auth.js";
import { validateChaosTarget } from "../utils/guardrails.js";
import { normalizeServiceUrl } from "../utils/urls.js";
import { launchRunSchema, validateBody } from "../utils/validation.js";
import { enqueueChaosProbeJob } from "../queue/chaosQueue.js";

const router = express.Router();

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

    const job = await enqueueChaosProbeJob(
      {
        runMongoId: run._id.toString(),
        projectId: project._id.toString(),
        probePayload: {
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
        },
      },
      io
    );

    emitTelemetry(
      `Express verified ${guardrail.isLocal ? "localhost" : "domain-verified"} target & queued ${runCode} (${job.queueMode} job #${job.jobId})`,
      "info"
    );

    if (req.query.async === "true") {
      return res.status(202).json({
        queued: true,
        jobId: job.jobId,
        queueMode: job.queueMode,
        run,
      });
    }

    const result = await job.waitForResult();
    if (result?.engineError) {
      return res.status(502).json({ error: result.engineError, run: result.run });
    }

    return res.status(201).json({
      jobId: job.jobId,
      queueMode: job.queueMode,
      run: result.run,
      projectHealth: result.projectHealth,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
