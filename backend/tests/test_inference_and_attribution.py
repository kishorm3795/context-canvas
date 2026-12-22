from __future__ import annotations

import json
from contextlib import contextmanager
from typing import Any, Dict, List, Tuple

import httpx
from fastapi.testclient import TestClient

from app.main import app, build_sample_graph


def parse_sse_events(raw_text: str) -> List[Tuple[str, Dict[str, Any]]]:
    """Parse SSE text (`event: <name>\\ndata: <json>\\n\\n`) into (event_name, payload) tuples."""
    events: List[Tuple[str, Dict[str, Any]]] = []
    normalized = raw_text.replace("\r\n", "\n")
    for frame in normalized.split("\n\n"):
        if not frame.strip():
            continue
        event_name = "message"
        data_lines: List[str] = []
        for line in frame.split("\n"):
            if line.startswith("event:"):
                event_name = line[len("event:") :].strip()
            elif line.startswith("data:"):
                data_lines.append(line[len("data:") :].strip())
        if data_lines:
            payload = json.loads("\n".join(data_lines))
            events.append((event_name, payload))
    return events


@contextmanager
def configured_test_client(tmp_path, monkeypatch, transport: httpx.AsyncBaseTransport | None = None):
    """Isolate SQLite DB and inject an optional httpx.MockTransport onto app.state.ollama_client."""
    db_file = tmp_path / "test_phase3_loom.db"
    monkeypatch.setenv("LOOM_DB_PATH", str(db_file))
    monkeypatch.setenv("LOOM_MOCK_TOKEN_DELAY_MS", "0")

    if hasattr(app.state, "ledger"):
        delattr(app.state, "ledger")
    if hasattr(app.state, "ollama_client"):
        delattr(app.state, "ollama_client")

    injected_client: httpx.AsyncClient | None = None
    if transport is not None:
        injected_client = httpx.AsyncClient(
            transport=transport,
            base_url="http://127.0.0.1:11434",
        )
        app.state.ollama_client = injected_client

    try:
        with TestClient(app) as client:
            yield client
    finally:
        if hasattr(app.state, "ollama_client"):
            delattr(app.state, "ollama_client")
        if hasattr(app.state, "ledger"):
            delattr(app.state, "ledger")


def _sample_nodes_and_edges() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    snap = build_sample_graph().model_dump()
    return snap["nodes"], snap["edges"]


def test_health_reports_phase3_features(tmp_path, monkeypatch):
    with configured_test_client(tmp_path, monkeypatch) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "healthy"
        assert tuple(int(part) for part in body["version"].split(".")) >= (0, 3, 0)
        for feature in (
            "dag_compiler",
            "diff_fork",
            "sqlite_ledger",
            "ollama_streaming",
            "leave_one_out_attribution",
            "attention_heatmaps",
        ):
            assert feature in body["features"]


