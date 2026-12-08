from app.analyzer import analyze_probe_results
from app.models import ProbeRequest, TraceItem


def _make_req(probe_type: str, rule: str) -> ProbeRequest:
    return ProbeRequest(
        runId="run_1",
        runCode="#RUN-001",
        method="POST",
        url="http://127.0.0.1:5050/api/wallet/transfer",
        probeType=probe_type,
        concurrency=4,
        expectedRule=rule,
    )


def test_race_burst_detects_toctou_overlap():
    req = _make_req("race_burst", "max_one_success")
    traces = [
        TraceItem(requestIndex=1, label="Req #01", startMs=0.2, endMs=20.0, durationMs=19.8, statusCode=200, responseBody={"balAfter": 0}),
        TraceItem(requestIndex=2, label="Req #02", startMs=0.5, endMs=21.0, durationMs=20.5, statusCode=200, responseBody={"balAfter": -500}),
        TraceItem(requestIndex=3, label="Req #03", startMs=22.0, endMs=30.0, durationMs=8.0, statusCode=400, responseBody={"error": "Insufficient"}),
    ]
    status, severity, metrics, diff, diagnosis, fixes = analyze_probe_results(req, traces)
    assert status == "FAIL"
    assert severity == "CRITICAL"
    assert metrics["successCount"] == 2
    assert metrics["dangerOverlapCount"] == 2
    assert traces[0].slippedOverlap is True
    assert traces[1].slippedOverlap is True
    assert traces[2].slippedOverlap is False
    assert "TOCTOU" in diagnosis
    assert len(fixes) >= 1
    assert diff["actual"]["status"] == "200"


def test_race_burst_passes_when_atomic():
    req = _make_req("race_burst", "max_one_success")
    traces = [
        TraceItem(requestIndex=1, label="Req #01", startMs=0.2, endMs=15.0, durationMs=14.8, statusCode=200),
        TraceItem(requestIndex=2, label="Req #02", startMs=0.4, endMs=20.0, durationMs=19.6, statusCode=400),
    ]
    status, severity, metrics, *_ = analyze_probe_results(req, traces)
    assert status == "PASS"
    assert severity == "OK"
    assert metrics["successCount"] == 1


def test_payload_fuzzer_flags_500_crashes():
    req = _make_req("payload_fuzzer", "no_500")
    traces = [
        TraceItem(requestIndex=1, label="null:item", startMs=0.0, endMs=3.0, durationMs=3.0, statusCode=500),
        TraceItem(requestIndex=2, label="empty_object:{}", startMs=3.1, endMs=5.0, durationMs=1.9, statusCode=400),
    ]
    status, severity, metrics, *_ = analyze_probe_results(req, traces)
    assert status == "WARN"
    assert severity == "HIGH"
    assert metrics["serverErrorCount"] == 1


def test_jwt_expiry_detects_auth_leak():
    req = _make_req("jwt_expiry", "strict_401")
    traces = [
        TraceItem(requestIndex=1, label="valid_baseline", startMs=0.0, endMs=2.0, durationMs=2.0, statusCode=200),
        TraceItem(requestIndex=2, label="expired_jwt", startMs=2.5, endMs=4.0, durationMs=1.5, statusCode=200),
    ]
    status, severity, *_ = analyze_probe_results(req, traces)
    assert status == "FAIL"
    assert severity == "CRITICAL"


def test_retry_storm_passes_with_idempotent_replay():
    req = _make_req("retry_storm", "idempotent_single")
    traces = [
        TraceItem(requestIndex=1, label="Retry #01", startMs=0.0, endMs=5.0, durationMs=5.0, statusCode=200, responseBody={"tx": "success"}),
        TraceItem(requestIndex=2, label="Retry #02", startMs=35.0, endMs=38.0, durationMs=3.0, statusCode=200, responseBody={"tx": "success", "idempotentReplay": True}),
    ]
    status, severity, *_ = analyze_probe_results(req, traces)
    assert status == "PASS"
    assert severity == "OK"
