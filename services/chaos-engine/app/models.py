from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field

ProbeType = Literal["race_burst", "payload_fuzzer", "jwt_expiry", "retry_storm"]
ExpectedRule = Literal["max_one_success", "no_500", "strict_401", "idempotent_single"]


class ProbeRequest(BaseModel):
    runId: str
    runCode: str = "#RUN-001"
    method: str = "POST"
    url: str
    headers: Dict[str, str] = Field(default_factory=dict)
    body: Optional[Dict[str, Any]] = None
    probeType: ProbeType = "race_burst"
    concurrency: int = Field(default=15, ge=1, le=50)
    windowMs: int = Field(default=5, ge=0, le=500)
    expectedRule: ExpectedRule = "max_one_success"
    callbackUrl: Optional[str] = None
    internalSecret: Optional[str] = None


class TraceItem(BaseModel):
    requestIndex: int
    label: str
    startMs: float
    endMs: float
    durationMs: float
    statusCode: int
    slippedOverlap: bool = False
    headers: Dict[str, str] = Field(default_factory=dict)
    requestBody: Optional[Any] = None
    responseBody: Optional[Any] = None
    error: Optional[str] = None


class FixPattern(BaseModel):
    title: str
    summary: str
    snippet: str


class ProbeResponse(BaseModel):
    runId: str
    status: Literal["PASS", "FAIL", "WARN"]
    severity: Literal["CRITICAL", "HIGH", "MEDIUM", "OK"]
    summaryMetrics: Dict[str, Any]
    requestTraces: List[TraceItem]
    expectedVsActual: Dict[str, Any]
    diagnosis: str
    fixPatterns: List[FixPattern]
