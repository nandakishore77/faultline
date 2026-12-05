/**
 * Computes weighted API Health Score (0-100) and endpoint vulnerability breakdown
 * from the latest ChaosRun records for each endpoint.
 */
export function computeProjectHealth(runs) {
  if (!runs || runs.length === 0) {
    return {
      healthScore: 100,
      bugsUncovered: { total: 0, race: 0, fuzz: 0, auth: 0, retry: 0 },
      p95LatencyMs: 0,
      totalRequestsSimulated: 0,
      endpointBreakdown: [],
    };
  }

  const latestByEndpoint = new Map();
  for (const run of runs) {
    const key = `${run.method} ${run.endpoint}`;
    if (!latestByEndpoint.has(key)) {
      latestByEndpoint.set(key, run);
    }
  }

  let penalty = 0;
  let race = 0;
  let fuzz = 0;
  let auth = 0;
  let retry = 0;

  const endpointBreakdown = [];
  for (const [key, run] of latestByEndpoint.entries()) {
    if (run.status === "FAIL") {
      penalty += run.severity === "CRITICAL" ? 24 : 15;
    } else if (run.status === "WARN") {
      penalty += 12;
    }

    if (run.status !== "PASS") {
      if (run.probeType === "race_burst") race += 1;
      else if (run.probeType === "payload_fuzzer") fuzz += 1;
      else if (run.probeType === "jwt_expiry") auth += 1;
      else if (run.probeType === "retry_storm") retry += 1;
    }

    endpointBreakdown.push({
      key,
      method: run.method,
      endpoint: run.endpoint,
      probeType: run.probeType,
      status: run.status,
      severity: run.severity,
      lastRunId: run._id,
      runCode: run.runCode,
      p95LatencyMs: run.summaryMetrics?.p95LatencyMs || 0,
      summary:
        run.status === "FAIL"
          ? run.probeType === "race_burst"
            ? "FAILED (Race Bug)"
            : run.probeType === "retry_storm"
            ? "FAILED (No Idempotency)"
            : "FAILED (Auth Leak)"
          : run.status === "WARN"
          ? "WARN (500 on null)"
          : "PASSED (Resilient)",
    });
  }

  const totalRequestsSimulated = runs.reduce(
    (acc, r) => acc + (r.summaryMetrics?.totalRequests || 0),
    0
  );
  const p95Values = runs
    .map((r) => r.summaryMetrics?.p95LatencyMs)
    .filter((v) => typeof v === "number" && v > 0);
  const latestP95 = p95Values.length > 0 ? p95Values[0] : 0;

  return {
    healthScore: Math.max(10, Math.min(100, 100 - penalty)),
    bugsUncovered: {
      total: race + fuzz + auth + retry,
      race,
      fuzz,
      auth,
      retry,
    },
    p95LatencyMs: Math.round(latestP95),
    totalRequestsSimulated,
    endpointBreakdown,
  };
}
