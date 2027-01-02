import json
import math

import httpx
from fastapi.testclient import TestClient

from app.main import app
from app.radix_cache import RadixKVCache


def _parse_sse(body: str):
    events = []
    for block in body.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_raw = ""
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:"):
                data_raw = line[5:].strip()
        if data_raw:
            events.append((event_name, json.loads(data_raw)))
    return events


def _setup_offline_app(monkeypatch, db_path):
    monkeypatch.setenv("LOOM_DB_PATH", str(db_path))
    monkeypatch.setenv("LOOM_MOCK_TOKEN_DELAY_MS", "0")
    for attr in ("ledger", "ollama_client", "_owns_ollama_client", "radix_cache"):
        if hasattr(app.state, attr):
            delattr(app.state, attr)

    def offline(_request: httpx.Request):
        raise httpx.ConnectError("offline")

    app.state.ollama_client = httpx.AsyncClient(
        base_url="http://mock-ollama.local",
        transport=httpx.MockTransport(offline),
    )
    app.state._owns_ollama_client = False


def test_radix_prefix_tree_split_reuse_fork_and_prune():
    cache = RadixKVCache()

    first = cache.insert_or_match(
        "System directive: answer concisely. Report within 6 hours.",
        branch_id="main",
        model="llama3.2:1b",
    )
    assert first.cache_hit is False
    assert first.prefix_tokens_reused == 0
    assert first.total_tokens > 0

    second = cache.insert_or_match(
        "System directive: answer concisely. Report within 24 hours.",
        branch_id="exp/alt",
        model="llama3.2:1b",
    )
    assert second.cache_hit is True
    assert second.prefix_tokens_reused >= 5
    assert second.kv_cache_id != first.kv_cache_id

    tree = cache.get_tree()
    assert tree.stats.cache_hits == 1
    assert tree.stats.cache_misses == 1
    assert tree.stats.hit_rate == 0.5
    assert tree.stats.reused_tokens == second.prefix_tokens_reused

    forked = cache.fork(parent_id=tree.nodes[1].node_id, label="Fork A", branch_id="exp/fork")
    assert forked is not None
    assert forked.parent_id == tree.nodes[1].node_id

    ok, removed = cache.prune(forked.node_id)
    assert ok is True
    assert removed == 1
    assert cache.prune("radix_root") == (False, 0)


def test_llama_cpp_stays_unavailable_with_package_and_model(tmp_path, monkeypatch):
    _setup_offline_app(monkeypatch, tmp_path / "backends.db")
    # Simulate a discoverable package and an existing model without loading either.
    (tmp_path / "llama_cpp.py").touch()
    monkeypatch.syspath_prepend(str(tmp_path))
    model = tmp_path / "model.gguf"
    model.touch()
    monkeypatch.setenv("LLAMA_GGUF_PATH", str(model))

    with TestClient(app) as client:
        backends = client.get("/api/inference/backends").json()["backends"]

    assert {b["id"] for b in backends} == {"ollama", "gemini", "groq", "llama_cpp", "fallback"}
    llama = next(b for b in backends if b["id"] == "llama_cpp")
    assert llama["available"] is False
    assert llama["supports_logprobs"] is False
    assert llama["supports_attention_weights"] is False
    assert llama["supports_kv_cache_fork"] is False
    assert "not yet wired into the inference pipeline" in llama["details"]


def test_sse_logprobs_alternatives_and_radix_kv_cache_fallback(tmp_path, monkeypatch):
    _setup_offline_app(monkeypatch, tmp_path / "phase6_fallback.db")

    with TestClient(app) as client:
        health = client.get("/api/health").json()
        assert health["version"] == "0.6.0"
        assert "radix_kv_cache" in health["features"]
        assert "token_logprobs" in health["features"]

        prompt = "System: regulatory audit. Entities must report cyber incidents within 6 hours."
        r1 = client.post(
            "/api/inference/stream",
            json={"prompt": prompt, "model": "llama3.2:1b", "logprobs": True, "top_logprobs": 3},
        )
        assert r1.status_code == 200
        e1 = _parse_sse(r1.text)
        start1 = [d for name, d in e1 if name == "start"][0]
        tokens1 = [d for name, d in e1 if name == "token"]
        done1 = [d for name, d in e1 if name == "done"][0]

        assert start1["kv_cache_id"].startswith("kv_")
        assert start1["cache_hit"] is False
        assert len(tokens1) > 0
        assert "logprob" in tokens1[0]
        assert 0.0 < tokens1[0]["prob"] <= 1.0
        assert len(tokens1[0]["top_alternatives"]) == 3
        assert done1["output"] == "".join(t["token"] for t in tokens1)
        assert len(done1["token_logprobs"]) == len(tokens1)

        # Second request with identical prefix hits Radix KV cache
        r2 = client.post(
            "/api/inference/stream",
            json={"prompt": prompt + " Provide citations.", "branch_id": "exp/citations"},
        )
        e2 = _parse_sse(r2.text)
        start2 = [d for name, d in e2 if name == "start"][0]
        assert start2["cache_hit"] is True
        assert start2["cached_prefix_tokens"] > 0

        tree = client.get("/api/radix/tree").json()
        assert tree["stats"]["cache_hits"] >= 1
        cleared = client.post("/api/radix/clear").json()
        assert cleared["stats"]["total_nodes"] == 1


def test_sse_live_ollama_native_logprobs_parsing(tmp_path, monkeypatch):
    monkeypatch.setenv("LOOM_DB_PATH", str(tmp_path / "phase6_live.db"))
    monkeypatch.setenv("LOOM_MOCK_TOKEN_DELAY_MS", "0")
    for attr in ("ledger", "ollama_client", "_owns_ollama_client", "radix_cache"):
        if hasattr(app.state, attr):
            delattr(app.state, attr)

    ndjson = "\n".join(
        [
            json.dumps(
                {
                    "response": "Report ",
                    "done": False,
                    "logprobs": [
                        {
                            "token": "Report ",
                            "logprob": math.log(0.95),
                            "top_logprobs": [
                                {"token": "Notify ", "logprob": math.log(0.03)},
                                {"token": "File ", "logprob": math.log(0.02)},
                            ],
                        }
                    ],
                }
            ),
            json.dumps(
                {
                    "response": "immediately.",
                    "done": True,
                    "logprobs": [
                        {
                            "token": "immediately.",
                            "logprob": math.log(0.20),
                            "top_logprobs": [
                                {"token": "promptly.", "logprob": math.log(0.55)},
                            ],
                        }
                    ],
                }
            ),
        ]
    )

    def live_handler(_request: httpx.Request):
        return httpx.Response(200, text=ndjson, headers={"content-type": "application/x-ndjson"})

    app.state.ollama_client = httpx.AsyncClient(
        base_url="http://mock-ollama.local",
        transport=httpx.MockTransport(live_handler),
    )
    app.state._owns_ollama_client = False

    with TestClient(app) as client:
        res = client.post(
            "/api/inference/stream",
            json={"prompt": "When should we report?", "logprobs": True, "top_logprobs": 2},
        )
        assert res.status_code == 200
        events = _parse_sse(res.text)
        tokens = [d for name, d in events if name == "token"]
        done = [d for name, d in events if name == "done"][0]

        assert len(tokens) == 2
        assert tokens[0]["prob"] == 0.95
        assert tokens[0]["is_hallucination_risk"] is False
        assert tokens[0]["top_alternatives"][0]["token"] == "Notify "
        assert tokens[1]["prob"] == 0.2
        assert tokens[1]["is_hallucination_risk"] is True
        assert done["hallucination_count"] == 1
        assert done["inference_mode"] == "ollama"
