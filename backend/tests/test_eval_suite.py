import json

import httpx
from fastapi.testclient import TestClient

from app.eval_engine import evaluate_assertion, score_case_assertions
from app.main import app
from app.schemas import EvalAssertion


def _reset_app_state(monkeypatch, db_path, ollama_handler=None):
    monkeypatch.setenv("LOOM_DB_PATH", str(db_path))
    monkeypatch.setenv("LOOM_MOCK_TOKEN_DELAY_MS", "0")
    if hasattr(app.state, "ledger"):
        delattr(app.state, "ledger")
    if hasattr(app.state, "ollama_client"):
        delattr(app.state, "ollama_client")
    if hasattr(app.state, "_owns_ollama_client"):
        delattr(app.state, "_owns_ollama_client")

    if ollama_handler is not None:
        transport = httpx.MockTransport(ollama_handler)
        app.state.ollama_client = httpx.AsyncClient(
            base_url="http://mock-ollama.local",
            transport=transport,
        )
        app.state._owns_ollama_client = False


def test_assertion_evaluators_all_types():
    output = "Under RBI Circular §4.2, report incidents to CERT-In within 6 hours."

    r_contains_ok = evaluate_assertion(
        EvalAssertion(id="a1", type="contains", label="6h", value="6 hours"),
        output=output,
        completion_tokens=16,
    )
    assert r_contains_ok.passed is True
    assert r_contains_ok.score == 1.0

    r_contains_fail = evaluate_assertion(
        EvalAssertion(id="a2", type="contains", label="24h", value="24 hours"),
        output=output,
        completion_tokens=16,
    )
    assert r_contains_fail.passed is False
    assert r_contains_fail.score == 0.0

    r_not_contains_ok = evaluate_assertion(
        EvalAssertion(id="a3", type="not_contains", label="no 24h", value="24 hours"),
        output=output,
        completion_tokens=16,
    )
    assert r_not_contains_ok.passed is True

    r_not_contains_fail = evaluate_assertion(
        EvalAssertion(id="a4", type="not_contains", label="no rbi", value="rbi"),
        output=output,
        completion_tokens=16,
    )
    assert r_not_contains_fail.passed is False

    r_regex_ok = evaluate_assertion(
        EvalAssertion(id="a5", type="regex", label="section", value=r"§\d+\.\d+"),
        output=output,
        completion_tokens=16,
    )
    assert r_regex_ok.passed is True
    assert r_regex_ok.actual == "§4.2"

    r_regex_bad = evaluate_assertion(
        EvalAssertion(id="a6", type="regex", label="broken", value="[unclosed"),
        output=output,
        completion_tokens=16,
    )
    assert r_regex_bad.passed is False
    assert "Invalid regex" in r_regex_bad.message

    r_max_ok = evaluate_assertion(
        EvalAssertion(id="a7", type="max_tokens", label="max", value="20"),
        output=output,
        completion_tokens=16,
    )
    assert r_max_ok.passed is True
    r_max_fail = evaluate_assertion(
        EvalAssertion(id="a8", type="max_tokens", label="max", value="10"),
        output=output,
        completion_tokens=20,
    )
    assert r_max_fail.passed is False
    assert r_max_fail.score == 0.5

    r_min_ok = evaluate_assertion(
        EvalAssertion(id="a9", type="min_tokens", label="min", value="10"),
        output=output,
        completion_tokens=16,
    )
    assert r_min_ok.passed is True
    r_min_fail = evaluate_assertion(
        EvalAssertion(id="a10", type="min_tokens", label="min", value="20"),
        output=output,
        completion_tokens=5,
    )
    assert r_min_fail.passed is False
    assert r_min_fail.score == 0.25

    r_sim_ok = evaluate_assertion(
        EvalAssertion(
            id="a11",
            type="similarity_to_reference",
            label="sim",
            threshold=0.5,
        ),
        output=output,
        completion_tokens=16,
        reference_output="Report cyber incidents to CERT-In within 6 hours per RBI §4.2.",
    )
    assert r_sim_ok.passed is True
    assert r_sim_ok.score >= 0.5

    r_json_raw = evaluate_assertion(
        EvalAssertion(id="a12", type="json_valid", label="json"),
        output='{"hours": 6, "notify": ["CERT-In", "RBI"]}',
        completion_tokens=12,
    )
    assert r_json_raw.passed is True

    r_json_fenced = evaluate_assertion(
        EvalAssertion(id="a13", type="json_valid", label="json"),
        output='```json\n{"ok": true}\n```',
        completion_tokens=8,
    )
    assert r_json_fenced.passed is True

    r_json_bad = evaluate_assertion(
        EvalAssertion(id="a14", type="json_valid", label="json"),
        output="not valid json at all",
        completion_tokens=5,
    )
    assert r_json_bad.passed is False

    all_passed, weighted, _ = score_case_assertions(
        [
            EvalAssertion(id="w1", type="contains", value="6 hours", weight=3.0),
            EvalAssertion(id="w2", type="contains", value="missing", weight=1.0),
        ],
        output=output,
        completion_tokens=16,
    )
    assert all_passed is False
    assert weighted == 0.75


