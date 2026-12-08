import express from "express";
import PDFDocument from "pdfkit";
import { Project } from "../models/Project.js";
import { ChaosRun } from "../models/ChaosRun.js";
import { GoldenTrace } from "../models/GoldenTrace.js";
import { WorkflowRun } from "../models/WorkflowRun.js";
import { requireAuth } from "../middleware/auth.js";
import { computeProjectHealth } from "../utils/healthScore.js";

const router = express.Router();

/**
 * Generates a downloadable binary PDF Reliability & Compliance Audit report
 * for a project using pdfkit (no headless browser required).
 */
router.get("/:projectId/audit.pdf", requireAuth, async (req, res, next) => {
  try {
    const project = await Project.findOne({
      _id: req.params.projectId,
      ownerId: req.user.sub,
    }).lean();
    if (!project) return res.status(404).json({ error: "Project not found" });

    const [runs, goldenTraces, workflows] = await Promise.all([
      ChaosRun.find({ projectId: project._id }).sort({ createdAt: -1 }).limit(30).lean(),
      GoldenTrace.find({ projectId: project._id }).sort({ updatedAt: -1 }).lean(),
      WorkflowRun.find({ projectId: project._id }).sort({ createdAt: -1 }).limit(15).lean(),
    ]);

    const health = computeProjectHealth(runs);
    const safeName = project.name.replace(/[^a-zA-Z0-9_-]/g, "_");

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="FaultLine-Audit-${safeName}.pdf"`
    );

    const doc = new PDFDocument({ margin: 48, size: "A4" });
    doc.pipe(res);

    // Header
    doc.fontSize(20).fillColor("#1e293b").text("FAULTLINE — API Reliability & Chaos Audit Report");
    doc.moveDown(0.3);
    doc
      .fontSize(10)
      .fillColor("#475569")
      .text(`Project: ${project.name}   |   Target: ${project.baseUrl}`)
      .text(
        `Generated: ${new Date().toISOString()}   |   Domain Verified: ${project.isVerified ? "YES" : "NO"}`
      );
    doc.moveDown(0.8);

    // Executive Summary
    doc.fontSize(13).fillColor("#0f172a").text("1. Executive Reliability Summary");
    doc.moveDown(0.3);
    doc
      .fontSize(10)
      .fillColor("#334155")
      .text(`• API Health Score: ${health.healthScore} / 100`)
      .text(`• Total Chaos Probes Analyzed: ${runs.length} (${health.totalRequestsSimulated} simulated requests)`)
      .text(
        `• Unresolved Endpoint Issues: ${health.bugsUncovered.total} (Race: ${health.bugsUncovered.race}, Fuzz: ${health.bugsUncovered.fuzz}, Auth: ${health.bugsUncovered.auth}, Retry: ${health.bugsUncovered.retry})`
      )
      .text(`• Latest P95 Latency: ${health.p95LatencyMs} ms`)
      .text(`• Golden Trace Contracts Tracked: ${goldenTraces.length}`)
      .text(`• Multi-Step Workflow Audits: ${workflows.length}`);
    doc.moveDown(0.8);

    // Security & Compliance Controls
    doc.fontSize(13).fillColor("#0f172a").text("2. Security & SSRF Compliance Posture");
    doc.moveDown(0.3);
    doc
      .fontSize(10)
      .fillColor("#334155")
      .text("• Cloud Metadata & RFC1918 Private IP SSRF Guardrails: ENFORCED")
      .text("• Concurrency Burst Cap: ENFORCED (max 50 threads/run)")
      .text("• API Key Storage: SHA-256 One-Way Hash")
      .text("• Trace Data Retention: MongoDB 30-Day Automatic TTL Index");
    doc.moveDown(0.8);

    // Endpoint Vulnerability Breakdown
    doc.fontSize(13).fillColor("#0f172a").text("3. Endpoint Vulnerability Breakdown");
    doc.moveDown(0.3);
    if (health.endpointBreakdown.length === 0) {
      doc.fontSize(10).fillColor("#64748b").text("No endpoint chaos probes recorded yet.");
    } else {
      for (const ep of health.endpointBreakdown) {
        doc
          .fontSize(10)
          .fillColor(ep.status === "PASS" ? "#047857" : ep.status === "WARN" ? "#b45309" : "#be123c")
          .text(`• ${ep.key}  —  ${ep.summary} (${ep.runCode}, P95: ${ep.p95LatencyMs}ms)`);
      }
    }
    doc.moveDown(0.8);

    // Recent Findings & Fix Patterns
    doc.fontSize(13).fillColor("#0f172a").text("4. Recent Chaos Findings & Fix Patterns");
    doc.moveDown(0.3);
    if (runs.length === 0) {
      doc.fontSize(10).fillColor("#64748b").text("No chaos runs available.");
    } else {
      for (const r of runs.slice(0, 8)) {
        doc
          .fontSize(10)
          .fillColor("#0f172a")
          .text(`${r.runCode}  |  ${r.method} ${r.endpoint}  |  ${r.probeType}  ->  ${r.status}`);
        if (r.diagnosis) {
          doc.fontSize(9).fillColor("#475569").text(`   Diagnosis: ${r.diagnosis}`);
        }
        if (r.status !== "PASS" && r.fixPatterns?.[0]) {
          doc
            .fontSize(9)
            .fillColor("#1d4ed8")
            .text(`   Recommended Fix: ${r.fixPatterns[0].title} — ${r.fixPatterns[0].summary}`);
        }
        doc.moveDown(0.3);
      }
    }

    // Schema Drift & Workflow Section
    if (goldenTraces.length > 0 || workflows.length > 0) {
      doc.moveDown(0.4);
      doc.fontSize(13).fillColor("#0f172a").text("5. Golden Trace & Multi-Step Workflow Audits");
      doc.moveDown(0.3);
      for (const gt of goldenTraces) {
        doc
          .fontSize(10)
          .fillColor("#334155")
          .text(
            `• Contract ${gt.method || "GET"} ${gt.endpoint}: ${gt.lastReplayStatus} (${gt.driftReport?.drifts?.length || 0} drift(s))`
          );
      }
      for (const wf of workflows.slice(0, 5)) {
        doc
          .fontSize(10)
          .fillColor("#334155")
          .text(`• Workflow ${wf.runCode} (${wf.name}): ${wf.status} — ${wf.diagnosis}`);
      }
    }

    doc.end();
  } catch (err) {
    next(err);
  }
});

export default router;
