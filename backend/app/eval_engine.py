from __future__ import annotations

import csv
import io
import json
import re
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

import httpx

from app.diff_engine import compute_text_diff
from app.graph_compiler import DAGCompiler, estimate_token_count
from app.inference import generate_completion
from app.schemas import (
    CanvasEdge,
    CanvasNode,
    EvalAssertion,
    EvalAssertionResult,
    EvalAssertionStats,
    EvalCaseResult,
    EvalCaseSummary,
    EvalRegressionGateResponse,
    EvalRegressionItem,
    EvalRun,
    EvalRunCompareResponse,
    EvalSuite,
    EvalSuiteStatsResponse,
    EvalSuiteValidationResponse,
    EvalTarget,
    EvalTargetSummary,
    EvalTestCase,
    EvalValidationIssue,
    InferenceMode,
    NodeType,
    Position,
)

_FENCED_JSON_RE = re.compile(r"^\s*```(?:json)?\s*\n(.*?)\n```\s*$", re.DOTALL | re.IGNORECASE)
_SCORE_EPSILON = 0.01


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def build_default_eval_suite(workspace_id: str = "ws_01") -> EvalSuite:
    """Canonical seed eval suite aligned with the default RBI Circular §4.2 DAG."""
    now = _utc_now_iso()
    return EvalSuite(
        suite_id="suite_rbi_baseline",
        workspace_id=workspace_id,
        name="RBI Compliance Regression",
        description=(
            "Baseline checks verifying 6-hour cyber incident reporting recall, "
            "regulatory authority citations, and concise grounded answers."
        ),
        created_at=now,
        updated_at=now,
        cases=[
            EvalTestCase(
                id="case_timeframe",
                name="6-Hour Reporting Window",
                prompt_override=(
                    "What is the mandatory timeframe for reporting cybersecurity incidents "
                    "under RBI guidelines?"
                ),
                reference_output=(
                    "Entities must report cyber security incidents to CERT-In and RBI "
                    "within 6 hours of detection."
                ),
                assertions=[
                    EvalAssertion(
                        id="a_6h",
                        type="contains",
                        label="Mentions 6 hours",
                        value="6 hours",
                        weight=2.0,
                    ),
                    EvalAssertion(
                        id="a_rbi_ref",
                        type="regex",
                        label="Cites RBI or §4.2",
                        value=r"rbi|4\.2",
                        weight=1.0,
                    ),
                    EvalAssertion(
                        id="a_no_24h",
                        type="not_contains",
                        label="Does not confuse with 24 hours",
                        value="24 hours",
                        weight=1.0,
                    ),
                ],
            ),
            EvalTestCase(
                id="case_authorities",
                name="Escalation Authorities",
                prompt_override="Which authorities must receive cyber security incident reports?",
                reference_output=(
                    "Regulated entities must report cyber security incidents to CERT-In and RBI."
                ),
                assertions=[
                    EvalAssertion(
                        id="a_cert_in",
                        type="contains",
                        label="Mentions CERT-In",
                        value="CERT-In",
                        weight=1.5,
                    ),
                    EvalAssertion(
                        id="a_rbi_auth",
                        type="contains",
                        label="Mentions RBI",
                        value="RBI",
                        weight=1.5,
                    ),
                    EvalAssertion(
                        id="a_sim_auth",
                        type="similarity_to_reference",
                        label="Matches reference >= 0.35",
                        threshold=0.35,
                        weight=1.0,
                    ),
                ],
            ),
            EvalTestCase(
                id="case_concise",
                name="Concise Grounded Response",
                prompt_override=None,
                assertions=[
                    EvalAssertion(
                        id="a_min_tok",
                        type="min_tokens",
                        label="At least 8 tokens",
                        value="8",
                        weight=1.0,
                    ),
                    EvalAssertion(
                        id="a_max_tok",
                        type="max_tokens",
                        label="At most 160 tokens",
                        value="160",
                        weight=1.0,
                    ),
                    EvalAssertion(
                        id="a_no_placeholder",
                        type="not_contains",
                        label="No placeholder text",
                        value="TODO",
                        weight=0.5,
                    ),
                ],
            ),
        ],
    )


def _extract_json_candidate(text: str) -> str:
    stripped = text.strip()
    match = _FENCED_JSON_RE.match(stripped)
    if match:
        return match.group(1).strip()
    return stripped


def _parse_int_threshold(raw: Optional[str]) -> Optional[int]:
    if raw is None or not str(raw).strip():
        return None
    try:
        return int(float(str(raw).strip()))
    except ValueError:
        return None


