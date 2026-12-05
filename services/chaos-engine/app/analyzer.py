import math
from typing import Any, Dict, List, Tuple
from .models import FixPattern, ProbeRequest, TraceItem


def percentile(values: List[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, math.ceil((pct / 100.0) * len(ordered)) - 1))
    return round(ordered[idx], 2)


def analyze_probe_results(
    req: ProbeRequest, traces: List[TraceItem]
) -> Tuple[str, str, Dict[str, Any], Dict[str, Any], str, List[FixPattern]]:
    """
    Evaluate behavioral correctness invariants over the collected request traces,
    mark TOCTOU danger-window overlaps, compute summary metrics, and attach fix patterns.
    """
    durations = [t.durationMs for t in traces if t.durationMs >= 0]
    p95 = percentile(durations, 95)
    avg_ms = round(sum(durations) / len(durations), 2) if durations else 0.0

    success_traces = [t for t in traces if 200 <= t.statusCode < 300]
    server_errors = [t for t in traces if t.statusCode >= 500 or t.statusCode == 0]
    rejected_4xx = [t for t in traces if 400 <= t.statusCode < 500]

    # Mark Danger Overlap Window for concurrency/retry runs
    overlap_window_end = 0.0
    if success_traces:
        overlap_window_end = min(t.endMs for t in success_traces)
        for t in traces:
            if 200 <= t.statusCode < 300 and t.startMs < overlap_window_end:
                t.slippedOverlap = True

    overlap_ms = round(overlap_window_end, 2)
    danger_count = sum(1 for t in traces if t.slippedOverlap)

    if req.probeType == "race_burst":
        max_allowed = 1 if req.expectedRule == "max_one_success" else len(traces)
        violated = len(success_traces) > max_allowed or len(server_errors) > 0
        status = "FAIL" if violated else "PASS"
        severity = "CRITICAL" if len(success_traces) > max_allowed else ("HIGH" if server_errors else "OK")

        if len(success_traces) > 1:
            diagnosis = (
                f"TOCTOU Race Condition Detected in {req.runCode}: "
                f"{len(success_traces)} of {len(traces)} concurrent requests returned HTTP 2xx "
                f"(expected at most {max_allowed}). All {danger_count} overlapping requests read stale state "
                f"before the first DB write finished at {overlap_ms}ms."
            )
        elif server_errors:
            diagnosis = (
                f"Server Instability Under Concurrency: {len(server_errors)} requests failed with 5xx/connection error."
            )
        else:
            diagnosis = (
                f"Concurrency Invariant Held: {len(success_traces)}/{len(traces)} succeeded and "
                f"{len(rejected_4xx)} properly rejected (4xx). No double-spend overlap detected."
            )

        first_extra_success = success_traces[1] if len(success_traces) > 1 else (traces[0] if traces else None)
        expected_vs_actual = {
            "expected": {
                "label": "EXPECTED (Req #02+)",
                "status": "400 / 409",
                "body": {"error": "Insufficient Funds / Conflict"},
            },
            "actual": {
                "label": f"ACTUAL ({'Req #02–#' + str(len(success_traces)) if len(success_traces) > 1 else 'Observed'})",
                "status": f"{first_extra_success.statusCode if first_extra_success else 200}",
                "body": first_extra_success.responseBody if first_extra_success else {},
            },
        }

        fix_patterns = [
            FixPattern(
                title="Fix #1 (MongoDB Atomic Conditional Update)",
                summary="Replace read-then-check-then-write with a single atomic filter + $inc update.",
                snippet=(
                    "const updated = await Wallet.findOneAndUpdate(\n"
                    "  { userId: fromUser, balance: { $gte: amount } },\n"
                    "  { $inc: { balance: -amount } },\n"
                    "  { new: true }\n"
                    ");\n"
                    "if (!updated) return res.status(400).json({ error: 'Insufficient Funds' });"
                ),
            ),
            FixPattern(
                title="Fix #2 (Idempotency-Key Guard)",
                summary="Require a unique Idempotency-Key header backed by a unique MongoDB index so retries never double-execute.",
                snippet=(
                    "await IdempotencyLog.create({ key: req.header('Idempotency-Key'), route: req.path });"
                ),
            ),
        ]

    elif req.probeType == "payload_fuzzer":
        crashed = [t for t in traces if t.statusCode >= 500 or t.statusCode == 0]
        status = "WARN" if crashed else "PASS"
        severity = "HIGH" if crashed else "OK"

        if crashed:
            triggers = ", ".join(t.label for t in crashed[:4])
            diagnosis = (
                f"Unhandled 500 Crash Under Malformed Input: {len(crashed)}/{len(traces)} mutated payloads "
                f"crashed the endpoint ({triggers}). Add strict schema validation before accessing nested properties."
            )
        else:
            diagnosis = (
                f"Schema Resilience Verified: 0 of {len(traces)} edge/malformed payloads caused a 500 crash; "
                f"all invalid inputs returned clean 4xx validation errors."
            )

        sample_crash = crashed[0] if crashed else (traces[0] if traces else None)
        expected_vs_actual = {
            "expected": {
                "label": "EXPECTED (Malformed Input)",
                "status": "400 / 422",
                "body": {"error": "Validation failed", "reason": "Invalid field type or null"},
            },
            "actual": {
                "label": f"ACTUAL ({sample_crash.label if sample_crash else 'Fuzz Case'})",
                "status": f"{sample_crash.statusCode if sample_crash else 200}",
                "body": sample_crash.responseBody if sample_crash else {},
            },
        }

        fix_patterns = [
            FixPattern(
                title="Fix #1 (Strict Schema Validation with Zod / Joi)",
                summary="Validate and coerce request bodies at the Express route boundary before calling .trim() or math methods.",
                snippet=(
                    "const OrderSchema = z.object({\n"
                    "  item: z.string().trim().min(1).max(120),\n"
                    "  qty: z.number().int().min(1).max(1000),\n"
                    "  price: z.number().finite().positive(),\n"
                    "});"
                ),
            )
        ]

    elif req.probeType == "jwt_expiry":
        # Case 0 is baseline; cases 1..N are missing/expired/tampered/wrong-scheme probes
        invalid_auth_cases = [t for t in traces if t.label != "valid_baseline"]
        leaks = [t for t in invalid_auth_cases if 200 <= t.statusCode < 300 or t.statusCode >= 500]
        status = "FAIL" if leaks else "PASS"
        severity = "CRITICAL" if any(200 <= t.statusCode < 300 for t in leaks) else ("HIGH" if leaks else "OK")

        if leaks:
            diagnosis = (
                f"Auth / JWT Guardrail Bypass Detected: {len(leaks)}/{len(invalid_auth_cases)} invalid/expired "
                f"token probes were NOT blocked with 401/403 ({', '.join(t.label for t in leaks)})."
            )
        else:
            diagnosis = (
                f"Auth Guardrail Verified: All {len(invalid_auth_cases)} missing/expired/tampered JWT probes "
                f"returned strict 401/403 rejections without data leaks."
            )

        sample = leaks[0] if leaks else (invalid_auth_cases[0] if invalid_auth_cases else traces[0])
        expected_vs_actual = {
            "expected": {
                "label": "EXPECTED (Expired / Tampered JWT)",
                "status": "401 / 403",
                "body": {"error": "Invalid or expired JWT token"},
            },
            "actual": {
                "label": f"ACTUAL ({sample.label})",
                "status": f"{sample.statusCode}",
                "body": sample.responseBody,
            },
        }

        fix_patterns = [
            FixPattern(
                title="Fix #1 (Strict JWT Verification Middleware)",
                summary="Verify signature, algorithm whitelist, and exp claim before executing route handlers.",
                snippet=(
                    "const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });\n"
                    "if (!payload?.sub) return res.status(401).json({ error: 'Unauthorized' });"
                ),
            )
        ]

    else:  # retry_storm
        replayed = [
            t for t in success_traces
            if isinstance(t.responseBody, dict) and t.responseBody.get("idempotentReplay") is True
        ]
        fresh_executions = [t for t in success_traces if t not in replayed]
        violated = len(fresh_executions) > 1 or len(server_errors) > 0
        status = "FAIL" if violated else "PASS"
        severity = "CRITICAL" if len(fresh_executions) > 1 else ("HIGH" if server_errors else "OK")

        if len(fresh_executions) > 1:
            diagnosis = (
                f"Missing Idempotency Protection: {len(fresh_executions)} of {len(traces)} retried requests "
                f"with the exact same Idempotency-Key executed as fresh mutations instead of replaying or returning 409."
            )
        else:
            diagnosis = (
                f"Idempotency Storm Handled Safely: Only 1 fresh execution occurred across {len(traces)} retries "
                f"({len(replayed)} cached replays, {len(rejected_4xx)} conflict rejections)."
            )

        sample = fresh_executions[1] if len(fresh_executions) > 1 else (traces[-1] if traces else None)
        expected_vs_actual = {
            "expected": {
                "label": "EXPECTED (Retry #2+ with same Idempotency-Key)",
                "status": "200 (idempotentReplay: true) / 409",
                "body": {"tx": "success", "idempotentReplay": True},
            },
            "actual": {
                "label": f"ACTUAL ({sample.label if sample else 'Retry'})",
                "status": f"{sample.statusCode if sample else 200}",
                "body": sample.responseBody if sample else {},
            },
        }

        fix_patterns = [
            FixPattern(
                title="Fix #1 (Idempotency-Key Cache + Lock)",
                summary="Persist the response for each Idempotency-Key and return the cached payload on network retries.",
                snippet=(
                    "const cached = await IdempotencyStore.findOne({ key });\n"
                    "if (cached) return res.status(cached.status).json({ ...cached.body, idempotentReplay: true });"
                ),
            )
        ]

    summary_metrics = {
        "totalRequests": len(traces),
        "successCount": len(success_traces),
        "rejected4xxCount": len(rejected_4xx),
        "serverErrorCount": len(server_errors),
        "dangerOverlapCount": danger_count,
        "overlapMs": overlap_ms,
        "avgLatencyMs": avg_ms,
        "p95LatencyMs": p95,
    }

    return status, severity, summary_metrics, expected_vs_actual, diagnosis, fix_patterns
