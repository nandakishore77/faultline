import asyncio
import copy
import re
import time
from typing import Any, Dict, List, Literal, Optional
import httpx
from pydantic import BaseModel, Field

from .probes import _now_tag, _parse_response

FaultType = Literal["none", "drop_auth", "delay_ms", "duplicate_burst", "corrupt_field"]


class WorkflowStepSpec(BaseModel):
    stepIndex: int = 1
    name: str
    method: str = "POST"
    url: str
    headers: Dict[str, str] = Field(default_factory=dict)
    body: Optional[Dict[str, Any]] = None
    faultInjection: FaultType = "none"
    faultValue: Optional[int] = None
    expectedStatus: Optional[int] = None


class WorkflowProbeRequest(BaseModel):
    workflowId: str
    runCode: str = "#WF-001"
    name: str = "Multi-Step Checkout Workflow"
    steps: List[WorkflowStepSpec]
    callbackUrl: Optional[str] = None
    internalSecret: Optional[str] = None


def _resolve_placeholders(value: Any, step_outputs: Dict[int, Any]) -> Any:
    """
    Substitutes {{step1.field}} tokens from previous step JSON responses.
    """
    if isinstance(value, str):
        pattern = re.compile(r"\{\{step(\d+)\.([a-zA-Z0-9_.-]+)\}\}")

        def repl(match: re.Match) -> str:
            idx = int(match.group(1))
            path = match.group(2).split(".")
            cur = step_outputs.get(idx)
            for key in path:
                if isinstance(cur, dict) and key in cur:
                    cur = cur[key]
                else:
                    return match.group(0)
            return str(cur)

        return pattern.sub(repl, value)
    if isinstance(value, dict):
        return {k: _resolve_placeholders(v, step_outputs) for k, v in value.items()}
    if isinstance(value, list):
        return [_resolve_placeholders(v, step_outputs) for v in value]
    return value


async def _emit_wf_log(
    client: httpx.AsyncClient, req: WorkflowProbeRequest, message: str, level: str = "info"
) -> None:
    if not req.callbackUrl:
        return
    try:
        await client.post(
            req.callbackUrl,
            json={
                "runId": req.workflowId,
                "ts": _now_tag(),
                "level": level,
                "message": message,
            },
            headers={"x-internal-secret": req.internalSecret or ""},
            timeout=2.0,
        )
    except Exception:
        pass