def evaluate_assertion(
    assertion: EvalAssertion,
    output: str,
    completion_tokens: int,
    reference_output: Optional[str] = None,
) -> EvalAssertionResult:
    """Evaluate a single deterministic assertion against a completion output."""
    a_type = assertion.type
    label = assertion.label.strip() or a_type
    val = assertion.value if assertion.value is not None else ""
    output_str = output or ""
    output_lower = output_str.lower()

    if a_type == "contains":
        expected = val
        haystack = output_str if assertion.case_sensitive else output_lower
        needle = val if assertion.case_sensitive else val.lower()
        passed = bool(val) and (needle in haystack)
        if not val:
            msg = "Assertion value is empty."
        elif passed:
            mode_note = " (case-sensitive)" if assertion.case_sensitive else ""
            msg = f"Output contains '{val}'{mode_note}."
        else:
            mode_note = " (case-sensitive)" if assertion.case_sensitive else ""
            msg = f"Missing expected substring '{val}'{mode_note}."
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=passed,
            score=1.0 if passed else 0.0,
            actual="found" if passed else "missing",
            expected=expected,
            message=msg,
            weight=assertion.weight,
        )

    if a_type == "not_contains":
        expected = f"exclude '{val}'"
        haystack = output_str if assertion.case_sensitive else output_lower
        needle = val if assertion.case_sensitive else val.lower()
        passed = bool(val) and (needle not in haystack)
        if not val:
            msg = "Assertion value is empty."
        elif passed:
            mode_note = " (case-sensitive)" if assertion.case_sensitive else ""
            msg = f"Output excludes '{val}'{mode_note}."
        else:
            mode_note = " (case-sensitive)" if assertion.case_sensitive else ""
            msg = f"Output unexpectedly contains forbidden substring '{val}'{mode_note}."
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=passed,
            score=1.0 if passed else 0.0,
            actual="absent" if passed else "present",
            expected=expected,
            message=msg,
            weight=assertion.weight,
        )

    if a_type == "regex":
        if not val:
            return EvalAssertionResult(
                assertion_id=assertion.id,
                type=a_type,
                label=label,
                passed=False,
                score=0.0,
                actual="no match",
                expected="",
                message="Regex pattern is empty.",
                weight=assertion.weight,
            )
        flags = 0 if assertion.case_sensitive else re.IGNORECASE
        flag_suffix = "" if assertion.case_sensitive else "i"
        try:
            match = re.search(val, output_str, flags=flags)
        except re.error as exc:
            return EvalAssertionResult(
                assertion_id=assertion.id,
                type=a_type,
                label=label,
                passed=False,
                score=0.0,
                actual="invalid regex",
                expected=val,
                message=f"Invalid regex pattern: {exc}",
                weight=assertion.weight,
            )
        passed = match is not None
        actual = match.group(0) if match is not None else "no match"
        msg = (
            f"Matched '{actual}'."
            if passed
            else f"Pattern /{val}/{flag_suffix} did not match."
        )
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=passed,
            score=1.0 if passed else 0.0,
            actual=actual,
            expected=val,
            message=msg,
            weight=assertion.weight,
        )

    if a_type == "max_tokens":
        limit = _parse_int_threshold(val)
        if limit is None or limit < 0:
            return EvalAssertionResult(
                assertion_id=assertion.id,
                type=a_type,
                label=label,
                passed=False,
                score=0.0,
                actual=f"{completion_tokens}t",
                expected=val,
                message=f"Invalid max_tokens limit '{val}'.",
                weight=assertion.weight,
            )
        passed = completion_tokens <= limit
        score = 1.0 if passed else (round(limit / completion_tokens, 4) if completion_tokens > 0 else 0.0)
        msg = (
            f"Completion ({completion_tokens}t) is within {limit}t budget."
            if passed
            else f"Completion ({completion_tokens}t) exceeded {limit}t limit."
        )
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=passed,
            score=max(0.0, min(1.0, score)),
            actual=f"{completion_tokens}t",
            expected=f"<= {limit}t",
            message=msg,
            weight=assertion.weight,
        )

    if a_type == "min_tokens":
        minimum = _parse_int_threshold(val)
        if minimum is None or minimum < 0:
            return EvalAssertionResult(
                assertion_id=assertion.id,
                type=a_type,
                label=label,
                passed=False,
                score=0.0,
                actual=f"{completion_tokens}t",
                expected=val,
                message=f"Invalid min_tokens threshold '{val}'.",
                weight=assertion.weight,
            )
        passed = completion_tokens >= minimum
        if minimum == 0:
            score = 1.0
        else:
            score = 1.0 if passed else round(completion_tokens / minimum, 4)
        msg = (
            f"Completion ({completion_tokens}t) meets minimum {minimum}t."
            if passed
            else f"Completion ({completion_tokens}t) is below minimum {minimum}t."
        )
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=passed,
            score=max(0.0, min(1.0, score)),
            actual=f"{completion_tokens}t",
            expected=f">= {minimum}t",
            message=msg,
            weight=assertion.weight,
        )

    if a_type == "similarity_to_reference":
        ref_text = reference_output if (reference_output and reference_output.strip()) else val
        threshold = assertion.threshold if assertion.threshold is not None else 0.5
        if not ref_text or not ref_text.strip():
            return EvalAssertionResult(
                assertion_id=assertion.id,
                type=a_type,
                label=label,
                passed=False,
                score=0.0,
                actual="0.00",
                expected=f">= {threshold:.2f}",
                message="No reference output provided for similarity check.",
                weight=assertion.weight,
            )
        sim = compute_text_diff(ref_text, output_str, mode="word").semantic_similarity
        passed = sim >= threshold
        msg = (
            f"Semantic similarity {sim:.2f} meets threshold {threshold:.2f}."
            if passed
            else f"Semantic similarity {sim:.2f} below threshold {threshold:.2f}."
        )
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=passed,
            score=round(max(0.0, min(1.0, sim)), 4),
            actual=f"{sim:.2f}",
            expected=f">= {threshold:.2f}",
            message=msg,
            weight=assertion.weight,
        )

    # json_valid
    candidate = _extract_json_candidate(output_str)
    if not candidate:
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=False,
            score=0.0,
            actual="empty",
            expected="valid JSON",
            message="Output is empty; expected valid JSON.",
            weight=assertion.weight,
        )
    try:
        parsed = json.loads(candidate)
        kind = type(parsed).__name__
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=True,
            score=1.0,
            actual=f"valid ({kind})",
            expected="valid JSON",
            message=f"Parsed valid JSON ({kind}).",
            weight=assertion.weight,
        )
    except json.JSONDecodeError as exc:
        return EvalAssertionResult(
            assertion_id=assertion.id,
            type=a_type,
            label=label,
            passed=False,
            score=0.0,
            actual="invalid JSON",
            expected="valid JSON",
            message=f"JSON parse error: {exc.msg}",
            weight=assertion.weight,
        )


