import asyncio
import base64
import json
import time
from datetime import datetime
from typing import Any, Dict, List

import httpx

from .analyzer import analyze_probe_results
from .models import ProbeRequest, ProbeResponse, TraceItem
from .mutator import generate_fuzz_cases


def _now_tag() -> str:
    return datetime.now().strftime("%H:%M:%S.%f")[:-3]


async def emit_log(
    client: httpx.AsyncClient,
    req: ProbeRequest,
    message: str,
    level: str = "info",
) -> None:
    if not req.callbackUrl:
        return
    try:
        await client.post(
            req.callbackUrl,
            json={
                "runId": req.runId,
                "ts": _now_tag(),
                "level": level,
                "message": message,
            },
            headers={"x-internal-secret": req.internalSecret or ""},
            timeout=2.0,
        )
    except Exception:
        # Telemetry delivery must never abort the active chaos probe
        pass


def _parse_response(resp: httpx.Response) -> Any:
    try:
        return resp.json()
    except Exception:
        text = resp.text.strip()
        return text[:600] if text else None


def _make_expired_jwt() -> str:
    header = base64.urlsafe_b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode()).decode().rstrip("=")
    payload = base64.urlsafe_b64encode(
        json.dumps({"sub": "nanda_01", "exp": 1600000000}).encode()
    ).decode().rstrip("=")
    return f"{header}.{payload}.expired_sig"


def _make_tampered_jwt(original_auth: str | None) -> str:
    if original_auth and original_auth.startswith("Bearer ") and original_auth.count(".") == 2:
        parts = original_auth.split(" ")[1].split(".")
        return f"{parts[0]}.{parts[1]}.tampered"
    header = base64.urlsafe_b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode()).decode().rstrip("=")
    payload = base64.urlsafe_b64encode(
        json.dumps({"sub": "admin_override", "role": "superuser", "exp": 2500000000}).encode()
    ).decode().rstrip("=")
    return f"{header}.{payload}.bad_sig"


async def run_race_burst(client: httpx.AsyncClient, req: ProbeRequest) -> List[TraceItem]:
    n = req.concurrency
    await emit_log(
        client,
        req,
        f"Python asyncio barrier armed for {n} concurrent {req.method} {req.url} calls",
        "info",
    )

    barrier = asyncio.Barrier(n)
    t0 = time.perf_counter()

    async def worker(idx: int) -> TraceItem:
        await barrier.wait()
        if req.windowMs > 0 and idx > 0:
            # Tiny optional stagger inside configured window (microseconds -> milliseconds)
            await asyncio.sleep((idx % max(1, n)) * (req.windowMs / max(1, n)) / 1000.0)
        start_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        try:
            resp = await client.request(
                req.method,
                req.url,
                headers=req.headers,
                json=req.body if req.method.upper() != "GET" else None,
            )
            end_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            return TraceItem(
                requestIndex=idx + 1,
                label=f"Req #{idx + 1:02d}",
                startMs=start_ms,
                endMs=end_ms,
                durationMs=round(end_ms - start_ms, 2),
                statusCode=resp.status_code,
                headers=dict(list(resp.headers.items())[:10]),
                requestBody=req.body,
                responseBody=_parse_response(resp),
            )
        except Exception as exc:
            end_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            return TraceItem(
                requestIndex=idx + 1,
                label=f"Req #{idx + 1:02d}",
                startMs=start_ms,
                endMs=end_ms,
                durationMs=round(end_ms - start_ms, 2),
                statusCode=0,
                requestBody=req.body,
                error=str(exc),
            )

    traces = await asyncio.gather(*(worker(i) for i in range(n)))
    total_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    ok_count = sum(1 for t in traces if 200 <= t.statusCode < 300)
    err_count = len(traces) - ok_count
    await emit_log(
        client,
        req,
        f"Burst complete in {total_ms}ms -> {ok_count} returned 2xx | {err_count} rejected/failed",
        "warn" if ok_count > 1 else "success",
    )
    return list(traces)


async def run_payload_fuzzer(client: httpx.AsyncClient, req: ProbeRequest) -> List[TraceItem]:
    cases = generate_fuzz_cases(req.body)
    await emit_log(
        client,
        req,
        f"Payload Mutator generated {len(cases)} edge-case JSON mutations (null, negative, huge, Unicode, type flip)",
        "info",
    )
    t0 = time.perf_counter()
    traces: List[TraceItem] = []

    for idx, (label, mutated_body) in enumerate(cases):
        start_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        try:
            resp = await client.request(
                req.method,
                req.url,
                headers=req.headers,
                json=mutated_body,
            )
            end_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            traces.append(
                TraceItem(
                    requestIndex=idx + 1,
                    label=label,
                    startMs=start_ms,
                    endMs=end_ms,
                    durationMs=round(end_ms - start_ms, 2),
                    statusCode=resp.status_code,
                    headers=dict(list(resp.headers.items())[:10]),
                    requestBody=mutated_body if not isinstance(mutated_body, dict) or len(str(mutated_body)) < 400 else {"note": "huge_payload_truncated"},
                    responseBody=_parse_response(resp),
                )
            )
        except Exception as exc:
            end_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            traces.append(
                TraceItem(
                    requestIndex=idx + 1,
                    label=label,
                    startMs=start_ms,
                    endMs=end_ms,
                    durationMs=round(end_ms - start_ms, 2),
                    statusCode=0,
                    error=str(exc),
                )
            )

    crashes = sum(1 for t in traces if t.statusCode >= 500 or t.statusCode == 0)
    await emit_log(
        client,
        req,
        f"Fuzzing finished: {crashes}/{len(traces)} payloads triggered 500 Server Error crashes",
        "alert" if crashes > 0 else "success",
    )
    return traces