async def execute_workflow_chaos(req: WorkflowProbeRequest) -> Dict[str, Any]:
    step_results: List[Dict[str, Any]] = []
    step_outputs: Dict[int, Any] = {}
    t_all = time.perf_counter()
    earlier_mutation_succeeded = False
    mid_flow_failures = 0
    race_leaks = 0

    limits = httpx.Limits(max_connections=50, max_keepalive_connections=30)
    async with httpx.AsyncClient(timeout=15.0, limits=limits) as client:
        await _emit_wf_log(
            client,
            req,
            f"Workflow Chaos {req.runCode} started ({len(req.steps)} chained steps: {req.name})",
            "info",
        )

        for idx, step in enumerate(req.steps):
            step_num = step.stepIndex or (idx + 1)
            headers = dict(step.headers or {})
            body = _resolve_placeholders(copy.deepcopy(step.body), step_outputs) if step.body is not None else None
            url = _resolve_placeholders(step.url, step_outputs)
            method = step.method.upper()

            if step.faultInjection == "drop_auth":
                headers = {k: v for k, v in headers.items() if k.lower() != "authorization"}
                await _emit_wf_log(
                    client, req, f"Step {step_num} ({step.name}): injecting DROP_AUTH mid-flow", "warn"
                )
            elif step.faultInjection == "delay_ms":
                delay_ms = max(50, min(int(step.faultValue or 300), 3000))
                await _emit_wf_log(
                    client, req, f"Step {step_num} ({step.name}): injecting {delay_ms}ms network stall", "warn"
                )
                await asyncio.sleep(delay_ms / 1000.0)
            elif step.faultInjection == "corrupt_field" and isinstance(body, dict) and body:
                first_key = next(iter(body.keys()))
                body[first_key] = None
                await _emit_wf_log(
                    client,
                    req,
                    f"Step {step_num} ({step.name}): corrupting '{first_key}=null' mid-flow",
                    "warn",
                )

            start_ms = round((time.perf_counter() - t_all) * 1000.0, 2)

            if step.faultInjection == "duplicate_burst":
                burst_n = max(2, min(int(step.faultValue or 5), 15))
                barrier = asyncio.Barrier(burst_n)
                await _emit_wf_log(
                    client,
                    req,
                    f"Step {step_num} ({step.name}): firing {burst_n}x concurrent mid-flow burst",
                    "info",
                )

                async def fire_copy() -> Dict[str, Any]:
                    await barrier.wait()
                    r = await client.request(
                        method, url, headers=headers, json=body if method != "GET" else None
                    )
                    return {"statusCode": r.status_code, "body": _parse_response(r)}

                copies = await asyncio.gather(*(fire_copy() for _ in range(burst_n)), return_exceptions=True)
                end_ms = round((time.perf_counter() - t_all) * 1000.0, 2)
                ok_copies = [c for c in copies if isinstance(c, dict) and 200 <= c["statusCode"] < 300]
                primary_status = ok_copies[0]["statusCode"] if ok_copies else (
                    copies[0]["statusCode"] if isinstance(copies[0], dict) else 0
                )
                primary_body = ok_copies[0]["body"] if ok_copies else (
                    copies[0].get("body") if isinstance(copies[0], dict) else str(copies[0])
                )
                if len(ok_copies) > 1:
                    race_leaks += 1
                if 200 <= primary_status < 300 and method != "GET":
                    earlier_mutation_succeeded = True
                if isinstance(primary_body, dict):
                    step_outputs[step_num] = primary_body

                step_results.append(
                    {
                        "stepIndex": step_num,
                        "name": step.name,
                        "method": method,
                        "url": url,
                        "faultInjection": step.faultInjection,
                        "startMs": start_ms,
                        "endMs": end_ms,
                        "durationMs": round(end_ms - start_ms, 2),
                        "statusCode": primary_status,
                        "burstSuccessCount": len(ok_copies),
                        "burstTotal": burst_n,
                        "responseBody": primary_body,
                    }
                )
                continue

            try:
                resp = await client.request(
                    method, url, headers=headers, json=body if method != "GET" else None
                )
                end_ms = round((time.perf_counter() - t_all) * 1000.0, 2)
                parsed_body = _parse_response(resp)
                if isinstance(parsed_body, dict):
                    step_outputs[step_num] = parsed_body

                if 200 <= resp.status_code < 300 and method != "GET":
                    earlier_mutation_succeeded = True
                elif resp.status_code >= 400:
                    mid_flow_failures += 1

                step_results.append(
                    {
                        "stepIndex": step_num,
                        "name": step.name,
                        "method": method,
                        "url": url,
                        "faultInjection": step.faultInjection,
                        "startMs": start_ms,
                        "endMs": end_ms,
                        "durationMs": round(end_ms - start_ms, 2),
                        "statusCode": resp.status_code,
                        "responseBody": parsed_body,
                    }
                )
            except Exception as exc:
                end_ms = round((time.perf_counter() - t_all) * 1000.0, 2)
                mid_flow_failures += 1
                step_results.append(
                    {
                        "stepIndex": step_num,
                        "name": step.name,
                        "method": method,
                        "url": url,
                        "faultInjection": step.faultInjection,
                        "startMs": start_ms,
                        "endMs": end_ms,
                        "durationMs": round(end_ms - start_ms, 2),
                        "statusCode": 0,
                        "error": str(exc),
                    }
                )

        partial_commit = earlier_mutation_succeeded and mid_flow_failures > 0
        if race_leaks > 0:
            status = "FAIL"
            diagnosis = (
                f"Mid-Flow Race Vulnerability: {race_leaks} workflow step(s) executed duplicate mutations "
                "under concurrent burst without atomic locks or idempotency."
            )
        elif partial_commit:
            status = "WARN"
            diagnosis = (
                "Partial Commit / Orphan State Risk: Earlier mutation step(s) succeeded (2xx) before a later "
                "step failed mid-flow. Wrap multi-step state changes in a Saga compensating transaction or DB transaction."
            )
        elif mid_flow_failures > 0:
            status = "WARN"
            diagnosis = f"Workflow aborted at failing step ({mid_flow_failures} step error(s)), with no prior orphaned writes."
        else:
            status = "PASS"
            diagnosis = f"All {len(req.steps)} workflow steps completed consistently under injected chaos conditions."

        await _emit_wf_log(client, req, f"Workflow {req.runCode} finished -> {status}: {diagnosis}", "info")

    return {
        "workflowId": req.workflowId,
        "status": status,
        "partialCommitRisk": partial_commit,
        "raceLeaks": race_leaks,
        "totalDurationMs": round((time.perf_counter() - t_all) * 1000.0, 2),
        "diagnosis": diagnosis,
        "steps": step_results,
    }