def score_case_assertions(
    assertions: List[EvalAssertion],
    output: str,
    completion_tokens: int,
    reference_output: Optional[str] = None,
) -> Tuple[bool, float, List[EvalAssertionResult]]:
    if not assertions:
        return True, 1.0, []

    results = [
        evaluate_assertion(
            assertion=a,
            output=output,
            completion_tokens=completion_tokens,
            reference_output=reference_output,
        )
        for a in assertions
    ]
    total_weight = sum(r.weight for r in results)
    weighted_score = (
        sum(r.score * r.weight for r in results) / total_weight
        if total_weight > 0.0
        else 0.0
    )
    all_passed = all(r.passed for r in results)
    return all_passed, round(max(0.0, min(1.0, weighted_score)), 4), results


def apply_prompt_override(
    nodes: List[CanvasNode],
    edges: List[CanvasEdge],
    prompt_override: Optional[str],
    prompt_node_id: Optional[str] = None,
) -> Tuple[List[CanvasNode], List[CanvasEdge]]:
    """Return copied nodes/edges with a prompt_query node overridden when provided."""
    copied_nodes = [n.model_copy(deep=True) for n in nodes]
    copied_edges = [e.model_copy(deep=True) for e in edges]

    if prompt_override is None or not prompt_override.strip():
        return copied_nodes, copied_edges

    target_node: Optional[CanvasNode] = None
    if prompt_node_id:
        target_node = next((n for n in copied_nodes if n.id == prompt_node_id), None)
    if target_node is None:
        target_node = next(
            (n for n in copied_nodes if n.type in (NodeType.PROMPT_QUERY, "prompt_query")),
            None,
        )

    if target_node is not None:
        target_node.data["content"] = prompt_override
        target_node.data["token_count"] = estimate_token_count(prompt_override)
        return copied_nodes, copied_edges

    synthetic_id = "eval_prompt_override"
    copied_nodes.append(
        CanvasNode(
            id=synthetic_id,
            type=NodeType.PROMPT_QUERY.value,
            position=Position(x=0, y=0),
            data={
                "title": "Eval Prompt Override",
                "content": prompt_override,
                "token_count": estimate_token_count(prompt_override),
            },
        )
    )
    for node in copied_nodes:
        if node.type in (NodeType.LLM_RUNNER, "llm_runner"):
            copied_edges.append(
                CanvasEdge(
                    id=f"e_{synthetic_id}_{node.id}",
                    source=synthetic_id,
                    target=node.id,
                    type="glowing",
                )
            )
    return copied_nodes, copied_edges


