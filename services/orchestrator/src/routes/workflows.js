import express from "express";
import { WorkflowRun } from "../models/WorkflowRun.js";
import { Project } from "../models/Project.js";
import { requireAuth } from "../middleware/auth.js";
import { validateChaosTarget } from "../utils/guardrails.js";
import { pickNextChaosWorker } from "../queue/chaosQueue.js";
import { launchWorkflowSchema, validateBody } from "../utils/validation.js";

const router = express.Router();
const PORT = Number(process.env.PORT || 5000);
const PUBLIC_SELF_URL =
  process.env.RENDER_EXTERNAL_URL || process.env.ORCHESTRATOR_PUBLIC_URL || `http://127.0.0.1:${PORT}`;
const INTERNAL_SHARED_SECRET = process.env.INTERNAL_SHARED_SECRET || "faultline_internal_secret";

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
    const workflows = await WorkflowRun.find(filter).sort({ createdAt: -1 }).limit(30).lean();
    return res.json({ workflows });
  } catch (err) {
    next(err);
  }
});

router.post("/launch", requireAuth, validateBody(launchWorkflowSchema), async (req, res, next) => {
  try {
    const { projectId, name, steps } = req.body;
    const project = await Project.findOne({ _id: projectId, ownerId: req.user.sub });
    if (!project) return res.status(404).json({ error: "Project not found" });

    // SSRF & Domain Ownership verification for every step in the chain
    for (const step of steps) {
      const guardrail = await validateChaosTarget({
        targetUrl: step.url,
        project,
        concurrency: step.faultInjection === "duplicate_burst" ? Number(step.faultValue || 5) : 1,
      });
      if (!guardrail.allowed) {
        return res.status(403).json({ error: `Step '${step.name}': ${guardrail.reason}` });
      }
    }

    const total = await WorkflowRun.countDocuments({ projectId: project._id });
    const runCode = `#WF-${String(total + 1).padStart(3, "0")}`;

    const wfRun = await WorkflowRun.create({
      runCode,
      projectId: project._id,
      name,
      status: "RUNNING",
    });

    const workerUrl = pickNextChaosWorker();
    const engineResp = await fetch(`${workerUrl}/run-workflow-chaos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workflowId: wfRun._id.toString(),
        runCode,
        name,
        steps: steps.map((s, idx) => ({ ...s, stepIndex: idx + 1 })),
        callbackUrl: `${PUBLIC_SELF_URL.replace(/\/+$/, "")}/api/internal/telemetry`,
        internalSecret: INTERNAL_SHARED_SECRET,
      }),
      signal: AbortSignal.timeout(35000),
    });

    if (!engineResp.ok) {
      const errText = await engineResp.text();
      wfRun.status = "WARN";
      wfRun.diagnosis = `Chaos Worker failed (${engineResp.status}): ${errText}`;
      await wfRun.save();
      return res.status(502).json({ error: wfRun.diagnosis, workflow: wfRun });
    }

    const result = await engineResp.json();
    wfRun.status = result.status;
    wfRun.partialCommitRisk = Boolean(result.partialCommitRisk);
    wfRun.raceLeaks = Number(result.raceLeaks || 0);
    wfRun.totalDurationMs = Number(result.totalDurationMs || 0);
    wfRun.diagnosis = result.diagnosis;
    wfRun.steps = result.steps || [];
    await wfRun.save();

    return res.status(201).json({ workflow: wfRun });
  } catch (err) {
    next(err);
  }
});

export default router;
