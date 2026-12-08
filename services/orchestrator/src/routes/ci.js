import express from "express";
import { Project } from "../models/Project.js";
import { GoldenTrace } from "../models/GoldenTrace.js";
import { ChaosRun } from "../models/ChaosRun.js";
import { requireAuth } from "../middleware/auth.js";
import { validateChaosTarget } from "../utils/guardrails.js";
import { replaySingleGoldenTrace } from "./goldenTraces.js";
import { computeProjectHealth } from "../utils/healthScore.js";
import { normalizeServiceUrl } from "../utils/urls.js";

const router = express.Router();
const CHAOS_ENGINE_URL = normalizeServiceUrl(
  process.env.CHAOS_ENGINE_URL,
  "http://127.0.0.1:8000"
);

function buildPrCommentMarkdown({ projectName, probeResults, replayResults, passed }) {
  const lines = [
    `<!-- faultline-pr-gate -->`,
    `### ${passed ? "✅" : "🚨"} FaultLine CI Reliability Gate — \`${projectName}\``,
    "",
  ];

  if (probeResults.length > 0) {
    const passedProbes = probeResults.filter((p) => p.status === "PASS").length;
    lines.push(`- **Chaos Probes:** ${passedProbes}/${probeResults.length} Passed`);
    for (const p of probeResults) {
      const icon = p.status === "PASS" ? "✓" : p.status === "WARN" ? "⚠" : "✕";
      lines.push(`  - ${icon} \`${p.method} ${p.endpoint}\` (${p.probeType}) → **${p.status}**`);
    }
  }

  if (replayResults.length > 0) {
    const allDrifts = replayResults.flatMap((r) =>
      (r.drifts || []).map((d) => ({ endpoint: r.endpoint, ...d }))
    );
    const replayErrors = replayResults.filter((r) => r.status === "ERROR");
    if (allDrifts.length === 0 && replayErrors.length === 0) {
      lines.push(`- **Golden Trace Replay:** ✓ 0 Breaking Schema Drifts (${replayResults.length} flow(s) checked)`);
    } else {
      lines.push(
        `- **Golden Trace Replay:** ✕ ${allDrifts.length} Breaking Drift(s), ${replayErrors.length} Replay Error(s)`
      );
      for (const d of allDrifts) {
        lines.push(`  - \`${d.endpoint}\`: ${d.detail}`);
      }
      for (const e of replayErrors) {
        lines.push(`  - \`${e.endpoint}\`: ERROR — ${e.error || "Replay failed"}`);
      }
    }
  }

  lines.push("");
  lines.push(
    passed
      ? "**Verdict:** Safe to merge — no race conditions, 500 crashes, or schema drifts detected."
      : "**Verdict:** ❌ **Merge Blocked** until race bugs / schema contract drifts are resolved."
  );

  return lines.join("\n");
}

/**
 * CI/CD Gate Endpoint for GitHub Actions (`faultline-gate`)
 * Executes Golden Trace Replay + optional endpoint Chaos Probes and returns
 * a formatted PR comment + merge verdict.
 */