def _select_runner_node(
    nodes: List[CanvasNode],
    edges: List[CanvasEdge],
    max_context_limit: int,
    target_runner_id: Optional[str],
) -> Optional[CanvasNode]:
    node_map = {n.id: n for n in nodes}
    if target_runner_id and target_runner_id in node_map:
        candidate = node_map[target_runner_id]
        if candidate.type in (NodeType.LLM_RUNNER, "llm_runner"):
            return candidate
    sorted_ids = DAGCompiler(
        nodes=nodes,
        edges=edges,
        max_context_limit=max_context_limit,
    ).topological_sort()
    for nid in sorted_ids:
        candidate = node_map[nid]
        if candidate.type in (NodeType.LLM_RUNNER, "llm_runner"):
            return candidate
    return None


async def run_eval_matrix(
    suite: EvalSuite,
    targets: List[EvalTarget],
    target_graphs: Dict[str, Tuple[List[CanvasNode], List[CanvasEdge], Optional[str], Optional[str]]],
    ollama_client: httpx.AsyncClient,
    workspace_id: str = "ws_01",
    target_runner_id: Optional[str] = None,
    max_context_limit: int = 8192,
    model_override: Optional[str] = None,
    temperature_override: Optional[float] = None,
    top_p_override: Optional[float] = None,
    baseline_run_id: Optional[str] = None,
) -> EvalRun:
    """Execute every test case in `suite` across every resolved target graph."""
    run_id = f"run_{uuid.uuid4().hex[:8]}"
    created_at = _utc_now_iso()

    results: List[EvalCaseResult] = []
    target_summaries: List[EvalTargetSummary] = []
    any_fallback = False

    for target in targets:
        nodes, edges, resolved_snap_id, resolved_branch_name = target_graphs[target.id]
        target_results: List[EvalCaseResult] = []
        target_any_fallback = False

        for case in suite.cases:
            case_nodes, case_edges = apply_prompt_override(
                nodes=nodes,
                edges=edges,
                prompt_override=case.prompt_override,
                prompt_node_id=case.prompt_node_id,
            )
            runner_node = _select_runner_node(
                nodes=case_nodes,
                edges=case_edges,
                max_context_limit=max_context_limit,
                target_runner_id=target_runner_id,
            )
            compiled = DAGCompiler(
                nodes=case_nodes,
                edges=case_edges,
                max_context_limit=max_context_limit,
                target_id=runner_node.id if runner_node is not None else None,
            ).compile()

            model = str(
                model_override
                or (runner_node.data.get("model") if runner_node is not None else None)
                or "llama3.2:1b"
            )
            raw_temp = (
                temperature_override
                if temperature_override is not None
                else (runner_node.data.get("temperature") if runner_node is not None else None)
            )
            raw_top_p = (
                top_p_override
                if top_p_override is not None
                else (runner_node.data.get("top_p") if runner_node is not None else None)
            )
            temperature = float(raw_temp) if raw_temp is not None else 0.2
            top_p = float(raw_top_p) if raw_top_p is not None else 0.9

            output, mode, fallback_reason, metrics = await generate_completion(
                prompt=compiled.assembled_prompt,
                ollama_client=ollama_client,
                model=model,
                temperature=temperature,
                top_p=top_p,
            )
            if mode == "fallback":
                any_fallback = True
                target_any_fallback = True

            completion_tokens = estimate_token_count(output)
            ref_sim: Optional[float] = None
            if case.reference_output and case.reference_output.strip():
                ref_sim = round(
                    compute_text_diff(case.reference_output, output, mode="word").semantic_similarity,
                    4,
                )

            passed, score, assertion_results = score_case_assertions(
                assertions=case.assertions,
                output=output,
                completion_tokens=completion_tokens,
                reference_output=case.reference_output,
            )

            case_result = EvalCaseResult(
                case_id=case.id,
                case_name=case.name,
                target_id=target.id,
                target_label=target.label,
                branch_name=resolved_branch_name,
                snapshot_id=resolved_snap_id,
                assembled_prompt=compiled.assembled_prompt,
                output=output,
                inference_mode=mode,
                fallback_reason=fallback_reason,
                total_context_tokens=compiled.total_context_tokens,
                completion_tokens=completion_tokens,
                latency_ms=float(metrics.total_time_ms or 0.0),
                passed=passed,
                score=score,
                reference_similarity=ref_sim,
                assertion_results=assertion_results,
            )
            results.append(case_result)
            target_results.append(case_result)

        t_total = len(target_results)
        t_passed = sum(1 for r in target_results if r.passed)
        t_mode: InferenceMode = "fallback" if target_any_fallback or t_total == 0 else "ollama"
        target_summaries.append(
            EvalTargetSummary(
                target_id=target.id,
                target_label=target.label,
                kind=target.kind,
                snapshot_id=resolved_snap_id,
                branch_name=resolved_branch_name,
                passed_count=t_passed,
                failed_count=t_total - t_passed,
                total_cases=t_total,
                pass_rate=round(t_passed / t_total, 4) if t_total > 0 else 0.0,
                avg_score=round(sum(r.score for r in target_results) / t_total, 4) if t_total > 0 else 0.0,
                avg_context_tokens=(
                    round(sum(r.total_context_tokens for r in target_results) / t_total, 1)
                    if t_total > 0
                    else 0.0
                ),
                avg_latency_ms=(
                    round(sum(r.latency_ms for r in target_results) / t_total, 2)
                    if t_total > 0
                    else 0.0
                ),
                inference_mode=t_mode,
            )
        )

    total_cells = len(results)
    passed_count = sum(1 for r in results if r.passed)
    overall_mode: InferenceMode = "fallback" if any_fallback or total_cells == 0 else "ollama"

    return EvalRun(
        run_id=run_id,
        workspace_id=workspace_id,
        suite_id=suite.suite_id,
        suite_name=suite.name,
        baseline_run_id=baseline_run_id,
        targets=targets,
        target_summaries=target_summaries,
        results=results,
        overall_pass_rate=round(passed_count / total_cells, 4) if total_cells > 0 else 0.0,
        overall_avg_score=round(sum(r.score for r in results) / total_cells, 4) if total_cells > 0 else 0.0,
        passed_count=passed_count,
        failed_count=total_cells - passed_count,
        total_cells=total_cells,
        inference_mode=overall_mode,
        created_at=created_at,
    )


