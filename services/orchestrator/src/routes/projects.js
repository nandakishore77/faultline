import express from "express";
import crypto from "node:crypto";
import { Project } from "../models/Project.js";
import { ChaosRun } from "../models/ChaosRun.js";
import { requireAuth } from "../middleware/auth.js";
import { isLocalhostUrl } from "../utils/guardrails.js";
import { computeProjectHealth } from "../utils/healthScore.js";
import { createProjectSchema, updateProjectSchema, validateBody } from "../utils/validation.js";

const router = express.Router();

function extractExampleBody(operation) {
  const appJson = operation?.requestBody?.content?.["application/json"];
  if (!appJson) return {};
  if (appJson.example) return appJson.example;
  if (appJson.examples) {
    const first = Object.values(appJson.examples)[0];
    if (first?.value) return first.value;
  }
  const props = appJson.schema?.properties;
  if (props && typeof props === "object") {
    const body = {};
    for (const [k, def] of Object.entries(props)) {
      if (def.example !== undefined) body[k] = def.example;
      else if (def.type === "number" || def.type === "integer") body[k] = 100;
      else if (def.type === "boolean") body[k] = true;
      else body[k] = `sample_${k}`;
    }
    return body;
  }
  return {};
}

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const projects = await Project.find({ ownerId: req.user.sub }).sort({ createdAt: 1 });
    const enriched = await Promise.all(
      projects.map(async (proj) => {
        const runs = await ChaosRun.find({ projectId: proj._id })
          .sort({ createdAt: -1 })
          .limit(50)
          .lean();
        const metrics = computeProjectHealth(runs);
        return {
          ...proj.toObject(),
          metrics,
        };
      })
    );
    return res.json({ projects: enriched });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAuth, validateBody(createProjectSchema), async (req, res, next) => {
  try {
    const { name, baseUrl } = req.body;
    const parsed = new URL(baseUrl);

    const isLocal = isLocalhostUrl(parsed.toString());
    const project = await Project.create({
      ownerId: req.user.sub,
      name: name.trim(),
      baseUrl: baseUrl.replace(/\/+$/, ""),
      isVerified: isLocal,
      verifyToken: `fl-verify-${crypto.randomBytes(6).toString("hex")}`,
      healthScore: 100,
    });
    return res.status(201).json({ project });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", requireAuth, validateBody(updateProjectSchema), async (req, res, next) => {
  try {
    const project = await Project.findOne({ _id: req.params.id, ownerId: req.user.sub });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const { name, baseUrl } = req.body;
    if (name) project.name = name.trim();
    if (baseUrl) {
      const normalized = baseUrl.replace(/\/+$/, "");
      if (normalized !== project.baseUrl) {
        project.baseUrl = normalized;
        project.isVerified = isLocalhostUrl(normalized);
      }
    }
    await project.save();
    return res.json({ project });
  } catch (err) {
    next(err);
  }
});

/**
 * Verifies domain ownership by fetching <origin>/.well-known/faultline-verify.txt
 * or auto-marking safe localhost targets.
 */
router.post("/:id/verify-domain", requireAuth, async (req, res, next) => {
  try {
    const project = await Project.findOne({ _id: req.params.id, ownerId: req.user.sub });
    if (!project) return res.status(404).json({ error: "Project not found" });

    if (isLocalhostUrl(project.baseUrl)) {
      project.isVerified = true;
      await project.save();
      return res.json({
        verified: true,
        reason: "Localhost / Built-in Sandbox target automatically verified",
        project,
      });
    }

    const origin = new URL(project.baseUrl).origin;
    const verifyUrl = `${origin}/.well-known/faultline-verify.txt`;
    try {
      const resp = await fetch(verifyUrl, { signal: AbortSignal.timeout(5000) });
      const text = (await resp.text()).trim();
      if (resp.ok && text.includes(project.verifyToken)) {
        project.isVerified = true;
        await project.save();
        return res.json({ verified: true, verifyUrl, project });
      }
      return res.status(400).json({
        verified: false,
        verifyUrl,
        error: `Token mismatch or missing at ${verifyUrl}. Expected to find ${project.verifyToken}`,
      });
    } catch (err) {
      return res.status(400).json({
        verified: false,
        verifyUrl,
        error: `Could not fetch ${verifyUrl}: ${err.message}`,
      });
    }
  } catch (err) {
    next(err);
  }
});

/**
 * One-Click OpenAPI 3.x / Swagger JSON importer
 */
router.post("/:id/import-openapi", requireAuth, async (req, res, next) => {
  try {
    const project = await Project.findOne({ _id: req.params.id, ownerId: req.user.sub });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const { spec } = req.body || {};
    if (!spec || typeof spec !== "object" || !spec.paths) {
      return res.status(400).json({ error: "Invalid OpenAPI JSON: missing 'paths' object" });
    }

    const extracted = [];
    for (const [routePath, methods] of Object.entries(spec.paths)) {
      if (!methods || typeof methods !== "object") continue;
      for (const [httpMethod, op] of Object.entries(methods)) {
        const upper = httpMethod.toUpperCase();
        if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(upper)) continue;
        const lowerPath = routePath.toLowerCase();
        const inferredProbe =
          op?.["x-faultline-probe"] ||
          (upper === "GET"
            ? "jwt_expiry"
            : lowerPath.includes("order") || (lowerPath.includes("create") && !lowerPath.includes("pay"))
            ? "payload_fuzzer"
            : "race_burst");
        extracted.push({
          method: upper,
          path: routePath,
          summary: op?.summary || op?.operationId || `${upper} ${routePath}`,
          sampleBody: extractExampleBody(op),
          defaultProbeType: inferredProbe,
        });
      }
    }

    if (extracted.length === 0) {
      return res.status(400).json({ error: "No supported HTTP endpoints found in OpenAPI spec" });
    }

    project.endpoints = extracted;
    if (Array.isArray(spec.servers) && spec.servers[0]?.url) {
      const serverUrl = spec.servers[0].url.replace(/\/+$/, "");
      if (serverUrl.startsWith("http://") || serverUrl.startsWith("https://")) {
        project.baseUrl = serverUrl;
        project.isVerified = isLocalhostUrl(serverUrl);
      }
    }
    await project.save();

    return res.json({ importedCount: extracted.length, project });
  } catch (err) {
    next(err);
  }
});

export default router;
