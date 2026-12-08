import { ChaosRun } from "../models/ChaosRun.js";
import { Project } from "../models/Project.js";
import { computeProjectHealth } from "../utils/healthScore.js";

/**
 * Shared probe job executor invoked by both BullMQ workers (Redis mode)
 * and the local worker pool (standalone mode).
 */
export async function executeProbeJob({
  runMongoId,
  projectId,
  workerUrl,
  probePayload,
  io,
}) {
  const run = await ChaosRun.findById(runMongoId);
  const project = await Project.findById(projectId);
  if (!run || !project) {
    throw new Error(`Run ${runMongoId} or Project ${projectId} not found`);
  }

  const engineResp = await fetch(`${workerUrl}/run-probe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(probePayload),
    signal: AbortSignal.timeout(30000),
  });

  if (!engineResp.ok) {
    const text = await engineResp.text();
    run.status = "WARN";
    run.diagnosis = `Python Chaos Worker (${workerUrl}) returned HTTP ${engineResp.status}: ${text}`;
    await run.save();
    return { run, projectHealth: null, engineError: run.diagnosis };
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
  const projectHealth = computeProjectHealth(recentRuns);
  project.healthScore = projectHealth.healthScore;
  await project.save();

  if (io) {
    io.emit("probe:complete", {
      runId: run._id.toString(),
      runCode: run.runCode,
      status: run.status,
      healthScore: project.healthScore,
    });
  }

  return { run, projectHealth };
}
