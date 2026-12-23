import csv
import io

import httpx
from fastapi.testclient import TestClient

from app.eval_engine import evaluate_assertion, validate_eval_suite
from app.main import app
from app.schemas import EvalAssertion, EvalTestCase


def _setup_offline_app(monkeypatch, db_path):
    monkeypatch.setenv("LOOM_DB_PATH", str(db_path))
    monkeypatch.setenv("LOOM_MOCK_TOKEN_DELAY_MS", "0")
    for attr in ("ledger", "ollama_client", "_owns_ollama_client"):
        if hasattr(app.state, attr):
            delattr(app.state, attr)

    def offline(_request: httpx.Request):
        raise httpx.ConnectError("offline")

    app.state.ollama_client = httpx.AsyncClient(
        base_url="http://mock-ollama.local",
        transport=httpx.MockTransport(offline),
    )
    app.state._owns_ollama_client = False


def test_case_sensitive_assertions_and_suite_validator():
    output = "Report to CERT-In within 6 hours."

    ci_ok = evaluate_assertion(
        EvalAssertion(id="a1", type="contains", value="cert-in", case_sensitive=False),
        output=output,
        completion_tokens=7,
    )
    assert ci_ok.passed is True

    cs_fail = evaluate_assertion(
        EvalAssertion(id="a2", type="contains", value="cert-in", case_sensitive=True),
        output=output,
        completion_tokens=7,
    )
    assert cs_fail.passed is False
    assert "case-sensitive" in cs_fail.message

    cs_not_ok = evaluate_assertion(
        EvalAssertion(id="a3", type="not_contains", value="cert-in", case_sensitive=True),
        output=output,
        completion_tokens=7,
    )
    assert cs_not_ok.passed is True

    cs_regex_fail = evaluate_assertion(
        EvalAssertion(id="a4", type="regex", value="cert-in", case_sensitive=True),
        output=output,
        completion_tokens=7,
    )
    assert cs_regex_fail.passed is False

    bad_report = validate_eval_suite(
        name=" ",
        cases=[
            EvalTestCase(
                id="dup_case",
                name="Case A",
                assertions=[
                    EvalAssertion(id="a_dup", type="regex", value="[bad"),
                    EvalAssertion(id="a_dup", type="max_tokens", value="-5"),
                    EvalAssertion(id="a_sim", type="similarity_to_reference", threshold=0.5),
                ],
            ),
            EvalTestCase(id="dup_case", name="Case B", assertions=[]),
        ],
    )
    assert bad_report.valid is False
    severities = [i.severity for i in bad_report.issues]
    assert "error" in severities
    assert "warning" in severities
    assert any("Duplicate test case id" in i.message for i in bad_report.issues)
    assert any("Duplicate assertion id" in i.message for i in bad_report.issues)
    assert any("Invalid regex" in i.message for i in bad_report.issues)
    assert any("no reference output" in i.message for i in bad_report.issues)

    ok_report = validate_eval_suite(
        name="Clean Suite",
        cases=[
            EvalTestCase(
                id="c1",
                name="Timeframe",
                assertions=[EvalAssertion(id="a1", type="contains", value="6 hours")],
            )
        ],
    )
    assert ok_report.valid is True
    assert ok_report.issues == []