def compare_eval_runs(baseline: EvalRun, candidate: EvalRun) -> EvalRunCompareResponse:
    """Compare a candidate EvalRun against a baseline EvalRun to detect regressions."""
    single_target_mode = len(baseline.targets) == 1 and len(candidate.targets) == 1

    if single_target_mode:
        base_map: Dict[Tuple[str, str], EvalCaseResult] = {
            (r.case_id, "__single__"): r for r in baseline.results
        }
        cand_map: Dict[Tuple[str, str], EvalCaseResult] = {
            (r.case_id, "__single__"): r for r in candidate.results
        }
    else:
        base_map = {(r.case_id, r.target_id): r for r in baseline.results}
        cand_map = {(r.case_id, r.target_id): r for r in candidate.results}

    ordered_keys: List[Tuple[str, str]] = []
    seen = set()
    for key in list(cand_map.keys()) + list(base_map.keys()):
        if key not in seen:
            seen.add(key)
            ordered_keys.append(key)

    items: List[EvalRegressionItem] = []
    regressed_count = 0
    improved_count = 0
    unchanged_count = 0
    new_count = 0
    removed_count = 0

    for key in ordered_keys:
        b = base_map.get(key)
        c = cand_map.get(key)
        if b is not None and c is not None:
            score_delta = round(c.score - b.score, 4)
            token_delta = c.total_context_tokens - b.total_context_tokens
            if (b.passed and not c.passed) or score_delta < -_SCORE_EPSILON:
                status = "regressed"
                regressed_count += 1
            elif (not b.passed and c.passed) or score_delta > _SCORE_EPSILON:
                status = "improved"
                improved_count += 1
            else:
                status = "unchanged"
                unchanged_count += 1
            items.append(
                EvalRegressionItem(
                    case_id=c.case_id,
                    case_name=c.case_name,
                    target_id=c.target_id,
                    target_label=c.target_label,
                    status=status,
                    baseline_score=b.score,
                    current_score=c.score,
                    score_delta=score_delta,
                    baseline_passed=b.passed,
                    current_passed=c.passed,
                    token_delta=token_delta,
                )
            )
        elif c is not None:
            new_count += 1
            items.append(
                EvalRegressionItem(
                    case_id=c.case_id,
                    case_name=c.case_name,
                    target_id=c.target_id,
                    target_label=c.target_label,
                    status="new",
                    baseline_score=None,
                    current_score=c.score,
                    score_delta=None,
                    baseline_passed=None,
                    current_passed=c.passed,
                    token_delta=None,
                )
            )
        elif b is not None:
            removed_count += 1
            items.append(
                EvalRegressionItem(
                    case_id=b.case_id,
                    case_name=b.case_name,
                    target_id=b.target_id,
                    target_label=b.target_label,
                    status="removed",
                    baseline_score=b.score,
                    current_score=None,
                    score_delta=None,
                    baseline_passed=b.passed,
                    current_passed=None,
                    token_delta=None,
                )
            )

    score_delta_overall = round(candidate.overall_avg_score - baseline.overall_avg_score, 4)
    pass_rate_delta = round(candidate.overall_pass_rate - baseline.overall_pass_rate, 4)
    summary_text = (
        f"Score {score_delta_overall:+.2f} | Pass rate {pass_rate_delta:+.2%} | "
        f"{regressed_count} regressed, {improved_count} improved, {unchanged_count} unchanged"
    )
    if new_count or removed_count:
        summary_text += f", {new_count} new, {removed_count} removed"

    return EvalRunCompareResponse(
        baseline_run_id=baseline.run_id,
        candidate_run_id=candidate.run_id,
        baseline_suite_name=baseline.suite_name,
        candidate_suite_name=candidate.suite_name,
        score_delta=score_delta_overall,
        pass_rate_delta=pass_rate_delta,
        regressed_count=regressed_count,
        improved_count=improved_count,
        unchanged_count=unchanged_count,
        new_count=new_count,
        removed_count=removed_count,
        items=items,
        summary_text=summary_text,
    )


