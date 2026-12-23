from __future__ import annotations

import json
import re
import uuid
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
    EvalCaseResult,
    EvalRegressionItem,
    EvalRun,
    EvalRunCompareResponse,
    EvalSuite,
    EvalTarget,
    EvalTargetSummary,
    EvalTestCase,
    InferenceMode,
    NodeType,
    Position,
)

_FENCED_JSON_RE = re.compile(r"^\s*```(?:json)?\s*\n(.*?)\n```\s*$", re.DOTALL | re.IGNORECASE)
_SCORE_EPSILON = 0.01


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
        passed = bool(val) and (val.lower() in output_lower)
        if not val:
            msg = "Assertion value is empty."
        elif passed:
            msg = f"Output contains '{val}'."
        else:
            msg = f"Missing expected substring '{val}'."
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
        passed = bool(val) and (val.lower() not in output_lower)
        if not val:
            msg = "Assertion value is empty."
        elif passed:
            msg = f"Output excludes '{val}'."
        else:
            msg = f"Output unexpectedly contains forbidden substring '{val}'."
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
        try:
            match = re.search(val, output_str, flags=re.IGNORECASE)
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
        msg = f"Matched '{actual}'." if passed else f"Pattern /{val}/i did not match."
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