def test_inference_stream_live_ollama_mock(tmp_path, monkeypatch):
    captured_requests: List[Dict[str, Any]] = []

    async def ollama_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/generate"
        payload = json.loads(request.content.decode("utf-8"))
        captured_requests.append(payload)
        assert payload["stream"] is True
        ndjson = "\n".join(
            [
                json.dumps({"model": payload["model"], "response": "Entities ", "done": False}),
                json.dumps({"model": payload["model"], "response": "must report ", "done": False}),
                json.dumps({"model": payload["model"], "response": "within 6 hours.", "done": False}),
                json.dumps({"model": payload["model"], "response": "", "done": True}),
            ]
        ) + "\n"
        return httpx.Response(200, content=ndjson.encode("utf-8"))

    nodes, edges = _sample_nodes_and_edges()
    transport = httpx.MockTransport(ollama_handler)

    with configured_test_client(tmp_path, monkeypatch, transport=transport) as client:
        res = client.post(
            "/api/inference/stream",
            json={
                "workspace_id": "ws_01",
                "target_id": "node_llm_1",
                "nodes": nodes,
                "edges": edges,
                "max_context_limit": 8192,
            },
        )
        assert res.status_code == 200
        assert "text/event-stream" in res.headers["content-type"]

        events = parse_sse_events(res.text)
        assert events[0][0] == "start"
        assert events[-1][0] == "done"

        start_payload = events[0][1]
        assert start_payload["target_id"] == "node_llm_1"
        assert start_payload["model"] == "llama3.2:1b"
        assert start_payload["inference_mode"] == "ollama"
        assert start_payload["fallback_reason"] is None
        assert start_payload["total_context_tokens"] > 0
        assert "RBI Circular" in start_payload["assembled_prompt"]

        token_events = [payload for name, payload in events if name == "token"]
        assert len(token_events) == 3
        assert [t["index"] for t in token_events] == [0, 1, 2]
        assert all(t["inference_mode"] == "ollama" for t in token_events)

        done_payload = events[-1][1]
        assert done_payload["inference_mode"] == "ollama"
        assert done_payload["fallback_reason"] is None
        assert done_payload["output"] == "".join(t["token"] for t in token_events)
        assert done_payload["output"] == "Entities must report within 6 hours."

        metrics = done_payload["metrics"]
        assert metrics["ttft_ms"] is not None and metrics["ttft_ms"] >= 0
        assert metrics["tokens_per_sec"] is not None and metrics["tokens_per_sec"] > 0
        assert metrics["total_time_ms"] is not None and metrics["total_time_ms"] >= 0
        assert metrics["completion_tokens"] == 3
        assert metrics["inference_mode"] == "ollama"
        assert len(captured_requests) == 1


def test_inference_stream_fallback_on_connect_error_timeout_http500_and_ndjson_error(
    tmp_path, monkeypatch
):
    nodes, edges = _sample_nodes_and_edges()

    async def connect_error_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("Connection refused", request=request)

    async def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Ollama timed out", request=request)

    async def http_500_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "Ollama internal server error"})

    async def ndjson_error_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=(json.dumps({"error": "model 'llama3.2:1b' not found"}) + "\n").encode("utf-8"),
        )

    for label, handler in (
        ("connect_error", connect_error_handler),
        ("timeout", timeout_handler),
        ("http_500", http_500_handler),
        ("ndjson_error", ndjson_error_handler),
    ):
        transport = httpx.MockTransport(handler)
        with configured_test_client(tmp_path, monkeypatch, transport=transport) as client:
            res = client.post(
                "/api/inference/stream",
                json={
                    "workspace_id": "ws_01",
                    "target_id": "node_llm_1",
                    "nodes": nodes,
                    "edges": edges,
                    "max_context_limit": 8192,
                },
            )
            assert res.status_code == 200, f"{label} should return HTTP 200, got {res.status_code}"
            events = parse_sse_events(res.text)
            assert events[0][0] == "start", f"{label} missing start event"
            assert events[-1][0] == "done", f"{label} missing done event"

            start_payload = events[0][1]
            assert start_payload["inference_mode"] == "fallback"
            assert start_payload["fallback_reason"]

            token_events = [p for name, p in events if name == "token"]
            assert len(token_events) >= 1
            assert all(t["inference_mode"] == "fallback" for t in token_events)

            done_payload = events[-1][1]
            assert done_payload["inference_mode"] == "fallback"
            assert done_payload["fallback_reason"]
            assert done_payload["output"] == "".join(t["token"] for t in token_events)
            assert done_payload["metrics"]["inference_mode"] == "fallback"
            assert done_payload["metrics"]["ttft_ms"] is not None
            assert done_payload["metrics"]["total_time_ms"] is not None