def validate_eval_suite(
    name: str,
    cases: List[EvalTestCase],
) -> EvalSuiteValidationResponse:
    """Validate an eval suite draft for structural errors and configuration warnings."""
    issues: List[EvalValidationIssue] = []

    if not name.strip():
        issues.append(EvalValidationIssue(severity="error", message="Suite name must not be empty."))

    if not cases:
        issues.append(EvalValidationIssue(severity="warning", message="Suite has no test cases."))

    seen_case_ids = set()
    for tc in cases:
        if not tc.id.strip():
            issues.append(
                EvalValidationIssue(severity="error", message="A test case is missing an id.")
            )
        elif tc.id in seen_case_ids:
            issues.append(
                EvalValidationIssue(
                    severity="error",
                    case_id=tc.id,
                    message=f"Duplicate test case id '{tc.id}'.",
                )
            )
        else:
            seen_case_ids.add(tc.id)

        if not tc.name.strip():
            issues.append(
                EvalValidationIssue(
                    severity="warning",
                    case_id=tc.id,
                    message=f"Case '{tc.id}' has an empty name.",
                )
            )

        if not tc.assertions:
            issues.append(
                EvalValidationIssue(
                    severity="warning",
                    case_id=tc.id,
                    message=f"Case '{tc.name or tc.id}' has no assertions (always passes).",
                )
            )

        seen_assertion_ids = set()
        for a in tc.assertions:
            if a.id in seen_assertion_ids:
                issues.append(
                    EvalValidationIssue(
                        severity="error",
                        case_id=tc.id,
                        assertion_id=a.id,
                        message=f"Duplicate assertion id '{a.id}' in case '{tc.name or tc.id}'.",
                    )
                )
            seen_assertion_ids.add(a.id)

            if a.type in ("contains", "not_contains") and not (a.value or "").strip():
                issues.append(
                    EvalValidationIssue(
                        severity="error",
                        case_id=tc.id,
                        assertion_id=a.id,
                        message=f"{a.type} assertion '{a.label or a.id}' requires a non-empty value.",
                    )
                )
            elif a.type == "regex":
                pattern = (a.value or "").strip()
                if not pattern:
                    issues.append(
                        EvalValidationIssue(
                            severity="error",
                            case_id=tc.id,
                            assertion_id=a.id,
                            message=f"regex assertion '{a.label or a.id}' requires a pattern.",
                        )
                    )
                else:
                    try:
                        re.compile(pattern)
                    except re.error as exc:
                        issues.append(
                            EvalValidationIssue(
                                severity="error",
                                case_id=tc.id,
                                assertion_id=a.id,
                                message=f"Invalid regex '{pattern}': {exc}",
                            )
                        )
            elif a.type in ("max_tokens", "min_tokens"):
                parsed = _parse_int_threshold(a.value)
                if parsed is None or parsed < 0:
                    issues.append(
                        EvalValidationIssue(
                            severity="error",
                            case_id=tc.id,
                            assertion_id=a.id,
                            message=f"{a.type} assertion '{a.label or a.id}' requires a non-negative integer.",
                        )
                    )
            elif a.type == "similarity_to_reference":
                has_ref = bool((tc.reference_output or "").strip() or (a.value or "").strip())
                if not has_ref:
                    issues.append(
                        EvalValidationIssue(
                            severity="warning",
                            case_id=tc.id,
                            assertion_id=a.id,
                            message=f"similarity_to_reference '{a.label or a.id}' has no reference output.",
                        )
                    )

    has_error = any(i.severity == "error" for i in issues)
    return EvalSuiteValidationResponse(valid=not has_error, issues=issues)