router.post("/gate", requireAuth, async (req, res, next) => {
  try {
    const {
      projectId,
      targetBaseUrl,
      runProbes = true,
      runGoldenReplay = true,
      concurrency = 10,
      probes = [],
    } = req.body || {};

    let project = null;
    if (projectId) {
      project = await Project.findOne({ _id: projectId, ownerId: req.user.sub });
    } else {
      project = await Project.findOne({ ownerId: req.user.sub }).sort({ createdAt: 1 });
    }
    if (!project) return res.status(404).json({ error: "Project not found" });

    const effectiveBase = (targetBaseUrl || project.baseUrl).replace(/\/+$/, "");
    const probeResults = [];
    const replayResults = [];

    if (runProbes) {
      const probeSpecs =
        probes.length > 0
          ? probes
          : project.endpoints.slice(0, 3).map((ep) => ({
              method: ep.method,
              path: ep.path,
              body: ep.sampleBody,
              probeType: ep.defaultProbeType || "race_burst",
            }));

      for (const spec of probeSpecs) {
        const epPath = spec.path.startsWith("/") ? spec.path : `/${spec.path}`;
        const targetUrl = `${effectiveBase}${epPath}`;
        const guardrail = await validateChaosTarget({ targetUrl, project, concurrency });
        if (!guardrail.allowed) {
          probeResults.push({
            method: spec.method || "POST",
            endpoint: epPath,
            probeType: spec.probeType || "race_burst",
            status: "FAIL",
            diagnosis: guardrail.reason,
          });
          continue;
        }

        const totalRuns = await ChaosRun.countDocuments({ projectId: project._id });
        const runCode = `#CI-${String(totalRuns + 1).padStart(3, "0")}`;
        const expectedRule =
          spec.probeType === "payload_fuzzer"
            ? "no_500"
            : spec.probeType === "jwt_expiry"
            ? "strict_401"
            : "max_one_success";

        const engineResp = await fetch(`${CHAOS_ENGINE_URL}/run-probe`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            runId: runCode,
            runCode,
            method: (spec.method || "POST").toUpperCase(),
            url: targetUrl,
            headers: spec.headers || { Authorization: "Bearer demo-valid-token" },
            body: spec.body || {},
            probeType: spec.probeType || "race_burst",
            concurrency: guardrail.cappedConcurrency,
            windowMs: 0,
            expectedRule,
          }),
          signal: AbortSignal.timeout(25000),
        });

        if (!engineResp.ok) {
          probeResults.push({
            method: spec.method || "POST",
            endpoint: epPath,
            probeType: spec.probeType || "race_burst",
            status: "WARN",
            diagnosis: `Chaos Engine HTTP ${engineResp.status}`,
          });
          continue;
        }

        const result = await engineResp.json();
        await ChaosRun.create({
          runCode,
          projectId: project._id,
          method: (spec.method || "POST").toUpperCase(),
          endpoint: epPath,
          targetUrl,
          probeType: spec.probeType || "race_burst",
          concurrency: guardrail.cappedConcurrency,
          expectedRule,
          status: result.status,
          severity: result.severity,
          summaryMetrics: result.summaryMetrics,
          requestTraces: result.requestTraces,
          expectedVsActual: result.expectedVsActual,
          diagnosis: result.diagnosis,
          fixPatterns: result.fixPatterns,
        });

        probeResults.push({
          runCode,
          method: (spec.method || "POST").toUpperCase(),
          endpoint: epPath,
          probeType: spec.probeType || "race_burst",
          status: result.status,
          diagnosis: result.diagnosis,
        });
      }

      const recentRuns = await ChaosRun.find({ projectId: project._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      project.healthScore = computeProjectHealth(recentRuns).healthScore;
      await project.save();
    }

    if (runGoldenReplay) {
      const traces = await GoldenTrace.find({ projectId: project._id });
      for (const trace of traces) {
        const resReplay = await replaySingleGoldenTrace(project, trace, targetBaseUrl || null);
        replayResults.push({
          traceId: trace._id,
          endpoint: `${trace.method} ${trace.endpoint}`,
          status: resReplay.status,
          drifts: resReplay.drifts || [],
          error: resReplay.error,
        });
      }
    }

    const probeFailed = probeResults.some((p) => p.status === "FAIL" || p.status === "WARN");
    const driftFailed = replayResults.some((r) => r.status === "DRIFT" || r.status === "ERROR");
    const passed = !probeFailed && !driftFailed;

    const prComment = buildPrCommentMarkdown({
      projectName: project.name,
      probeResults,
      replayResults,
      passed,
    });

    return res.status(passed ? 200 : 422).json({
      passed,
      projectId: project._id,
      projectName: project.name,
      probeResults,
      replayResults,
      prComment,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
