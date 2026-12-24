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


def test_eval_suite_crud_and_health(tmp_path, monkeypatch):
    def fail_ollama(request: httpx.Request):
        raise httpx.ConnectError("offline")

    _reset_app_state(monkeypatch, tmp_path / "eval_crud.db", ollama_handler=fail_ollama)

    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        h = health.json()
        assert tuple(int(part) for part in h["version"].split(".")) >= (0, 5, 0)
        assert "eval_suite" in h["features"]
        assert "regression_matrix" in h["features"]

        # Seeded baseline suite is present immediately
        listing = client.get("/api/evals/suites", params={"workspace_id": "ws_01"})
        assert listing.status_code == 200
        suites = listing.json()["suites"]
        assert any(s["suite_id"] == "suite_rbi_baseline" for s in suites)

        # Create custom suite
        created = client.post(
            "/api/evals/suites",
            json={
                "workspace_id": "ws_01",
                "name": "JSON Formatting Suite",
                "description": "Validates structured compliance output",
                "cases": [
                    {
                        "id": "case_json",
                        "name": "Structured JSON check",
                        "prompt_override": "Return JSON with timeframe.",
                        "assertions": [
                            {"id": "a_json", "type": "json_valid", "label": "Valid JSON", "weight": 1.0}
                        ],
                    }
                ],
            },
        )
        assert created.status_code == 200
        suite_id = created.json()["suite_id"]

        # Update suite
        updated = client.put(
            f"/api/evals/suites/{suite_id}",
            json={"name": "JSON Formatting Suite v2"},
        )
        assert updated.status_code == 200
        assert updated.json()["name"] == "JSON Formatting Suite v2"

        # Fetch updated suite
        fetched = client.get(f"/api/evals/suites/{suite_id}")
        assert fetched.status_code == 200
        assert fetched.json()["name"] == "JSON Formatting Suite v2"

        # Delete suite
        deleted = client.delete(f"/api/evals/suites/{suite_id}")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True
        assert client.get(f"/api/evals/suites/{suite_id}").status_code == 404


def test_eval_matrix_run_regression_and_ollama_mode(tmp_path, monkeypatch):
    def fail_ollama(request: httpx.Request):
        raise httpx.ConnectError("offline")

    _reset_app_state(monkeypatch, tmp_path / "eval_matrix.db", ollama_handler=fail_ollama)

    with TestClient(app) as client:
        seed_snap = client.get("/api/snapshots/snap_004").json()

        # Create a regressed branch where RBI Circular §4.2 is muted
        muted_nodes = [
            {
                **n,
                "data": {**n["data"], "muted": True} if n["id"] == "node_ctx_1" else n["data"],
            }
            for n in seed_snap["nodes"]
        ]
        muted_snap = client.post(
            "/api/snapshots",
            json={
                "workspace_id": "ws_01",
                "parent_id": "snap_004",
                "branch_name": "exp/muted-rbi",
                "label": "Muted RBI",
                "commit_message": "Mute RBI circular chunk",
                "nodes": muted_nodes,
                "edges": seed_snap["edges"],
            },
        )
        assert muted_snap.status_code == 200

        # Run matrix across live_canvas + snapshot + branch_head (fallback mode)
        run_res = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": "suite_rbi_baseline",
                "live_nodes": seed_snap["nodes"],
                "live_edges": seed_snap["edges"],
                "targets": [
                    {"id": "t_live", "kind": "live_canvas", "label": "Live Canvas"},
                    {"id": "t_main", "kind": "snapshot", "label": "snap_004", "snapshot_id": "snap_004"},
                    {"id": "t_muted", "kind": "branch_head", "label": "exp/muted-rbi", "branch_name": "exp/muted-rbi"},
                ],
            },
        )
        assert run_res.status_code == 200
        run_data = run_res.json()
        assert run_data["inference_mode"] == "fallback"
        assert run_data["total_cells"] == 9  # 3 cases x 3 targets
        assert len(run_data["target_summaries"]) == 3

        summaries_by_id = {s["target_id"]: s for s in run_data["target_summaries"]}
        assert summaries_by_id["t_main"]["avg_score"] > summaries_by_id["t_muted"]["avg_score"]
        assert summaries_by_id["t_main"]["passed_count"] >= summaries_by_id["t_muted"]["passed_count"]

        # Compare single-target baseline run (main) vs candidate run (muted branch)
        base_run = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": "suite_rbi_baseline",
                "targets": [
                    {"id": "t_main", "kind": "snapshot", "label": "main", "snapshot_id": "snap_004"}
                ],
            },
        ).json()
        cand_run = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": "suite_rbi_baseline",
                "targets": [
                    {"id": "t_muted", "kind": "branch_head", "label": "exp/muted-rbi", "branch_name": "exp/muted-rbi"}
                ],
            },
        ).json()

        cmp_res = client.post(
            "/api/evals/compare",
            json={
                "baseline_run_id": base_run["run_id"],
                "candidate_run_id": cand_run["run_id"],
            },
        )
        assert cmp_res.status_code == 200
        cmp_data = cmp_res.json()
        assert cmp_data["regressed_count"] >= 1
        assert cmp_data["score_delta"] < 0
        assert any(item["status"] == "regressed" for item in cmp_data["items"])

        # Runs are persisted and deletable
        runs_list = client.get("/api/evals/runs", params={"workspace_id": "ws_01"})
        assert runs_list.status_code == 200
        assert len(runs_list.json()["runs"]) == 3

        assert client.delete(f"/api/evals/runs/{cand_run['run_id']}").status_code == 200
        assert client.get(f"/api/evals/runs/{cand_run['run_id']}").status_code == 404

        # Validation errors return clean 4xx responses
        bad_snap = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": "suite_rbi_baseline",
                "targets": [{"id": "bad", "kind": "snapshot", "label": "missing", "snapshot_id": "does_not_exist"}],
            },
        )
        assert bad_snap.status_code == 404

    # Live Ollama mock path records inference_mode == "ollama"
    def ok_ollama(request: httpx.Request):
        body = json.loads(request.content.decode("utf-8"))
        assert body["stream"] is False
        return httpx.Response(
            200,
            json={
                "response": (
                    "Per RBI Circular §4.2, entities must report cyber security incidents "
                    "to CERT-In and RBI within 6 hours of detection."
                ),
                "done": True,
            },
        )

    _reset_app_state(monkeypatch, tmp_path / "eval_ollama.db", ollama_handler=ok_ollama)
    with TestClient(app) as client:
        ollama_run = client.post(
            "/api/evals/run",
            json={
                "workspace_id": "ws_01",
                "suite_id": "suite_rbi_baseline",
                "targets": [
                    {"id": "t_snap", "kind": "snapshot", "label": "snap_004", "snapshot_id": "snap_004"}
                ],
            },
        )
        assert ollama_run.status_code == 200
        data = ollama_run.json()
        assert data["inference_mode"] == "ollama"
        assert data["passed_count"] == 3
        assert data["overall_pass_rate"] == 1.0
