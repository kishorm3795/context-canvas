from fastapi.testclient import TestClient

from app.main import app


def test_timeline_lineage_and_branch_lifecycle(tmp_path, monkeypatch):
    db_file = tmp_path / "test_phase4.db"
    monkeypatch.setenv("LOOM_DB_PATH", str(db_file))
    if hasattr(app.state, "ledger"):
        delattr(app.state, "ledger")

    with TestClient(app) as client:
        # Health check reports Phase 4+ version & features
        health = client.get("/api/health")
        assert health.status_code == 200
        health_body = health.json()
        assert tuple(int(part) for part in health_body["version"].split(".")) >= (0, 4, 0)
        assert "time_travel_scrubber" in health_body["features"]
        assert "branch_lineage" in health_body["features"]

        # Seed baseline snapshot
        seed_snap = client.get("/api/snapshots/snap_004").json()

        # Commit second snapshot on main with Phase 3 attribution metadata preserved
        extra_nodes = [
            {
                **n,
                "data": {
                    **n["data"],
                    "token_attention": [{"token": "within", "score": 0.91, "start": 57, "end": 63}],
                }
                if n["id"] == "node_ctx_1"
                else (
                    {**n["data"], "inference_mode": "fallback", "fallback_reason": "test"}
                    if n["id"] == "node_llm_1"
                    else n["data"]
                ),
            }
            for n in seed_snap["nodes"]
        ] + [
            {
                "id": "node_mem_p4",
                "type": "memory_state",
                "position": {"x": 80, "y": 400},
                "data": {
                    "title": "Audit Scope",
                    "content": "Applies to Tier-1 commercial banks.",
                    "token_count": 10,
                    "muted": False,
                },
            }
        ]
        extra_edges = seed_snap["edges"] + [
            {"id": "e_mem_p4", "source": "node_mem_p4", "target": "node_llm_1", "type": "glowing"}
        ]

        main_2 = client.post(
            "/api/snapshots",
            json={
                "workspace_id": "ws_01",
                "parent_id": "snap_004",
                "branch_name": "main",
                "label": "Add Memory",
                "commit_message": "Add Tier-1 audit scope memory",
                "nodes": extra_nodes,
                "edges": extra_edges,
            },
        )
        assert main_2.status_code == 200
        main_2_id = main_2.json()["snapshot_id"]

        # Fork branch from snap_004 (making snap_004 a fork point!)
        fork_a = client.post(
            "/api/snapshots/snap_004/fork",
            json={"branch_name": "exp/concise", "commit_message": "Explore concise context"},
        )
        assert fork_a.status_code == 200
        fork_a_id = fork_a.json()["snapshot_id"]

        # Save a follow-up commit on exp/concise (muting node_ctx_1)
        muted_nodes = [
            {
                **n,
                "data": {**n["data"], "muted": True} if n["id"] == "node_ctx_1" else n["data"],
            }
            for n in seed_snap["nodes"]
        ]
        fork_a2 = client.post(
            "/api/snapshots",
            json={
                "workspace_id": "ws_01",
                "parent_id": fork_a_id,
                "branch_name": "exp/concise",
                "label": "Mute RBI",
                "commit_message": "Mute RBI circular to measure drop",
                "nodes": muted_nodes,
                "edges": seed_snap["edges"],
            },
        )
        assert fork_a2.status_code == 200
        fork_a2_id = fork_a2.json()["snapshot_id"]

        # Timeline returns oldest -> newest with accurate lanes, depths, deltas & fork flags
        tl_res = client.get("/api/snapshots/timeline", params={"workspace_id": "ws_01"})
        assert tl_res.status_code == 200
        tl = tl_res.json()
        assert tl["workspace_id"] == "ws_01"
        assert tl["active_branch"] == "exp/concise"

        ids = [entry["snapshot_id"] for entry in tl["timeline"]]
        assert ids == ["snap_004", main_2_id, fork_a_id, fork_a2_id]
        assert [entry["index"] for entry in tl["timeline"]] == [0, 1, 2, 3]

        by_id = {e["snapshot_id"]: e for e in tl["timeline"]}
        assert by_id["snap_004"]["lane"] == 0
        assert by_id["snap_004"]["depth"] == 0
        assert by_id["snap_004"]["is_fork_point"] is True
        assert by_id["snap_004"]["is_branch_head"] is False
        assert set(by_id["snap_004"]["children_ids"]) == {main_2_id, fork_a_id}

        assert by_id[main_2_id]["lane"] == 0
        assert by_id[main_2_id]["depth"] == 1
        assert by_id[main_2_id]["token_delta_from_parent"] == 10
        assert by_id[main_2_id]["is_branch_head"] is True

        assert by_id[fork_a_id]["lane"] == 1
        assert by_id[fork_a_id]["depth"] == 1
        assert by_id[fork_a_id]["token_delta_from_parent"] == 0
        assert by_id[fork_a_id]["is_branch_head"] is False

        assert by_id[fork_a2_id]["lane"] == 1
        assert by_id[fork_a2_id]["depth"] == 2
        assert by_id[fork_a2_id]["token_delta_from_parent"] == -48
        assert by_id[fork_a2_id]["is_branch_head"] is True

        # Branch summaries
        branch_map = {b["branch_name"]: b for b in tl["branches"]}
        assert set(branch_map.keys()) == {"main", "exp/concise"}
        assert branch_map["main"]["head_snapshot_id"] == main_2_id
        assert branch_map["main"]["snapshot_count"] == 2
        assert branch_map["main"]["is_active"] is False
        assert branch_map["exp/concise"]["head_snapshot_id"] == fork_a2_id
        assert branch_map["exp/concise"]["is_active"] is True

        # Filtered timeline re-indexes cleanly while keeping lane & fork metadata
        filtered = client.get(
            "/api/snapshots/timeline",
            params={"workspace_id": "ws_01", "branch_name": "exp/concise"},
        ).json()
        assert [e["index"] for e in filtered["timeline"]] == [0, 1]
        assert [e["snapshot_id"] for e in filtered["timeline"]] == [fork_a_id, fork_a2_id]
        assert filtered["timeline"][0]["lane"] == 1
        assert len(filtered["branches"]) == 2

        # Phase 3 metadata preserved in snapshot payload
        fetched_main_2 = client.get(f"/api/snapshots/{main_2_id}").json()
        ctx_node = next(n for n in fetched_main_2["nodes"] if n["id"] == "node_ctx_1")
        llm_node = next(n for n in fetched_main_2["nodes"] if n["id"] == "node_llm_1")
        assert ctx_node["data"]["token_attention"][0]["token"] == "within"
        assert llm_node["data"]["inference_mode"] == "fallback"

        # Checkout main branch returns head snapshot & updates active_branch
        co_res = client.post(
            "/api/branches/checkout",
            json={"workspace_id": "ws_01", "branch_name": "main"},
        )
        assert co_res.status_code == 200
        assert co_res.json()["snapshot_id"] == main_2_id

        assert (
            client.post(
                "/api/branches/checkout",
                json={"workspace_id": "ws_01", "branch_name": "missing"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                "/api/branches/checkout",
                json={"workspace_id": "ws_01", "branch_name": "   "},
            ).status_code
            == 400
        )

        # Rename branch validation + happy path (including active_branch update)
        assert (
            client.post(
                "/api/branches/rename",
                json={"workspace_id": "ws_01", "old_name": "main", "new_name": "trunk"},
            ).status_code
            == 400
        )
        assert (
            client.post(
                "/api/branches/rename",
                json={"workspace_id": "ws_01", "old_name": "nope", "new_name": "renamed"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                "/api/branches/rename",
                json={"workspace_id": "ws_01", "old_name": "exp/concise", "new_name": "main"},
            ).status_code
            == 409
        )
        # Switch to exp/concise then rename it to verify active_branch follows
        client.post("/api/branches/checkout", json={"workspace_id": "ws_01", "branch_name": "exp/concise"})
        renamed = client.post(
            "/api/branches/rename",
            json={"workspace_id": "ws_01", "old_name": "exp/concise", "new_name": "exp/muted-rbi"},
        )
        assert renamed.status_code == 200
        assert renamed.json()["updated_count"] == 2
        tl_after_rename = client.get("/api/snapshots/timeline", params={"workspace_id": "ws_01"}).json()
        assert tl_after_rename["active_branch"] == "exp/muted-rbi"
        assert {b["branch_name"] for b in tl_after_rename["branches"]} == {"main", "exp/muted-rbi"}

        # Self-rename is a safe no-op
        noop = client.post(
            "/api/branches/rename",
            json={"workspace_id": "ws_01", "old_name": "exp/muted-rbi", "new_name": "exp/muted-rbi"},
        )
        assert noop.status_code == 200
        assert noop.json()["updated_count"] == 0

        # Deleting intermediate snapshot does not break timeline calculation
        assert client.delete(f"/api/snapshots/{fork_a_id}").status_code == 200
        tl_orphan = client.get("/api/snapshots/timeline", params={"workspace_id": "ws_01"}).json()
        orphan_entry = next(e for e in tl_orphan["timeline"] if e["snapshot_id"] == fork_a2_id)
        assert orphan_entry["token_delta_from_parent"] == 0
        assert orphan_entry["depth"] == 0

        # Delete branch protections + active_branch fallback to main
        assert (
            client.delete("/api/branches", params={"workspace_id": "ws_01", "branch_name": "main"}).status_code
            == 400
        )
        assert (
            client.delete("/api/branches", params={"workspace_id": "ws_01", "branch_name": "ghost"}).status_code
            == 404
        )
        del_branch = client.delete(
            "/api/branches",
            params={"workspace_id": "ws_01", "branch_name": "exp/muted-rbi"},
        )
        assert del_branch.status_code == 200
        del_body = del_branch.json()
        assert del_body["deleted"] is True
        assert del_body["deleted_count"] == 1
        assert del_body["active_branch"] == "main"

        tl_final = client.get("/api/snapshots/timeline", params={"workspace_id": "ws_01"}).json()
        assert [b["branch_name"] for b in tl_final["branches"]] == ["main"]
        assert tl_final["active_branch"] == "main"
