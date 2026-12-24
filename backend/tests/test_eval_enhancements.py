import csv
import io

import httpx
from fastapi.testclient import TestClient

from app.eval_engine import (
    evaluate_assertion,
    render_eval_run_csv,
    render_eval_run_markdown,
    validate_eval_suite,
)
from app.main import app
from app.schemas import EvalAssertion, EvalCaseResult, EvalRun, EvalTarget, EvalTestCase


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


def test_suite_duplicate_validate_stats_and_pagination(tmp_path, monkeypatch):
    _setup_offline_app(monkeypatch, tmp_path / "eval_enhancements_stats.db")

    with TestClient(app) as client:
        # Validate endpoint returns warnings/errors without mutating DB
        val_res = client.post(
            "/api/evals/suites/validate",
            json={
                "name": "Draft Suite",
                "cases": [
                    {
                        "id": "c1",
                        "name": "Broken Regex",
                        "assertions": [{"id": "a1", "type": "regex", "value": "(unclosed"}],
                    }
                ],
            },
        )
        assert val_res.status_code == 200
        assert val_res.json()["valid"] is False

        # Duplicate baseline suite
        dup_res = client.post(
            "/api/evals/suites/suite_rbi_baseline/duplicate",
            json={"new_name": "RBI Baseline Clone"},
        )
        assert dup_res.status_code == 200
        cloned = dup_res.json()
        assert cloned["suite_id"] != "suite_rbi_baseline"
        assert cloned["name"] == "RBI Baseline Clone"
        assert len(cloned["cases"]) == 3

        assert client.post(
            "/api/evals/suites/missing/duplicate",
            json={},
        ).status_code == 404

        seed = client.get("/api/snapshots/snap_004").json()
        muted_nodes = [
            {**n, "data": {**n["data"], "muted": True} if n["id"] == "node_ctx_1" else n["data"]}
            for n in seed["nodes"]
        ]
        client.post(
            "/api/snapshots",
            json={
                "workspace_id": "ws_01",
                "parent_id": "snap_004",
                "branch_name": "exp/muted",
                "label": "Muted",
                "nodes": muted_nodes,
                "edges": seed["edges"],
            },
        )

        # Create 2 runs: main (passing) and muted (failing key checks)
        r1 = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": cloned["suite_id"],
                "targets": [{"id": "t_main", "kind": "snapshot", "label": "main", "snapshot_id": "snap_004"}],
            },
        ).json()
        r2 = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": cloned["suite_id"],
                "targets": [{"id": "t_muted", "kind": "branch_head", "label": "exp/muted", "branch_name": "exp/muted"}],
            },
        ).json()
        assert r1["run_id"] != r2["run_id"]

        # Pagination reports total_count and respects limit/offset
        page1 = client.get(
            "/api/evals/runs",
            params={"workspace_id": "ws_01", "suite_id": cloned["suite_id"], "limit": 1, "offset": 0},
        ).json()
        page2 = client.get(
            "/api/evals/runs",
            params={"workspace_id": "ws_01", "suite_id": cloned["suite_id"], "limit": 1, "offset": 1},
        ).json()
        assert page1["total_count"] == 2
        assert page1["limit"] == 1
        assert len(page1["runs"]) == 1
        assert len(page2["runs"]) == 1
        assert page1["runs"][0]["run_id"] != page2["runs"][0]["run_id"]

        # Stats detects flaky cases between passing main run and failing muted run
        stats_res = client.get(f"/api/evals/suites/{cloned['suite_id']}/stats")
        assert stats_res.status_code == 200
        stats = stats_res.json()
        assert stats["total_runs"] == 2
        assert any(c["is_flaky"] for c in stats["case_summaries"])
        assert len(stats["assertion_stats"]) > 0


