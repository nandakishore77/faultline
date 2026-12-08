import math
import statistics
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class RunPoint(BaseModel):
    runCode: str
    endpoint: str
    probeType: str = "race_burst"
    status: str = "PASS"
    p95LatencyMs: float = 0.0
    avgLatencyMs: float = 0.0
    totalRequests: int = 1
    failedRequests: int = 0
    createdAt: Optional[str] = None


class AnomalyAnalyzeRequest(BaseModel):
    projectName: str = "Project"
    points: List[RunPoint] = Field(default_factory=list)


def _percentile(sorted_vals: List[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, math.ceil((pct / 100.0) * len(sorted_vals)) - 1))
    return round(sorted_vals[idx], 2)


def _linear_slope(values: List[float]) -> float:
    n = len(values)
    if n < 2:
        return 0.0
    mean_x = (n - 1) / 2.0
    mean_y = sum(values) / n
    num = sum((i - mean_x) * (v - mean_y) for i, v in enumerate(values))
    den = sum((i - mean_x) ** 2 for i in range(n))
    return round(num / den, 2) if den > 0 else 0.0


def analyze_anomalies(req: AnomalyAnalyzeRequest) -> Dict[str, Any]:
    """
    Computes p50/p95/p99 latency distributions, Modified Z-score spike detection (MAD),
    regression trend slopes, and error-rate jump alerts per endpoint.
    """
    if not req.points:
        return {
            "projectName": req.projectName,
            "totalRunsAnalyzed": 0,
            "overallP50Ms": 0.0,
            "overallP95Ms": 0.0,
            "overallP99Ms": 0.0,
            "anomalyCount": 0,
            "alerts": [],
            "endpointStats": [],
        }

    all_latencies = sorted(p.p95LatencyMs for p in req.points if p.p95LatencyMs >= 0)
    by_ep: Dict[str, List[RunPoint]] = {}
    for pt in req.points:
        by_ep.setdefault(pt.endpoint, []).append(pt)

    alerts: List[Dict[str, Any]] = []
    endpoint_stats: List[Dict[str, Any]] = []

    for endpoint, ep_points in by_ep.items():
        # Expect chronological order for trend analysis (reverse if needed? Keep provided order, caller sorts ascending)
        lats = [p.p95LatencyMs for p in ep_points]
        sorted_lats = sorted(lats)
        p50 = _percentile(sorted_lats, 50)
        p95 = _percentile(sorted_lats, 95)
        p99 = _percentile(sorted_lats, 99)
        mean_ms = round(statistics.mean(lats), 2)
        std_ms = round(statistics.pstdev(lats), 2) if len(lats) > 1 else 0.0
        slope = _linear_slope(lats)

        latest = ep_points[-1]
        baseline = lats[:-1] if len(lats) > 1 else lats
        med_base = statistics.median(baseline)
        deviations = [abs(x - med_base) for x in baseline]
        mad = statistics.median(deviations) if deviations else 0.0

        z_score = 0.0
        if len(lats) >= 3:
            if mad > 0:
                z_score = round(0.6745 * (latest.p95LatencyMs - med_base) / mad, 2)
            elif std_ms > 0:
                z_score = round((latest.p95LatencyMs - mean_ms) / std_ms, 2)

        spike_detected = (
            len(lats) >= 3
            and (z_score >= 2.5 or (med_base > 0 and latest.p95LatencyMs > med_base * 1.8))
            and (latest.p95LatencyMs - med_base >= 15.0)
        )

        error_rates = [
            round((p.failedRequests / max(1, p.totalRequests)) * 100.0, 1) for p in ep_points
        ]
        avg_err = round(statistics.mean(error_rates), 1)
        latest_err = error_rates[-1]

        ep_status = "STABLE"
        if spike_detected:
            ep_status = "LATENCY_SPIKE"
            alerts.append(
                {
                    "endpoint": endpoint,
                    "type": "LATENCY_SPIKE",
                    "severity": "HIGH",
                    "runCode": latest.runCode,
                    "message": (
                        f"{endpoint}: Latest P95 ({latest.p95LatencyMs}ms) spiked vs baseline median "
                        f"({round(med_base, 1)}ms, Z-score {z_score})."
                    ),
                }
            )
        elif slope > 8.0 and len(lats) >= 4:
            ep_status = "DEGRADING"
            alerts.append(
                {
                    "endpoint": endpoint,
                    "type": "LATENCY_DRIFT",
                    "severity": "MEDIUM",
                    "runCode": latest.runCode,
                    "message": f"{endpoint}: Latency trending upward (+{slope}ms/run across {len(lats)} runs).",
                }
            )

        if latest.status in ("FAIL", "WARN") or (len(error_rates) >= 2 and latest_err - avg_err >= 25.0):
            if ep_status == "STABLE":
                ep_status = "RELIABILITY_RISK"
            alerts.append(
                {
                    "endpoint": endpoint,
                    "type": "RELIABILITY_REGRESSION",
                    "severity": "CRITICAL" if latest.status == "FAIL" else "HIGH",
                    "runCode": latest.runCode,
                    "message": (
                        f"{endpoint}: Latest run {latest.runCode} ended with {latest.status} "
                        f"({latest_err}% non-2xx/failure rate vs {avg_err}% historical avg)."
                    ),
                }
            )

        endpoint_stats.append(
            {
                "endpoint": endpoint,
                "runsCount": len(ep_points),
                "p50Ms": p50,
                "p95Ms": p95,
                "p99Ms": p99,
                "meanMs": mean_ms,
                "stdDevMs": std_ms,
                "latestP95Ms": latest.p95LatencyMs,
                "zScore": z_score,
                "trendSlope": slope,
                "avgErrorRatePct": avg_err,
                "status": ep_status,
                "series": [
                    {
                        "runCode": p.runCode,
                        "p95LatencyMs": p.p95LatencyMs,
                        "status": p.status,
                    }
                    for p in ep_points[-12:]
                ],
            }
        )

    return {
        "projectName": req.projectName,
        "totalRunsAnalyzed": len(req.points),
        "overallP50Ms": _percentile(all_latencies, 50),
        "overallP95Ms": _percentile(all_latencies, 95),
        "overallP99Ms": _percentile(all_latencies, 99),
        "anomalyCount": len(alerts),
        "alerts": alerts,
        "endpointStats": endpoint_stats,
    }