def test_inference_stream_midstream_failure_preserves_tokens_and_falls_back(tmp_path, monkeypatch):
    class MidStreamBreak(httpx.AsyncByteStream):
        def __init__(self, request: httpx.Request) -> None:
            self._request = request

        async def __aiter__(self):
            yield (
                json.dumps({"model": "llama3.2:1b", "response": "Under ", "done": False}) + "\n"
            ).encode("utf-8")
            yield (
                json.dumps({"model": "llama3.2:1b", "response": "RBI ", "done": False}) + "\n"
            ).encode("utf-8")
            raise httpx.ReadError("Socket closed mid-stream", request=self._request)

    async def midstream_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, stream=MidStreamBreak(request))

    nodes, edges = _sample_nodes_and_edges()
    transport = httpx.MockTransport(midstream_handler)

    with configured_test_client(tmp_path, monkeypatch, transport=transport) as client:
        res = client.post(
            "/api/inference/stream",
            json={
                "workspace_id": "ws_01",
                "target_id": "node_llm_1",
                "nodes": nodes,
                "edges": edges,
            },
        )
        assert res.status_code == 200
        events = parse_sse_events(res.text)
        assert events[0][0] == "start"
        assert events[-1][0] == "done"

        token_events = [p for name, p in events if name == "token"]
        assert len(token_events) >= 2
        assert token_events[0]["token"] == "Under "
        assert token_events[1]["token"] == "RBI "

        done_payload = events[-1][1]
        assert done_payload["inference_mode"] == "fallback"
        assert done_payload["fallback_reason"]
        assert done_payload["output"] == "".join(t["token"] for t in token_events)
        assert done_payload["output"].startswith("Under RBI ")


def test_inference_stream_empty_prompt_400_and_all_muted_graph_200_fallback(tmp_path, monkeypatch):
    async def unreachable_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("Connection refused", request=request)

    nodes, edges = _sample_nodes_and_edges()
    all_muted_nodes = [
        {**n, "data": {**n["data"], "muted": True}} if n["type"] != "llm_runner" else n
        for n in nodes
    ]

    with configured_test_client(
        tmp_path, monkeypatch, transport=httpx.MockTransport(unreachable_handler)
    ) as client:
        empty_res = client.post(
            "/api/inference/stream",
            json={"workspace_id": "ws_01", "nodes": [], "edges": [], "prompt": "   "},
        )
        assert empty_res.status_code == 400

        muted_res = client.post(
            "/api/inference/stream",
            json={
                "workspace_id": "ws_01",
                "target_id": "node_llm_1",
                "nodes": all_muted_nodes,
                "edges": edges,
            },
        )
        assert muted_res.status_code == 200
        events = parse_sse_events(muted_res.text)
        assert events[0][0] == "start"
        assert events[-1][0] == "done"
        token_events = [p for name, p in events if name == "token"]
        done_payload = events[-1][1]
        assert done_payload["inference_mode"] == "fallback"
        assert done_payload["fallback_reason"]
        assert done_payload["output"] == "".join(t["token"] for t in token_events)