def compute_eval_suite_stats(
    suite: EvalSuite,
    runs: List[EvalRun],
) -> EvalSuiteStatsResponse:
    """Aggregate case-level stability/flakiness and assertion pass rates across saved runs."""
    if not runs:
        return EvalSuiteStatsResponse(
            suite_id=suite.suite_id,
            suite_name=suite.name,
            total_runs=0,
            overall_pass_rate=0.0,
            overall_avg_score=0.0,
            case_summaries=[],
            assertion_stats=[],
        )

    all_cells: List[EvalCaseResult] = [r for run in runs for r in run.results]
    total_cells = len(all_cells)
    overall_pass_rate = (
        round(sum(1 for c in all_cells if c.passed) / total_cells, 4) if total_cells else 0.0
    )
    overall_avg_score = (
        round(sum(c.score for c in all_cells) / total_cells, 4) if total_cells else 0.0
    )

    by_case: Dict[str, List[EvalCaseResult]] = defaultdict(list)
    by_assertion: Dict[str, List[EvalAssertionResult]] = defaultdict(list)

    for cell in all_cells:
        by_case[cell.case_id].append(cell)
        for ar in cell.assertion_results:
            by_assertion[ar.assertion_id].append(ar)

    case_summaries: List[EvalCaseSummary] = []
    for case_id, cells in by_case.items():
        scores = [c.score for c in cells]
        passed_vals = [c.passed for c in cells]
        passed_cnt = sum(1 for p in passed_vals if p)
        is_flaky = any(passed_vals) and not all(passed_vals)
        case_summaries.append(
            EvalCaseSummary(
                case_id=case_id,
                case_name=cells[0].case_name,
                total_runs=len(cells),
                passed_count=passed_cnt,
                pass_rate=round(passed_cnt / len(cells), 4),
                avg_score=round(sum(scores) / len(scores), 4),
                min_score=round(min(scores), 4),
                max_score=round(max(scores), 4),
                is_flaky=is_flaky,
            )
        )
    case_summaries.sort(key=lambda s: (s.pass_rate, s.avg_score))

    assertion_stats: List[EvalAssertionStats] = []
    for assertion_id, results in by_assertion.items():
        passed_cnt = sum(1 for r in results if r.passed)
        assertion_stats.append(
            EvalAssertionStats(
                assertion_id=assertion_id,
                label=results[0].label,
                type=results[0].type,
                total_checks=len(results),
                passed_checks=passed_cnt,
                pass_rate=round(passed_cnt / len(results), 4),
                avg_score=round(sum(r.score for r in results) / len(results), 4),
            )
        )
    assertion_stats.sort(key=lambda a: (a.pass_rate, a.avg_score))

    return EvalSuiteStatsResponse(
        suite_id=suite.suite_id,
        suite_name=suite.name,
        total_runs=len(runs),
        overall_pass_rate=overall_pass_rate,
        overall_avg_score=overall_avg_score,
        case_summaries=case_summaries,
        assertion_stats=assertion_stats,
    )


def _csv_safe(value: object) -> str:
    """Neutralize spreadsheet formula injection while preserving normal values."""
    text = str(value if value is not None else "")
    stripped = text.lstrip()
    if text and (text[0] in ("=", "+", "-", "@", "\t", "\r") or (stripped and stripped[0] in ("=", "+", "-", "@"))):
        return f"'{text}"
    return text


