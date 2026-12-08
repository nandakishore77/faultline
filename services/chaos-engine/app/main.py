import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .anomaly import AnomalyAnalyzeRequest, analyze_anomalies
from .models import ProbeRequest, ProbeResponse
from .probes import execute_chaos_probe
from .workflow import WorkflowProbeRequest, execute_workflow_chaos

app = FastAPI(
    title="FaultLine Python Chaos Engine",
    version="3.0.0",
    description="High-concurrency asyncio + httpx chaos probe runner, workflow chaos engine, and p95/p99 anomaly analyzer",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "faultline-chaos-engine",
        "version": "3.0.0",
        "workerId": os.getenv("HOSTNAME", f"pid-{os.getpid()}"),
    }


@app.post("/run-probe", response_model=ProbeResponse)
async def run_probe(req: ProbeRequest):
    return await execute_chaos_probe(req)


@app.post("/analyze-anomalies")
def analyze_run_anomalies(req: AnomalyAnalyzeRequest):
    return analyze_anomalies(req)


@app.post("/run-workflow-chaos")
async def run_workflow_chaos(req: WorkflowProbeRequest):
    return await execute_workflow_chaos(req)
