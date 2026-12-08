import express from "express";
import { ChaosRun } from "../models/ChaosRun.js";
import { Project } from "../models/Project.js";
import { requireAuth } from "../middleware/auth.js";
import { getQueueStatus, pickNextChaosWorker } from "../queue/chaosQueue.js";

const router = express.Router();

router.get("/queue", requireAuth, async (_req, res, next) => {
  try {
    const queue = await getQueueStatus();
    return res.json({ queue });
  } catch (err) {
    next(err);
  }
});

router.get("/anomalies", requireAuth, async (req, res, next) => {
  try {
    const { projectId } = req.query;
    let project = null;
    if (projectId) {
      project = await Project.findOne({ _id: projectId, ownerId: req.user.sub });
    } else {
      project = await Project.findOne({ ownerId: req.user.sub }).sort({ createdAt: 1 });
    }
    if (!project) return res.status(404).json({ error: "Project not found" });

    // Chronological order so Python calculates accurate trend slopes & Z-scores
    const runs = await ChaosRun.find({ projectId: project._id })
      .sort({ createdAt: 1 })
      .limit(100)
      .select("runCode endpoint method probeType status summaryMetrics createdAt")
      .lean();

    const points = runs.map((r) => {
      const total = r.summaryMetrics?.totalRequests || 1;
      const ok = r.summaryMetrics?.successCount || 0;
      const failed = Math.max(0, total - ok);
      return {
        runCode: r.runCode,
        endpoint: `${r.method} ${r.endpoint}`,
        probeType: r.probeType,
        status: r.status,
        p95LatencyMs: Number(r.summaryMetrics?.p95LatencyMs || 0),
        avgLatencyMs: Number(r.summaryMetrics?.avgLatencyMs || 0),
        totalRequests: total,
        failedRequests: failed,
        createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : undefined,
      };
    });

    const workerUrl = pickNextChaosWorker();
    const pyResp = await fetch(`${workerUrl}/analyze-anomalies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectName: project.name,
        points,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!pyResp.ok) {
      return res.status(502).json({ error: `Anomaly engine returned HTTP ${pyResp.status}` });
    }

    const analysis = await pyResp.json();
    const queue = await getQueueStatus();
    return res.json({ ...analysis, queue });
  } catch (err) {
    next(err);
  }
});

export default router;
