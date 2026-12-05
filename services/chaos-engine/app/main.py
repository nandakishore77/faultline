from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .models import ProbeRequest, ProbeResponse
from .probes import execute_chaos_probe

app = FastAPI(
    title="FaultLine Python Chaos Engine",
    version="1.0.0",
    description="High-concurrency asyncio + httpx chaos probe runner and root-cause analyzer",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"status": "ok", "service": "faultline-chaos-engine"}


@app.post("/run-probe", response_model=ProbeResponse)
async def run_probe(req: ProbeRequest):
    return await execute_chaos_probe(req)