async def run_jwt_expiry(client: httpx.AsyncClient, req: ProbeRequest) -> List[TraceItem]:
    base_headers = dict(req.headers)
    orig_auth = base_headers.get("Authorization") or base_headers.get("authorization")

    vectors = [
        ("valid_baseline", base_headers),
        ("missing_auth_header", {k: v for k, v in base_headers.items() if k.lower() != "authorization"}),
        ("empty_bearer", {**base_headers, "Authorization": "Bearer "}),
        ("expired_jwt", {**base_headers, "Authorization": f"Bearer {_make_expired_jwt()}"}),
        ("tampered_signature", {**base_headers, "Authorization": f"Bearer {_make_tampered_jwt(orig_auth)}"}),
        ("wrong_scheme_basic", {**base_headers, "Authorization": "Basic YWRtaW46cGFzcw=="}),
    ]

    await emit_log(
        client,
        req,
        f"Auth / JWT Expiry Probe testing {len(vectors)} auth mutation vectors against {req.url}",
        "info",
    )
    t0 = time.perf_counter()
    traces: List[TraceItem] = []

    for idx, (label, hdrs) in enumerate(vectors):
        start_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        try:
            resp = await client.request(
                req.method,
                req.url,
                headers=hdrs,
                json=req.body if req.method.upper() != "GET" else None,
            )
            end_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            traces.append(
                TraceItem(
                    requestIndex=idx + 1,
                    label=label,
                    startMs=start_ms,
                    endMs=end_ms,
                    durationMs=round(end_ms - start_ms, 2),
                    statusCode=resp.status_code,
                    headers=dict(list(resp.headers.items())[:10]),
                    responseBody=_parse_response(resp),
                )
            )
        except Exception as exc:
            end_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            traces.append(
                TraceItem(
                    requestIndex=idx + 1,
                    label=label,
                    startMs=start_ms,
                    endMs=end_ms,
                    durationMs=round(end_ms - start_ms, 2),
                    statusCode=0,
                    error=str(exc),
                )
            )

    invalid_passed = sum(1 for t in traces if t.label != "valid_baseline" and 200 <= t.statusCode < 300)
    await emit_log(
        client,
        req,
        f"JWT Probe complete: {len(vectors) - 1 - invalid_passed}/{len(vectors) - 1} invalid tokens rejected (401/403)",
        "alert" if invalid_passed > 0 else "success",
    )
    return traces


async def run_retry_storm(client: httpx.AsyncClient, req: ProbeRequest) -> List[TraceItem]:
    attempts = min(max(req.concurrency, 3), 6)
    idem_key = f"faultline-retry-{req.runId}"
    headers = {**req.headers, "Idempotency-Key": idem_key}

    await emit_log(
        client,
        req,
        f"Retry Storm armed: sending {attempts} slow-3G retries with Idempotency-Key={idem_key}",
        "info",
    )
    t0 = time.perf_counter()
    traces: List[TraceItem] = []

    for idx in range(attempts):
        if idx > 0:
            await asyncio.sleep(0.03)
        start_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        try:
            resp = await client.request(
                req.method,
                req.url,
                headers=headers,
                json=req.body if req.method.upper() != "GET" else None,
            )
            end_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            traces.append(
                TraceItem(
                    requestIndex=idx + 1,
                    label=f"Retry #{idx + 1:02d} (same key)",
                    startMs=start_ms,
                    endMs=end_ms,
                    durationMs=round(end_ms - start_ms, 2),
                    statusCode=resp.status_code,
                    headers=dict(list(resp.headers.items())[:10]),
                    requestBody=req.body,
                    responseBody=_parse_response(resp),
                )
            )
        except Exception as exc:
            end_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            traces.append(
                TraceItem(
                    requestIndex=idx + 1,
                    label=f"Retry #{idx + 1:02d}",
                    startMs=start_ms,
                    endMs=end_ms,
                    durationMs=round(end_ms - start_ms, 2),
                    statusCode=0,
                    error=str(exc),
                )
            )

    await emit_log(
        client,
        req,
        f"Retry Storm finished: sent {attempts} identical retries with shared Idempotency-Key",
        "info",
    )
    return traces


async def execute_chaos_probe(req: ProbeRequest) -> ProbeResponse:
    limits = httpx.Limits(max_connections=100, max_keepalive_connections=60)
    async with httpx.AsyncClient(timeout=15.0, limits=limits) as client:
        if req.probeType == "race_burst":
            traces = await run_race_burst(client, req)
        elif req.probeType == "payload_fuzzer":
            traces = await run_payload_fuzzer(client, req)
        elif req.probeType == "jwt_expiry":
            traces = await run_jwt_expiry(client, req)
        else:
            traces = await run_retry_storm(client, req)

        status, severity, summary_metrics, expected_vs_actual, diagnosis, fix_patterns = (
            analyze_probe_results(req, traces)
        )

        if status in ("FAIL", "WARN"):
            await emit_log(client, req, f"ALERT: {diagnosis}", "alert")
        else:
            await emit_log(client, req, f"PASS: {diagnosis}", "success")

        await emit_log(
            client,
            req,
            f"{req.runCode} complete. Saving trace to MongoDB & opening Breakage Waterfall Report ->",
            "info",
        )

    return ProbeResponse(
        runId=req.runId,
        status=status,
        severity=severity,
        summaryMetrics=summary_metrics,
        requestTraces=traces,
        expectedVsActual=expected_vs_actual,
        diagnosis=diagnosis,
        fixPatterns=fix_patterns,
    )