def _md_cell(value: str) -> str:
    """Escape pipes and collapse newlines so Markdown table rows stay intact."""
    return re.sub(r"\r?\n", " ", value).replace("|", r"\|")


def render_eval_run_csv(run: EvalRun) -> str:
    """Export an EvalRun's cell results as RFC-4180 CSV."""
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(
        [
            "run_id",
            "suite_name",
            "case_id",
            "case_name",
            "target_id",
            "target_label",
            "branch_name",
            "snapshot_id",
            "passed",
            "score",
            "total_context_tokens",
            "completion_tokens",
            "latency_ms",
            "reference_similarity",
            "inference_mode",
            "output",
        ]
    )
    for cell in run.results:
        writer.writerow(
            [
                _csv_safe(run.run_id),
                _csv_safe(run.suite_name),
                _csv_safe(cell.case_id),
                _csv_safe(cell.case_name),
                _csv_safe(cell.target_id),
                _csv_safe(cell.target_label),
                _csv_safe(cell.branch_name or ""),
                _csv_safe(cell.snapshot_id or ""),
                "true" if cell.passed else "false",
                f"{cell.score:.4f}",
                cell.total_context_tokens,
                cell.completion_tokens,
                f"{cell.latency_ms:.2f}",
                f"{cell.reference_similarity:.4f}" if cell.reference_similarity is not None else "",
                _csv_safe(cell.inference_mode),
                _csv_safe(cell.output),
            ]
        )
    return buf.getvalue()


def render_eval_run_markdown(run: EvalRun) -> str:
    """Export an EvalRun summary and Case x Target scoring matrix as Markdown."""
    lines = [
        f"# Loom Eval Report — {run.suite_name}",
        "",
        f"- **Run ID:** `{run.run_id}`",
        f"- **Created:** {run.created_at}",
        f"- **Inference Mode:** {run.inference_mode}",
        f"- **Pass Rate:** {round(run.overall_pass_rate * 100)}% ({run.passed_count}/{run.total_cells})",
        f"- **Avg Score:** {run.overall_avg_score * 100:.1f}%",
        "",
    ]

    if run.targets and run.results:
        lines.append("## Matrix")
        lines.append("")
        lines.append("| Test Case | " + " | ".join(_md_cell(t.label) for t in run.targets) + " |")
        lines.append("| --- | " + " | ".join("---" for _ in run.targets) + " |")
        row_order: List[str] = []
        row_map: Dict[str, Dict[str, EvalCaseResult]] = {}
        row_names: Dict[str, str] = {}
        for cell in run.results:
            if cell.case_id not in row_map:
                row_map[cell.case_id] = {}
                row_names[cell.case_id] = cell.case_name
                row_order.append(cell.case_id)
            row_map[cell.case_id][cell.target_id] = cell
        for cid in row_order:
            formatted = []
            for t in run.targets:
                c = row_map[cid].get(t.id)
                if c is None:
                    formatted.append("—")
                else:
                    tag = "PASS" if c.passed else "FAIL"
                    formatted.append(f"{tag} {round(c.score * 100)}% ({c.total_context_tokens}t)")
            lines.append(f"| {_md_cell(row_names[cid])} | " + " | ".join(formatted) + " |")
        lines.append("")
    return "\n".join(lines)


def compute_regression_gate(
    baseline: EvalRun,
    candidate: EvalRun,
    max_regressed: int = 0,
    min_pass_rate: float = 0.0,
    min_avg_score: float = 0.0,
) -> EvalRegressionGateResponse:
    """Evaluate a candidate run against baseline and CI quality thresholds."""
    comparison = compare_eval_runs(baseline=baseline, candidate=candidate)
    reasons: List[str] = []

    if comparison.regressed_count > max_regressed:
        reasons.append(
            f"Regressed cases ({comparison.regressed_count}) exceeded max_regressed ({max_regressed})."
        )
    if candidate.overall_pass_rate < min_pass_rate:
        reasons.append(
            f"Pass rate {candidate.overall_pass_rate:.2%} is below min_pass_rate {min_pass_rate:.2%}."
        )
    if candidate.overall_avg_score < min_avg_score:
        reasons.append(
            f"Avg score {candidate.overall_avg_score:.2f} is below min_avg_score {min_avg_score:.2f}."
        )

    return EvalRegressionGateResponse(
        passed=(len(reasons) == 0),
        baseline_run_id=baseline.run_id,
        candidate_run_id=candidate.run_id,
        reasons=reasons,
        comparison=comparison,
    )