def _attribution_test_graph() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    nodes = [
        {
            "id": "sys_1",
            "type": "system",
            "position": {"x": 0, "y": 0},
            "data": {
                "title": "Compliance Persona",
                "content": "Cite specific reporting deadlines concisely.",
                "token_count": 8,
            },
        },
        {
            "id": "ctx_active",
            "type": "context_chunk",
            "position": {"x": 0, "y": 120},
            "data": {
                "title": "RBI Circular 4.2",
                "content": "Regulated entities must report cyber security incidents within 6 hours to CERT-In and RBI.",
                "token_count": 20,
                "muted": False,
                "weight": 0.9,
            },
        },
        {
            "id": "ctx_muted",
            "type": "context_chunk",
            "position": {"x": 0, "y": 240},
            "data": {
                "title": "Deprecated Draft",
                "content": "Outdated draft suggesting 72 hour window.",
                "token_count": 10,
                "muted": True,
                "weight": 0.5,
                "attribution_score": 0.99,
                "token_highlights": [{"token": "72", "score": 0.99}],
            },
        },
        {
            "id": "mem_1",
            "type": "memory_state",
            "position": {"x": 0, "y": 360},
            "data": {
                "title": "Scope Checkpoint",
                "content": "Audit scope covers Tier-1 scheduled commercial banks and CERT-In escalation.",
                "token_count": 14,
                "muted": False,
            },
        },
        {
            "id": "prompt_1",
            "type": "prompt_query",
            "position": {"x": 0, "y": 480},
            "data": {
                "title": "Reporting Query",
                "content": "Within how many hours must cyber security incidents be reported to CERT-In?",
                "token_count": 15,
            },
        },
        {
            "id": "ctx_disconnected",
            "type": "context_chunk",
            "position": {"x": 0, "y": 620},
            "data": {
                "title": "Unwired Chunk",
                "content": "Unconnected document should not enter attribution.",
                "token_count": 9,
                "muted": False,
            },
        },
        {
            "id": "llm_1",
            "type": "llm_runner",
            "position": {"x": 450, "y": 240},
            "data": {
                "title": "Primary Runner",
                "model": "llama3.2:1b",
                "temperature": 0.2,
                "max_context_limit": 8192,
            },
        },
        {
            "id": "diff_1",
            "type": "diff_fork",
            "position": {"x": 850, "y": 240},
            "data": {
                "title": "Branch Comparison",
                "branch_a_output": "A",
                "branch_b_output": "B",
            },
        },
    ]
    edges = [
        {"id": "e_sys", "source": "sys_1", "target": "llm_1", "type": "glowing"},
        {"id": "e_ctx_act", "source": "ctx_active", "target": "llm_1", "type": "glowing"},
        {"id": "e_ctx_mut", "source": "ctx_muted", "target": "llm_1", "type": "glowing"},
        {"id": "e_mem", "source": "mem_1", "target": "llm_1", "type": "glowing"},
        {"id": "e_prompt", "source": "prompt_1", "target": "llm_1", "type": "glowing"},
        {
            "id": "e_llm_diff",
            "source": "llm_1",
            "target": "diff_1",
            "targetHandle": "branch_a",
            "type": "glowing",
        },
    ]
    return nodes, edges


def test_attribution_leave_one_out_fallback_muted_and_token_spans(tmp_path, monkeypatch):
    async def unreachable_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("Connection refused", request=request)

    nodes, edges = _attribution_test_graph()
    content_by_id = {n["id"]: n["data"]["content"] for n in nodes if "content" in n["data"]}

    with configured_test_client(
        tmp_path, monkeypatch, transport=httpx.MockTransport(unreachable_handler)
    ) as client:
        res = client.post(
            "/api/attribution",
            json={
                "workspace_id": "ws_01",
                "target_id": "llm_1",
                "nodes": nodes,
                "edges": edges,
                "max_context_limit": 8192,
            },
        )
        assert res.status_code == 200
        body = res.json()

        assert body["target_id"] == "llm_1"
        assert body["inference_mode"] == "fallback"
        assert body["fallback_reason"]
        assert body["baseline_output"].strip() != ""

        node_attrs = body["node_attributions"]
        for active_id in ("sys_1", "ctx_active", "mem_1", "prompt_1"):
            assert active_id in node_attrs
            detail = node_attrs[active_id]
            assert detail["muted"] is False
            assert 0.0 <= detail["attribution_score"] <= 1.0
            assert 0.0 <= detail["raw_delta"] <= 1.0
            assert 0.0 <= detail["ablation_similarity"] <= 1.0

            # Exact token_attention span reconstruction invariant
            original_content = content_by_id[active_id]
            token_items = detail["token_attention"]
            assert len(token_items) > 0
            assert "".join(item["token"] for item in token_items) == original_content
            for item in token_items:
                assert 0.0 <= item["score"] <= 1.0
                assert original_content[item["start"] : item["end"]] == item["token"]

            highlights = detail["token_highlights"]
            assert len(highlights) <= 4
            assert all(h["score"] >= 0.25 for h in highlights)
            scores = [h["score"] for h in highlights]
            assert scores == sorted(scores, reverse=True)

        # Decisive active context chunk should have meaningful attribution
        assert node_attrs["ctx_active"]["attribution_score"] > 0.0
        # Normalized max across active nodes should be 1.0 if any raw_score > 0
        max_active = max(node_attrs[nid]["attribution_score"] for nid in ("sys_1", "ctx_active", "mem_1", "prompt_1"))
        assert max_active == 1.0

        # Muted node strictly excluded from ablation & zeroed
        assert "ctx_muted" in node_attrs
        muted_detail = node_attrs["ctx_muted"]
        assert muted_detail["muted"] is True
        assert muted_detail["attribution_score"] == 0.0
        assert muted_detail["raw_delta"] == 0.0
        assert muted_detail["ablation_similarity"] == 1.0
        assert muted_detail["token_attention"] == []
        assert muted_detail["token_highlights"] == []

        # diff_fork sink and disconnected node excluded
        assert "diff_1" not in node_attrs
        assert "ctx_disconnected" not in node_attrs

        # Edge attribution assertions
        edge_attrs = body["edge_attributions"]
        assert edge_attrs["e_ctx_mut"] == 0.0
        assert edge_attrs["e_ctx_act"] == node_attrs["ctx_active"]["attribution_score"]
        assert edge_attrs["e_sys"] == node_attrs["sys_1"]["attribution_score"]
        assert edge_attrs["e_mem"] == node_attrs["mem_1"]["attribution_score"]
        assert edge_attrs["e_prompt"] == node_attrs["prompt_1"]["attribution_score"]
        assert "e_llm_diff" not in edge_attrs
        for score in edge_attrs.values():
            assert 0.0 <= score <= 1.0


