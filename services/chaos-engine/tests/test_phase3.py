from fastapi.testclient import TestClient
from app.anomaly import AnomalyAnalyzeRequest, RunPoint, analyze_anomalies
from app.main import app
from app.workflow import _resolve_placeholders


def test_analyze_anomalies_detects_latency_spike_and_regression():
    req = AnomalyAnalyzeRequest(
        projectName="MiniWallet",
        points=[
            RunPoint(runCode="#RUN-001", endpoint="POST /wallet/transfer", status="PASS", p95LatencyMs=22.0, totalRequests=10, failedRequests=0),
            RunPoint(runCode="#RUN-002", endpoint="POST /wallet/transfer", status="PASS", p95LatencyMs=25.0, totalRequests=10, failedRequests=0),
            RunPoint(runCode="#RUN-003", endpoint="POST /wallet/transfer", status="PASS", p95LatencyMs=24.0, totalRequests=10, failedRequests=0),
            RunPoint(runCode="#RUN-004", endpoint="POST /wallet/transfer", status="FAIL", p95LatencyMs=240.0, totalRequests=10, failedRequests=7),
        ],
    )
    res = analyze_anomalies(req)
    assert res["totalRunsAnalyzed"] == 4
    assert res["overallP95Ms"] >= 24.0
    assert res["anomalyCount"] >= 2
    alert_types = {a["type"] for a in res["alerts"]}
    assert "LATENCY_SPIKE" in alert_types
    assert "RELIABILITY_REGRESSION" in alert_types
    assert res["endpointStats"][0]["status"] == "LATENCY_SPIKE"


def test_analyze_anomalies_api_endpoint():
    client = TestClient(app)
    resp = client.post(
        "/analyze-anomalies",
        json={
            "projectName": "Demo",
            "points": [
                {"runCode": "#R1", "endpoint": "GET /health", "status": "PASS", "p95LatencyMs": 12.0, "totalRequests": 5, "failedRequests": 0},
                {"runCode": "#R2", "endpoint": "GET /health", "status": "PASS", "p95LatencyMs": 14.0, "totalRequests": 5, "failedRequests": 0},
            ],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["anomalyCount"] == 0
    assert body["endpointStats"][0]["status"] == "STABLE"


def test_resolve_workflow_placeholders():
    outputs = {1: {"txId": "tx_999", "meta": {"user": "nanda_01"}}}
    resolved = _resolve_placeholders(
        {"ref": "{{step1.txId}}", "owner": "{{step1.meta.user}}", "unchanged": 42},
        outputs,
    )
    assert resolved == {"ref": "tx_999", "owner": "nanda_01", "unchanged": 42}


def test_health_reports_v3_and_worker_id():
    client = TestClient(app)
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["version"] == "3.0.0"
    assert "workerId" in data