def test_eval_export_csv_markdown_and_regression_gate(tmp_path, monkeypatch):
    _setup_offline_app(monkeypatch, tmp_path / "eval_enhancements_export.db")

    with TestClient(app) as client:
        seed = client.get("/api/snapshots/snap_004").json()
        muted_nodes = [
            {**n, "data": {**n["data"], "muted": True} if n["id"] == "node_ctx_1" else n["data"]}
            for n in seed["nodes"]
        ]
        client.post(
            "/api/snapshots",
            json={
                "workspace_id": "ws_01",
                "parent_id": "snap_004",
                "branch_name": "exp/muted",
                "label": "Muted",
                "nodes": muted_nodes,
                "edges": seed["edges"],
            },
        )

        base_run = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": "suite_rbi_baseline",
                "targets": [{"id": "t_main", "kind": "snapshot", "label": "main", "snapshot_id": "snap_004"}],
            },
        ).json()
        cand_run = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": "suite_rbi_baseline",
                "targets": [{"id": "t_muted", "kind": "branch_head", "label": "exp/muted", "branch_name": "exp/muted"}],
            },
        ).json()

        # CSV export parses cleanly via csv.reader
        csv_res = client.get(f"/api/evals/runs/{base_run['run_id']}/export", params={"format": "csv"})
        assert csv_res.status_code == 200
        assert "text/csv" in csv_res.headers["content-type"]
        rows = list(csv.DictReader(io.StringIO(csv_res.text)))
        assert len(rows) == 3
        assert rows[0]["run_id"] == base_run["run_id"]

        # Markdown export includes matrix header
        md_res = client.get(
            f"/api/evals/runs/{base_run['run_id']}/export",
            params={"format": "markdown"},
        )
        assert md_res.status_code == 200
        assert "# Loom Eval Report" in md_res.text
        assert "## Matrix" in md_res.text

        # Unsupported format returns 400
        bad_fmt = client.get(
            f"/api/evals/runs/{base_run['run_id']}/export",
            params={"format": "xml"},
        )
        assert bad_fmt.status_code == 400

        # Regression gate fails when candidate regresses below thresholds
        gate_fail = client.post(
            "/api/evals/compare/gate",
            json={
                "baseline_run_id": base_run["run_id"],
                "candidate_run_id": cand_run["run_id"],
                "max_regressed": 0,
                "min_pass_rate": 0.9,
                "min_avg_score": 0.9,
            },
        )
        assert gate_fail.status_code == 200
        gf = gate_fail.json()
        assert gf["passed"] is False
        assert len(gf["reasons"]) >= 2

        # Regression gate passes against itself with generous limits
        gate_pass = client.post(
            "/api/evals/compare/gate",
            json={
                "baseline_run_id": base_run["run_id"],
                "candidate_run_id": base_run["run_id"],
                "max_regressed": 0,
                "min_pass_rate": 0.0,
                "min_avg_score": 0.0,
            },
        )
        assert gate_pass.status_code == 200
        assert gate_pass.json()["passed"] is True
        assert gate_pass.json()["reasons"] == []


def test_export_hardening_csv_and_markdown():
    run = EvalRun(
        run_id="run_sec",
        workspace_id="ws_01",
        suite_id="suite_sec",
        suite_name="Export Hardening",
        targets=[EvalTarget(id="t1", kind="live_canvas", label="main | v1")],
        target_summaries=[],
        results=[
            EvalCaseResult(
                case_id="c1",
                case_name="Pipe | Name\nLine2",
                target_id="t1",
                target_label="main | v1",
                assembled_prompt="p",
                output="  =SUM(A1:A2)",
                inference_mode="fallback",
                total_context_tokens=10,
                completion_tokens=4,
                latency_ms=1.0,
                passed=True,
                score=1.0,
            )
        ],
        overall_pass_rate=1.0,
        overall_avg_score=1.0,
        passed_count=1,
        failed_count=0,
        total_cells=1,
        inference_mode="fallback",
        created_at="2026-12-24T12:00:00Z",
    )

    csv_rows = list(csv.DictReader(io.StringIO(render_eval_run_csv(run))))
    assert csv_rows[0]["output"] == "'  =SUM(A1:A2)"

    md = render_eval_run_markdown(run)
    assert "| Test Case | main \\| v1 |" in md
    assert "| Pipe \\| Name Line2 |" in md
