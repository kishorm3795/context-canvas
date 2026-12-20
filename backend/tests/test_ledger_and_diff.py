from fastapi.testclient import TestClient

from app.diff_engine import compute_text_diff
from app.main import app


def test_compute_text_diff_edge_cases_and_hunks():
    empty_diff = compute_text_diff("", "")
    assert empty_diff.semantic_similarity == 1.0
    assert empty_diff.token_delta == 0

    one_empty = compute_text_diff("RBI mandates reporting within 6 hours.", "")
    assert one_empty.semantic_similarity == 0.0
    assert one_empty.token_delta < 0

    same = compute_text_diff("Report within 6 hours.", "Report within 6 hours.")
    assert same.semantic_similarity == 1.0
    assert [h.type for h in same.hunks] == ["equal"]

    changed = compute_text_diff(
        "Report cyber incidents within 6 hours to CERT-In.",
        "Report cyber incidents within 24 hours to CERT-In and RBI.",
    )
    assert 0.4 < changed.semantic_similarity < 0.99
    assert any(h.type == "delete" and "6" in h.text for h in changed.hunks)
    assert any(h.type == "insert" and "24" in h.text for h in changed.hunks)
    assert "6" in changed.removed_terms
    assert "24" in changed.added_terms

    line_diff = compute_text_diff("Line 1\nLine 2\n", "Line 1\nLine 3\n", mode="line")
    assert any(h.type == "delete" and "Line 2" in h.text for h in line_diff.hunks)
    assert any(h.type == "insert" and "Line 3" in h.text for h in line_diff.hunks)


def test_sqlite_ledger_and_diff_api(tmp_path, monkeypatch):
    db_file = tmp_path / "test_loom.db"
    monkeypatch.setenv("LOOM_DB_PATH", str(db_file))
    # Reset app state ledger so lifespan initializes with tmp db
    if hasattr(app.state, "ledger"):
        delattr(app.state, "ledger")

    with TestClient(app) as client:
        # Health check
        health = client.get("/api/health")
        assert health.status_code == 200
        assert "sqlite_ledger" in health.json()["features"]

        # Seeded snapshot present on startup
        listed = client.get("/api/snapshots", params={"workspace_id": "ws_01"})
        assert listed.status_code == 200
        list_body = listed.json()
        assert len(list_body["snapshots"]) == 1
        assert list_body["snapshots"][0]["snapshot_id"] == "snap_004"
        assert "main" in list_body["branches"]

        # Fetch seed snapshot and modify/save new snapshot
        seed_snap = client.get("/api/snapshots/snap_004").json()
        mutated_nodes = seed_snap["nodes"] + [
            {
                "id": "node_diff_1",
                "type": "diff_fork",
                "position": {"x": 920, "y": 280},
                "data": {
                    "title": "6h vs 24h Diff",
                    "branch_a_output": "Report within 6 hours.",
                    "branch_b_output": "Report within 24 hours.",
                },
            }
        ]
        mutated_edges = seed_snap["edges"] + [
            {
                "id": "e_llm_diff",
                "source": "node_llm_1",
                "target": "node_diff_1",
                "targetHandle": "branch_a",
                "type": "glowing",
            }
        ]

        saved = client.post(
            "/api/snapshots",
            json={
                "workspace_id": "ws_01",
                "parent_id": "snap_004",
                "branch_name": "main",
                "label": "Added Diff Node",
                "commit_message": "Wire DiffFork node to runner",
                "nodes": mutated_nodes,
                "edges": mutated_edges,
            },
        )
        assert saved.status_code == 200
        saved_body = saved.json()
        saved_id = saved_body["snapshot_id"]
        assert saved_body["parent_id"] == "snap_004"
        assert saved_body["edges"][-1]["targetHandle"] == "branch_a"

        # Fork branch from saved snapshot
        forked = client.post(
            f"/api/snapshots/{saved_id}/fork",
            json={"branch_name": "experiment/mute-rbi", "commit_message": "Test muted context"},
        )
        assert forked.status_code == 200
        forked_body = forked.json()
        assert forked_body["parent_id"] == saved_id
        assert forked_body["branch_name"] == "experiment/mute-rbi"

        # Filter snapshots by branch
        branch_list = client.get(
            "/api/snapshots",
            params={"workspace_id": "ws_01", "branch_name": "experiment/mute-rbi"},
        ).json()
        assert len(branch_list["snapshots"]) == 1
        assert "experiment/mute-rbi" in branch_list["branches"]

        # Snapshot diff against live mutated canvas (e.g. mute node_ctx_1)
        live_nodes = [
            {
                **n,
                "data": {**n["data"], "muted": True} if n["id"] == "node_ctx_1" else n["data"],
            }
            for n in mutated_nodes
        ]
        snap_diff = client.post(
            "/api/snapshots/diff",
            json={
                "base_snapshot_id": "snap_004",
                "target_nodes": live_nodes,
                "target_edges": mutated_edges,
            },
        )
        assert snap_diff.status_code == 200
        diff_body = snap_diff.json()
        assert diff_body["token_delta"] == -48
        assert len(diff_body["added_nodes"]) == 1
        assert diff_body["added_nodes"][0]["node_id"] == "node_diff_1"
        assert any(m["node_id"] == "node_ctx_1" and m["status"] == "muted_changed" for m in diff_body["modified_nodes"])

        # Text diff endpoint
        text_diff = client.post(
            "/api/diff",
            json={
                "branch_a_text": "Must report within 6 hours.",
                "branch_b_text": "Must report within 24 hours.",
                "mode": "word",
            },
        )
        assert text_diff.status_code == 200
        assert 0.5 < text_diff.json()["semantic_similarity"] < 0.99

        # Delete forked snapshot
        deleted = client.delete(f"/api/snapshots/{forked_body['snapshot_id']}")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True

        missing = client.get(f"/api/snapshots/{forked_body['snapshot_id']}")
        assert missing.status_code == 404

        # Verify HTTP /api/compile with memory_state, diff_fork, and branch_compilations
        compile_res = client.post(
            "/api/compile",
            json={
                "workspace_id": "ws_01",
                "max_context_limit": 8192,
                "nodes": [
                    *seed_snap["nodes"],
                    {
                        "id": "node_mem_1",
                        "type": "memory_state",
                        "position": {"x": 80, "y": 400},
                        "data": {"title": "Tier-1 Fact", "content": "Applies to Tier-1 banks.", "token_count": 7},
                    },
                    {
                        "id": "node_diff_http",
                        "type": "diff_fork",
                        "position": {"x": 920, "y": 280},
                        "data": {"title": "Ignored Diff Sink", "branch_a_output": "A", "branch_b_output": "B"},
                    },
                ],
                "edges": [
                    *seed_snap["edges"],
                    {"id": "e_mem_llm", "source": "node_mem_1", "target": "node_llm_1"},
                    {"id": "e_llm_diff", "source": "node_llm_1", "target": "node_diff_http", "targetHandle": "branch_a"},
                ],
            },
        )
        assert compile_res.status_code == 200
        compile_body = compile_res.json()
        assert "Ignored Diff Sink" not in compile_body["assembled_prompt"]
        assert "MEMORY STATE" in compile_body["assembled_prompt"]
        assert "node_llm_1" in compile_body["branch_compilations"]
        assert compile_body["branch_compilations"]["node_llm_1"]["total_context_tokens"] == 98 + 7
