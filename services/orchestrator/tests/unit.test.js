import test from "node:test";
import assert from "node:assert/strict";
import { extractSchemaFromValue, diffSchemas } from "../src/utils/schemaDiff.js";
import { validateChaosTarget, isLocalhostUrl } from "../src/utils/guardrails.js";
import { computeProjectHealth } from "../src/utils/healthScore.js";
import { launchRunSchema, launchWorkflowSchema } from "../src/utils/validation.js";
import { getChaosWorkerUrls, pickNextChaosWorker } from "../src/queue/chaosQueue.js";

test("extractSchemaFromValue handles nested objects and arrays", () => {
  const schema = extractSchemaFromValue({
    user_name: "Nanda",
    totalAmount: 500,
    items: [{ sku: "KB1", qty: 1 }],
  });
  assert.deepEqual(schema, {
    user_name: "string",
    totalAmount: "number",
    items: [{ sku: "string", qty: "number" }],
  });
});

test("diffSchemas catches renamed fields, removed fields, and type changes", () => {
  const expected = {
    user_name: "string",
    totalAmount: "number",
    meta: { branch: "string" },
  };
  const actual = {
    username: "Nanda",
    totalAmount: "string",
    meta: {},
  };
  // Normalize actual via extractSchemaFromValue for realistic comparison
  const actualSchema = {
    username: "string",
    totalAmount: "string",
    meta: {},
  };
  const drifts = diffSchemas(expected, actualSchema);
  const types = drifts.map((d) => d.type);
  assert.ok(types.includes("FIELD_RENAMED"));
  assert.ok(types.includes("TYPE_CHANGED"));
  assert.ok(types.includes("FIELD_REMOVED"));
});

test("validateChaosTarget blocks cloud metadata and unverified external URLs", async () => {
  const project = { baseUrl: "http://localhost:5050/api", isVerified: true };

  const metaRes = await validateChaosTarget({
    targetUrl: "http://169.254.169.254/latest/meta-data",
    project,
    concurrency: 10,
  });
  assert.equal(metaRes.allowed, false);

  const privateIpRes = await validateChaosTarget({
    targetUrl: "http://10.0.0.5/internal",
    project,
    concurrency: 10,
  });
  assert.equal(privateIpRes.allowed, false);

  const localRes = await validateChaosTarget({
    targetUrl: "http://127.0.0.1:5050/api/wallet/transfer",
    project,
    concurrency: 99,
  });
  assert.equal(localRes.allowed, true);
  assert.equal(localRes.cappedConcurrency, 50);
  assert.equal(isLocalhostUrl("http://localhost:5050/api"), true);
});

test("computeProjectHealth computes weighted health score and bug counts", () => {
  const empty = computeProjectHealth([]);
  assert.equal(empty.healthScore, 100);

  const health = computeProjectHealth([
    {
      _id: "1",
      method: "POST",
      endpoint: "/wallet/transfer",
      probeType: "race_burst",
      status: "FAIL",
      severity: "CRITICAL",
      runCode: "#RUN-001",
      summaryMetrics: { totalRequests: 15, p95LatencyMs: 40 },
    },
    {
      _id: "2",
      method: "GET",
      endpoint: "/users/profile",
      probeType: "jwt_expiry",
      status: "PASS",
      severity: "OK",
      runCode: "#RUN-002",
      summaryMetrics: { totalRequests: 6, p95LatencyMs: 12 },
    },
  ]);

  assert.equal(health.healthScore, 76);
  assert.equal(health.bugsUncovered.total, 1);
  assert.equal(health.bugsUncovered.race, 1);
  assert.equal(health.totalRequestsSimulated, 21);
});

test("launchRunSchema rejects invalid URLs and out-of-range concurrency", () => {
  const bad = launchRunSchema.safeParse({
    projectId: "abc",
    targetUrl: "not-a-url",
    concurrency: 100,
  });
  assert.equal(bad.success, false);
});

test("launchWorkflowSchema enforces minimum 2 chained steps", () => {
  const tooShort = launchWorkflowSchema.safeParse({
    projectId: "abc",
    name: "Single",
    steps: [{ name: "One", method: "GET", url: "http://localhost:5050/api/health" }],
  });
  assert.equal(tooShort.success, false);

  const valid = launchWorkflowSchema.safeParse({
    projectId: "abc",
    name: "Checkout Saga",
    steps: [
      { name: "Profile", method: "GET", url: "http://localhost:5050/api/users/profile" },
      { name: "Transfer", method: "POST", url: "http://localhost:5050/api/wallet/transfer", faultInjection: "duplicate_burst", faultValue: 5 },
    ],
  });
  assert.equal(valid.success, true);
});

test("pickNextChaosWorker round-robins across CHAOS_ENGINE_URLS", () => {
  const prev = process.env.CHAOS_ENGINE_URLS;
  process.env.CHAOS_ENGINE_URLS = "http://worker1:8000,http://worker2:8000";
  const urls = getChaosWorkerUrls();
  assert.deepEqual(urls, ["http://worker1:8000", "http://worker2:8000"]);
  const first = pickNextChaosWorker();
  const second = pickNextChaosWorker();
  assert.notEqual(first, second);
  if (prev === undefined) delete process.env.CHAOS_ENGINE_URLS;
  else process.env.CHAOS_ENGINE_URLS = prev;
});