def test_attribution_live_ollama_mock(tmp_path, monkeypatch):
    async def ollama_handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode("utf-8"))
        prompt = payload["prompt"]
        if "6 hours" in prompt:
            answer = "Entities must report cyber security incidents to CERT-In and RBI within 6 hours."
        else:
            answer = "No specific reporting timeframe was provided in the remaining context."
        ndjson = (
            json.dumps({"model": payload["model"], "response": answer, "done": False})
            + "\n"
            + json.dumps({"model": payload["model"], "response": "", "done": True})
            + "\n"
        )
        return httpx.Response(200, content=ndjson.encode("utf-8"))

    nodes, edges = _attribution_test_graph()
    with configured_test_client(
        tmp_path, monkeypatch, transport=httpx.MockTransport(ollama_handler)
    ) as client:
        res = client.post(
            "/api/attribution",
            json={
                "workspace_id": "ws_01",
                "target_id": "llm_1",
                "nodes": nodes,
                "edges": edges,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["inference_mode"] == "ollama"
        assert body["fallback_reason"] is None
        assert body["node_attributions"]["ctx_active"]["attribution_score"] > 0.0
        assert body["node_attributions"]["ctx_muted"]["attribution_score"] == 0.0
        assert body["edge_attributions"]["e_ctx_mut"] == 0.0


def test_attribution_empty_active_inputs_and_invalid_target(tmp_path, monkeypatch):
    async def unreachable_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("Connection refused", request=request)

    nodes, edges = _attribution_test_graph()
    all_muted_nodes = [
        {**n, "data": {**n["data"], "muted": True}}
        if n["type"] in ("system", "context_chunk", "memory_state", "prompt_query")
        else n
        for n in nodes
    ]

    with configured_test_client(
        tmp_path, monkeypatch, transport=httpx.MockTransport(unreachable_handler)
    ) as client:
        res = client.post(
            "/api/attribution",
            json={
                "workspace_id": "ws_01",
                "target_id": "llm_1",
                "nodes": all_muted_nodes,
                "edges": edges,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["inference_mode"] == "fallback"
        assert body["fallback_reason"]
        for nid in ("sys_1", "ctx_active", "ctx_muted", "mem_1", "prompt_1"):
            assert body["node_attributions"][nid]["attribution_score"] == 0.0
            assert body["node_attributions"][nid]["token_attention"] == []
        for eid in ("e_sys", "e_ctx_act", "e_ctx_mut", "e_mem", "e_prompt"):
            assert body["edge_attributions"][eid] == 0.0

        bad_target = client.post(
            "/api/attribution",
            json={
                "workspace_id": "ws_01",
                "target_id": "ctx_active",
                "nodes": nodes,
                "edges": edges,
            },
        )
        assert bad_target.status_code == 400
