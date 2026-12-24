from __future__ import annotations

import os
import time
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional

import httpx
from pathlib import Path
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles


def _load_local_dotenv() -> None:
    """Load key=value pairs from repo-root .env into os.environ without overriding existing vars."""
    env_path = Path(__file__).resolve().parents[2] / ".env"
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key:
            os.environ.setdefault(key, val)


_load_local_dotenv()

from app.attribution import compute_leave_one_out_attribution
from app.diff_engine import compute_snapshot_diff, compute_text_diff
from app.eval_engine import (
    build_default_eval_suite,
    compare_eval_runs,
    compute_eval_suite_stats,
    compute_regression_gate,
    render_eval_run_csv,
    render_eval_run_markdown,
    run_eval_matrix,
    validate_eval_suite,
)
from app.graph_compiler import DAGCompiler, estimate_token_count
from app.inference import (
    get_cloud_backends_status,
    get_llama_cpp_status,
    get_ollama_base_url,
    get_ollama_connect_timeout,
    get_ollama_read_timeout,
    stream_inference_events,
)
from app.ledger import SQLiteLedger
from app.radix_cache import RadixKVCache
from app.schemas import (
    AttributionRequest,
    AttributionResponse,
    BranchCheckoutRequest,
    BranchDeleteResponse,
    BranchRenameRequest,
    CanvasEdge,
    CanvasNode,
    CompileRequest,
    CompileResponse,
    DiffRequest,
    DiffResponse,
    EvalRegressionGateRequest,
    EvalRegressionGateResponse,
    EvalRun,
    EvalRunCompareRequest,
    EvalRunCompareResponse,
    EvalRunListResponse,
    InferenceBackendInfo,
    InferenceBackendsResponse,
    RadixForkRequest,
    RadixInsertRequest,
    RadixNodeSummary,
    RadixTreeResponse,
    EvalRunRequest,
    EvalSuite,
    EvalSuiteCreateRequest,
    EvalSuiteDuplicateRequest,
    EvalSuiteListResponse,
    EvalSuiteStatsResponse,
    EvalSuiteUpdateRequest,
    EvalSuiteValidationResponse,
    EvalTarget,
    GraphSnapshot,
    InferenceStreamRequest,
    NodeType,
    SnapshotCreateRequest,
    SnapshotDiffRequest,
    SnapshotDiffResponse,
    SnapshotForkRequest,
    SnapshotListResponse,
    SnapshotTimelineResponse,
)


def build_sample_graph() -> GraphSnapshot:
    """Returns the canonical Loom blueprint seed graph."""
    return GraphSnapshot(
        workspace_id="ws_01",
        snapshot_id="snap_004",
        timestamp="2026-11-21T22:00:00Z",
        branch_name="main",
        label="Phase 1 Baseline",
        commit_message="Initial RBI Circular §4.2 regulatory compliance DAG",
        total_tokens=98,
        nodes=[
            {
                "id": "node_sys_1",
                "type": "system",
                "position": {"x": 60, "y": 40},
                "data": {
                    "title": "Compliance Persona",
                    "content": "You are an automated regulatory compliance audit assistant. Provide concise, legally binding summaries citing specific circulars.",
                    "token_count": 28,
                    "pinned": True,
                },
            },
            {
                "id": "node_ctx_1",
                "type": "context_chunk",
                "position": {"x": 60, "y": 245},
                "data": {
                    "title": "RBI Circular §4.2",
                    "content": "Entities must report cyber security incidents to the CERT-In and RBI within 6 hours of detection.",
                    "token_count": 48,
                    "muted": False,
                    "weight": 0.84,
                    "attribution_score": 0.84,
                    "token_highlights": [
                        {"token": "within 6 hours", "score": 0.92},
                        {"token": "report cyber security incidents", "score": 0.78},
                    ],
                },
            },
            {
                "id": "node_prompt_1",
                "type": "prompt_query",
                "position": {"x": 60, "y": 585},
                "data": {
                    "title": "Incident Reporting Query",
                    "content": "What is the mandatory timeframe for reporting cybersecurity incidents under RBI guidelines?",
                    "token_count": 22,
                },
            },
            {
                "id": "node_llm_1",
                "type": "llm_runner",
                "position": {"x": 560, "y": 255},
                "data": {
                    "model": "llama3.2:1b",
                    "temperature": 0.2,
                    "total_context_tokens": 98,
                    "max_context_limit": 8192,
                    "output": "Under RBI Circular §4.2 guidelines, regulated entities must mandatorily report cybersecurity incidents within 6 hours of detection.",
                    "metrics": {
                        "ttft_ms": 115.0,
                        "tokens_per_sec": 68.4,
                        "total_time_ms": 285.0,
                    },
                },
            },
        ],
        edges=[
            {
                "id": "e_sys_llm",
                "source": "node_sys_1",
                "target": "node_llm_1",
                "type": "glowing",
                "weight": 0.5,
                "attribution_score": 0.35,
                "data": {"weight": 0.5, "attribution_score": 0.35},
            },
            {
                "id": "e_ctx_llm",
                "source": "node_ctx_1",
                "target": "node_llm_1",
                "type": "glowing",
                "weight": 0.84,
                "attribution_score": 0.84,
                "data": {"weight": 0.84, "attribution_score": 0.84},
            },
            {
                "id": "e_prompt_llm",
                "source": "node_prompt_1",
                "target": "node_llm_1",
                "type": "glowing",
                "weight": 0.95,
                "attribution_score": 0.90,
                "data": {"weight": 0.95, "attribution_score": 0.90},
            },
        ],
    )


async def _ensure_ledger(target_app: FastAPI) -> SQLiteLedger:
    ledger = getattr(target_app.state, "ledger", None)
    if ledger is None:
        ledger = SQLiteLedger()
        await ledger.init_db()
        await ledger.seed_if_empty(build_sample_graph())
        await ledger.seed_eval_suite_if_empty(build_default_eval_suite())
        target_app.state.ledger = ledger
    return ledger


async def _ensure_ollama_client(target_app: FastAPI) -> httpx.AsyncClient:
    client = getattr(target_app.state, "ollama_client", None)
    if client is None:
        client = httpx.AsyncClient(
            base_url=get_ollama_base_url(),
            timeout=httpx.Timeout(
                get_ollama_read_timeout(),
                connect=get_ollama_connect_timeout(),
            ),
        )
        target_app.state.ollama_client = client
        target_app.state._owns_ollama_client = True
    return client


def _ensure_radix_cache(target_app: FastAPI) -> RadixKVCache:
    cache = getattr(target_app.state, "radix_cache", None)
    if cache is None:
        cache = RadixKVCache()
        target_app.state.radix_cache = cache
    return cache


@asynccontextmanager
async def lifespan(target_app: FastAPI):
    await _ensure_ledger(target_app)
    await _ensure_ollama_client(target_app)
    _ensure_radix_cache(target_app)
    try:
        yield
    finally:
        if getattr(target_app.state, "_owns_ollama_client", False):
            client = getattr(target_app.state, "ollama_client", None)
            if client is not None:
                await client.aclose()
            if hasattr(target_app.state, "ollama_client"):
                delattr(target_app.state, "ollama_client")
            if hasattr(target_app.state, "_owns_ollama_client"):
                delattr(target_app.state, "_owns_ollama_client")


async def get_ledger(request: Request) -> SQLiteLedger:
    return await _ensure_ledger(request.app)


async def get_ollama_client(request: Request) -> httpx.AsyncClient:
    return await _ensure_ollama_client(request.app)


async def get_radix_cache(request: Request) -> RadixKVCache:
    return _ensure_radix_cache(request.app)


app = FastAPI(
    title="Loom / ContextGraph Engine",
    description="Spatial Canvas & Node-Based Prompt/Context Debugger API",
    version="0.6.0",
    lifespan=lifespan,
)

_DEFAULT_ALLOWED_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]


def parse_cors_settings(raw_origins: Optional[str]) -> tuple[List[str], bool]:
    """Parse LOOM_ALLOWED_ORIGINS; disable credentials whenever wildcard '*' is used."""
    origins = [item.strip() for item in (raw_origins or "").split(",") if item.strip()]
    if not origins:
        origins = list(_DEFAULT_ALLOWED_ORIGINS)
    allow_credentials = "*" not in origins
    return origins, allow_credentials


_allowed_origins, _allow_credentials = parse_cors_settings(os.getenv("LOOM_ALLOWED_ORIGINS"))

# Configure CORS for local React/Vite development (override via LOOM_ALLOWED_ORIGINS)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=_allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health_check() -> Dict[str, Any]:
    return {
        "status": "healthy",
        "service": "loom-context-engine",
        "timestamp": time.time(),
        "version": "0.6.0",
        "features": [
            "dag_compiler",
            "diff_fork",
            "sqlite_ledger",
            "ollama_streaming",
            "leave_one_out_attribution",
            "attention_heatmaps",
            "time_travel_scrubber",
            "branch_lineage",
            "eval_suite",
            "regression_matrix",
            "radix_kv_cache",
            "token_logprobs",
            "hallucination_pruning",
            "spatial_3d_view",
            "temporal_undo_redo",
        ],
    }


@app.get("/api/models")
async def get_available_models() -> Dict[str, Any]:
    return {
        "models": [
            {"id": "llama3.2:1b", "name": "Llama 3.2 (1B)", "context_window": 8192, "default": True},
            {"id": "llama3.2:3b", "name": "Llama 3.2 (3B)", "context_window": 8192, "default": False},
            {"id": "mistral:7b", "name": "Mistral (7B)", "context_window": 32768, "default": False},
            {"id": "qwen2.5:1.5b", "name": "Qwen 2.5 (1.5B)", "context_window": 32768, "default": False},
        ]
    }


@app.get("/api/sample-graph", response_model=GraphSnapshot)
async def get_sample_graph() -> GraphSnapshot:
    return build_sample_graph()


@app.post("/api/compile", response_model=CompileResponse)
async def compile_canvas_graph(request: CompileRequest) -> CompileResponse:
    """Compiles the canvas DAG into a topologically sorted, token-budgeted prompt."""
    try:
        compiler = DAGCompiler(
            nodes=request.nodes,
            edges=request.edges,
            max_context_limit=request.max_context_limit,
            target_id=request.target_id,
        )
        return compiler.compile()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Compilation error: {str(exc)}")


@app.post("/api/diff", response_model=DiffResponse)
async def compute_branch_diff(request: DiffRequest) -> DiffResponse:
    """Computes inline word/line diff hunks and semantic similarity between Branch A and Branch B."""
    mode = request.mode if request.mode in ("word", "line") else "word"
    return compute_text_diff(
        branch_a_text=request.branch_a_text,
        branch_b_text=request.branch_b_text,
        mode=mode,
    )


@app.get("/api/snapshots", response_model=SnapshotListResponse)
async def list_snapshots(
    workspace_id: str = Query(default="ws_01"),
    branch_name: Optional[str] = Query(default=None),
    ledger: SQLiteLedger = Depends(get_ledger),
) -> SnapshotListResponse:
    return await ledger.list_snapshots(workspace_id=workspace_id, branch_name=branch_name)


@app.post("/api/snapshots", response_model=GraphSnapshot)
async def create_snapshot(
    request: SnapshotCreateRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> GraphSnapshot:
    return await ledger.save_snapshot(request)


@app.get("/api/snapshots/timeline", response_model=SnapshotTimelineResponse)
async def get_snapshot_timeline(
    workspace_id: str = Query(default="ws_01"),
    branch_name: Optional[str] = Query(default=None),
    ledger: SQLiteLedger = Depends(get_ledger),
) -> SnapshotTimelineResponse:
    """Returns chronological snapshot lineage with branch lanes, fork points, and token deltas."""
    return await ledger.get_timeline(workspace_id=workspace_id, branch_name=branch_name)


@app.post("/api/snapshots/diff", response_model=SnapshotDiffResponse)
async def diff_snapshots(
    request: SnapshotDiffRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> SnapshotDiffResponse:
    base_snap = await ledger.get_snapshot(request.base_snapshot_id)
    if base_snap is None:
        raise HTTPException(status_code=404, detail=f"Base snapshot '{request.base_snapshot_id}' not found")

    if request.target_snapshot_id:
        target_snap = await ledger.get_snapshot(request.target_snapshot_id)
        if target_snap is None:
            raise HTTPException(
                status_code=404,
                detail=f"Target snapshot '{request.target_snapshot_id}' not found",
            )
        target_id = target_snap.snapshot_id
        target_nodes = target_snap.nodes
        target_edges = target_snap.edges
    elif request.target_nodes is not None:
        target_id = "live_canvas"
        target_nodes = request.target_nodes
        target_edges = request.target_edges or []
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either target_snapshot_id or target_nodes to diff against base_snapshot_id",
        )

    return compute_snapshot_diff(
        base_snapshot_id=base_snap.snapshot_id,
        target_snapshot_id=target_id,
        base_nodes=base_snap.nodes,
        base_edges=base_snap.edges,
        target_nodes=target_nodes,
        target_edges=target_edges,
        max_context_limit=request.max_context_limit,
    )


@app.get("/api/snapshots/{snapshot_id}", response_model=GraphSnapshot)
async def get_snapshot(
    snapshot_id: str,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> GraphSnapshot:
    snapshot = await ledger.get_snapshot(snapshot_id)
    if snapshot is None:
        raise HTTPException(status_code=404, detail=f"Snapshot '{snapshot_id}' not found")
    return snapshot


@app.post("/api/snapshots/{snapshot_id}/fork", response_model=GraphSnapshot)
async def fork_snapshot(
    snapshot_id: str,
    request: SnapshotForkRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> GraphSnapshot:
    forked = await ledger.fork_snapshot(snapshot_id, request)
    if forked is None:
        raise HTTPException(status_code=404, detail=f"Snapshot '{snapshot_id}' not found")
    return forked


@app.delete("/api/snapshots/{snapshot_id}")
async def delete_snapshot(
    snapshot_id: str,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> Dict[str, Any]:
    deleted = await ledger.delete_snapshot(snapshot_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Snapshot '{snapshot_id}' not found")
    return {"deleted": True, "snapshot_id": snapshot_id}


@app.post("/api/branches/checkout", response_model=GraphSnapshot)
async def checkout_branch(
    request: BranchCheckoutRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> GraphSnapshot:
    try:
        head = await ledger.checkout_branch(
            workspace_id=request.workspace_id,
            branch_name=request.branch_name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if head is None:
        raise HTTPException(status_code=404, detail=f"Branch '{request.branch_name}' not found")
    return head


@app.post("/api/branches/rename")
async def rename_branch(
    request: BranchRenameRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> Dict[str, Any]:
    try:
        new_name, updated_count = await ledger.rename_branch(
            workspace_id=request.workspace_id,
            old_name=request.old_name,
            new_name=request.new_name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {
        "workspace_id": request.workspace_id,
        "old_name": request.old_name.strip(),
        "new_name": new_name,
        "updated_count": updated_count,
    }


@app.delete("/api/branches", response_model=BranchDeleteResponse)
async def delete_branch(
    workspace_id: str = Query(default="ws_01"),
    branch_name: str = Query(...),
    ledger: SQLiteLedger = Depends(get_ledger),
) -> BranchDeleteResponse:
    try:
        return await ledger.delete_branch(workspace_id=workspace_id, branch_name=branch_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


def _resolve_target_runner(
    nodes: List[CanvasNode],
    edges: List[CanvasEdge],
    max_context_limit: int,
    target_id: Optional[str],
    require_runner: bool,
) -> Optional[CanvasNode]:
    node_map = {n.id: n for n in nodes}
    if target_id is not None:
        target_node = node_map.get(target_id)
        if target_node is None:
            raise HTTPException(
                status_code=400,
                detail=f"Target node '{target_id}' not found in canvas nodes.",
            )
        if target_node.type not in (NodeType.LLM_RUNNER, "llm_runner"):
            raise HTTPException(
                status_code=400,
                detail=f"Target node '{target_id}' must be of type 'llm_runner' (got '{target_node.type}').",
            )
        return target_node

    sorted_ids = DAGCompiler(
        nodes=nodes,
        edges=edges,
        max_context_limit=max_context_limit,
    ).topological_sort()
    for nid in sorted_ids:
        candidate = node_map[nid]
        if candidate.type in (NodeType.LLM_RUNNER, "llm_runner"):
            return candidate

    if require_runner:
        raise HTTPException(
            status_code=400,
            detail="No 'llm_runner' target node found in canvas graph.",
        )
    return None


@app.post("/api/inference/stream")
async def stream_inference(
    request: InferenceStreamRequest,
    ollama_client: httpx.AsyncClient = Depends(get_ollama_client),
    radix_cache: RadixKVCache = Depends(get_radix_cache),
) -> StreamingResponse:
    """
    Stream LLM completion tokens via SSE (`start`, `token`, `done`) from local Ollama,
    automatically falling back to deterministic context-grounded heuristic streaming
    when Ollama is unreachable or fails (never returning 5xx).
    """
    if request.nodes:
        target_node = _resolve_target_runner(
            nodes=request.nodes,
            edges=request.edges,
            max_context_limit=request.max_context_limit,
            target_id=request.target_id,
            require_runner=False,
        )
        resolved_target_id = target_node.id if target_node is not None else (request.target_id or "canvas_target")
        compiled = DAGCompiler(
            nodes=request.nodes,
            edges=request.edges,
            max_context_limit=request.max_context_limit,
            target_id=target_node.id if target_node is not None else None,
        ).compile()
        assembled_prompt = compiled.assembled_prompt
        total_context_tokens = compiled.total_context_tokens
        model = str(
            request.model
            or (target_node.data.get("model") if target_node is not None else None)
            or "llama3.2:1b"
        )
        raw_temp = (
            request.temperature
            if request.temperature is not None
            else (target_node.data.get("temperature") if target_node is not None else None)
        )
        raw_top_p = (
            request.top_p
            if request.top_p is not None
            else (target_node.data.get("top_p") if target_node is not None else None)
        )
        temperature = float(raw_temp) if raw_temp is not None else 0.2
        top_p = float(raw_top_p) if raw_top_p is not None else 0.9
        empty_reason = "Compiled prompt is empty (no active upstream inputs)"
    elif request.prompt is not None and request.prompt.strip():
        assembled_prompt = request.prompt
        total_context_tokens = estimate_token_count(assembled_prompt)
        resolved_target_id = request.target_id or "direct_prompt"
        model = str(request.model or "llama3.2:1b")
        temperature = float(request.temperature) if request.temperature is not None else 0.2
        top_p = float(request.top_p) if request.top_p is not None else 0.9
        empty_reason = None
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either canvas nodes or non-empty prompt text for inference.",
        )

    event_stream = stream_inference_events(
        ollama_client=ollama_client,
        assembled_prompt=assembled_prompt,
        target_id=resolved_target_id,
        model=model,
        temperature=temperature,
        top_p=top_p,
        total_context_tokens=total_context_tokens,
        empty_prompt_fallback_reason=empty_reason,
        radix_cache=radix_cache,
        logprobs=request.logprobs,
        top_logprobs=request.top_logprobs,
        branch_id=request.branch_id,
        parent_kv_cache_id=request.parent_kv_cache_id,
    )
    return StreamingResponse(
        event_stream,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/attribution", response_model=AttributionResponse)
async def run_attribution(
    request: AttributionRequest,
    ollama_client: httpx.AsyncClient = Depends(get_ollama_client),
) -> AttributionResponse:
    """
    Compute leave-one-out ablation attribution across all active (non-muted)
    upstream input nodes feeding a target `llm_runner` node, plus span-exact
    token-level attention scores.
    """
    target_node = _resolve_target_runner(
        nodes=request.nodes,
        edges=request.edges,
        max_context_limit=request.max_context_limit,
        target_id=request.target_id,
        require_runner=True,
    )
    assert target_node is not None

    model = str(request.model or target_node.data.get("model") or "llama3.2:1b")
    raw_temp = (
        request.temperature
        if request.temperature is not None
        else target_node.data.get("temperature")
    )
    raw_top_p = (
        request.top_p
        if request.top_p is not None
        else target_node.data.get("top_p")
    )
    temperature = float(raw_temp) if raw_temp is not None else 0.2
    top_p = float(raw_top_p) if raw_top_p is not None else 0.9

    return await compute_leave_one_out_attribution(
        nodes=request.nodes,
        edges=request.edges,
        target_id=target_node.id,
        ollama_client=ollama_client,
        max_context_limit=request.max_context_limit,
        baseline_output_override=request.baseline_output,
        model=model,
        temperature=temperature,
        top_p=top_p,
    )


# --- Phase 5: Automated Eval & Regression Suite Endpoints ---


@app.get("/api/evals/suites", response_model=EvalSuiteListResponse)
async def list_eval_suites(
    workspace_id: str = Query(default="ws_01"),
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalSuiteListResponse:
    return await ledger.list_eval_suites(workspace_id=workspace_id)


@app.post("/api/evals/suites", response_model=EvalSuite)
async def create_eval_suite(
    request: EvalSuiteCreateRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalSuite:
    try:
        return await ledger.create_eval_suite(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/evals/suites/{suite_id}", response_model=EvalSuite)
async def get_eval_suite(
    suite_id: str,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalSuite:
    suite = await ledger.get_eval_suite(suite_id)
    if suite is None:
        raise HTTPException(status_code=404, detail=f"Eval suite '{suite_id}' not found")
    return suite


@app.put("/api/evals/suites/{suite_id}", response_model=EvalSuite)
async def update_eval_suite(
    suite_id: str,
    request: EvalSuiteUpdateRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalSuite:
    try:
        updated = await ledger.update_eval_suite(suite_id, request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Eval suite '{suite_id}' not found")
    return updated


@app.delete("/api/evals/suites/{suite_id}")
async def delete_eval_suite(
    suite_id: str,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> Dict[str, Any]:
    deleted = await ledger.delete_eval_suite(suite_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Eval suite '{suite_id}' not found")
    return {"deleted": True, "suite_id": suite_id}


@app.post("/api/evals/suites/validate", response_model=EvalSuiteValidationResponse)
async def validate_eval_suite_draft(
    request: EvalSuiteCreateRequest,
) -> EvalSuiteValidationResponse:
    return validate_eval_suite(name=request.name, cases=request.cases)


@app.post("/api/evals/suites/{suite_id}/duplicate", response_model=EvalSuite)
async def duplicate_eval_suite(
    suite_id: str,
    request: EvalSuiteDuplicateRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalSuite:
    cloned = await ledger.duplicate_eval_suite(
        suite_id=suite_id,
        new_name=request.new_name,
        workspace_id=request.workspace_id,
    )
    if cloned is None:
        raise HTTPException(status_code=404, detail=f"Eval suite '{suite_id}' not found")
    return cloned


@app.get("/api/evals/suites/{suite_id}/stats", response_model=EvalSuiteStatsResponse)
async def get_eval_suite_stats(
    suite_id: str,
    limit: int = Query(default=100, ge=1, le=200),
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalSuiteStatsResponse:
    suite = await ledger.get_eval_suite(suite_id)
    if suite is None:
        raise HTTPException(status_code=404, detail=f"Eval suite '{suite_id}' not found")
    runs = await ledger.list_full_eval_runs_for_suite(suite_id=suite_id, limit=limit)
    return compute_eval_suite_stats(suite=suite, runs=runs)


async def _resolve_eval_target_graph(
    target: EvalTarget,
    request: EvalRunRequest,
    ledger: SQLiteLedger,
):
    if target.kind == "live_canvas":
        if request.live_nodes is None:
            raise HTTPException(
                status_code=400,
                detail=f"Target '{target.label}' requires live_nodes when kind='live_canvas'.",
            )
        return (
            request.live_nodes,
            request.live_edges or [],
            None,
            target.branch_name,
        )

    if target.kind == "snapshot":
        if not target.snapshot_id:
            raise HTTPException(
                status_code=400,
                detail=f"Target '{target.label}' requires snapshot_id when kind='snapshot'.",
            )
        snap = await ledger.get_snapshot(target.snapshot_id)
        if snap is None:
            raise HTTPException(
                status_code=404,
                detail=f"Snapshot '{target.snapshot_id}' not found for eval target '{target.label}'.",
            )
        return (snap.nodes, snap.edges, snap.snapshot_id, snap.branch_name)

    if not target.branch_name:
        raise HTTPException(
            status_code=400,
            detail=f"Target '{target.label}' requires branch_name when kind='branch_head'.",
        )
    listing = await ledger.list_snapshots(
        workspace_id=request.workspace_id,
        branch_name=target.branch_name,
    )
    if not listing.snapshots:
        raise HTTPException(
            status_code=404,
            detail=f"Branch '{target.branch_name}' has no snapshots for eval target '{target.label}'.",
        )
    head_snap = await ledger.get_snapshot(listing.snapshots[0].snapshot_id)
    if head_snap is None:
        raise HTTPException(
            status_code=404,
            detail=f"Head snapshot for branch '{target.branch_name}' could not be loaded.",
        )
    return (head_snap.nodes, head_snap.edges, head_snap.snapshot_id, head_snap.branch_name)


@app.post("/api/evals/run", response_model=EvalRun)
async def execute_eval_suite(
    request: EvalRunRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
    ollama_client: httpx.AsyncClient = Depends(get_ollama_client),
) -> EvalRun:
    suite = await ledger.get_eval_suite(request.suite_id)
    if suite is None:
        raise HTTPException(status_code=404, detail=f"Eval suite '{request.suite_id}' not found")
    if not request.targets:
        raise HTTPException(status_code=400, detail="Provide at least one eval target to run.")

    target_graphs = {}
    for target in request.targets:
        target_graphs[target.id] = await _resolve_eval_target_graph(target, request, ledger)

    eval_run = await run_eval_matrix(
        suite=suite,
        targets=request.targets,
        target_graphs=target_graphs,
        ollama_client=ollama_client,
        workspace_id=request.workspace_id,
        target_runner_id=request.target_runner_id,
        max_context_limit=request.max_context_limit,
        model_override=request.model,
        temperature_override=request.temperature,
        top_p_override=request.top_p,
        baseline_run_id=request.baseline_run_id,
    )
    return await ledger.save_eval_run(eval_run)


@app.get("/api/evals/runs", response_model=EvalRunListResponse)
async def list_eval_runs(
    workspace_id: str = Query(default="ws_01"),
    suite_id: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalRunListResponse:
    return await ledger.list_eval_runs(
        workspace_id=workspace_id,
        suite_id=suite_id,
        limit=limit,
        offset=offset,
    )


@app.get("/api/evals/runs/{run_id}", response_model=EvalRun)
async def get_eval_run(
    run_id: str,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalRun:
    run = await ledger.get_eval_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Eval run '{run_id}' not found")
    return run


@app.delete("/api/evals/runs/{run_id}")
async def delete_eval_run(
    run_id: str,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> Dict[str, Any]:
    deleted = await ledger.delete_eval_run(run_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Eval run '{run_id}' not found")
    return {"deleted": True, "run_id": run_id}


@app.post("/api/evals/compare", response_model=EvalRunCompareResponse)
async def compare_eval_run_results(
    request: EvalRunCompareRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalRunCompareResponse:
    baseline = await ledger.get_eval_run(request.baseline_run_id)
    if baseline is None:
        raise HTTPException(
            status_code=404,
            detail=f"Baseline eval run '{request.baseline_run_id}' not found",
        )
    candidate = await ledger.get_eval_run(request.candidate_run_id)
    if candidate is None:
        raise HTTPException(
            status_code=404,
            detail=f"Candidate eval run '{request.candidate_run_id}' not found",
        )
    return compare_eval_runs(baseline=baseline, candidate=candidate)


@app.get("/api/evals/runs/{run_id}/export")
async def export_eval_run(
    run_id: str,
    format: str = Query(default="markdown"),
    ledger: SQLiteLedger = Depends(get_ledger),
) -> PlainTextResponse:
    run = await ledger.get_eval_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Eval run '{run_id}' not found")
    fmt = format.strip().lower()
    if fmt == "csv":
        return PlainTextResponse(
            content=render_eval_run_csv(run),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{run_id}.csv"'},
        )
    if fmt in ("markdown", "md"):
        return PlainTextResponse(
            content=render_eval_run_markdown(run),
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{run_id}.md"'},
        )
    raise HTTPException(
        status_code=400,
        detail=f"Unsupported export format '{format}'. Use 'csv' or 'markdown'.",
    )


@app.post("/api/evals/compare/gate", response_model=EvalRegressionGateResponse)
async def evaluate_regression_gate(
    request: EvalRegressionGateRequest,
    ledger: SQLiteLedger = Depends(get_ledger),
) -> EvalRegressionGateResponse:
    baseline = await ledger.get_eval_run(request.baseline_run_id)
    if baseline is None:
        raise HTTPException(
            status_code=404,
            detail=f"Baseline eval run '{request.baseline_run_id}' not found",
        )
    candidate = await ledger.get_eval_run(request.candidate_run_id)
    if candidate is None:
        raise HTTPException(
            status_code=404,
            detail=f"Candidate eval run '{request.candidate_run_id}' not found",
        )
    return compute_regression_gate(
        baseline=baseline,
        candidate=candidate,
        max_regressed=request.max_regressed,
        min_pass_rate=request.min_pass_rate,
        min_avg_score=request.min_avg_score,
    )


# ---------------------------------------------------------------------------
# Phase 6: RadixAttention Prefix Tree KV-Cache & Inference Backend Discovery
# ---------------------------------------------------------------------------


@app.get("/api/inference/backends", response_model=InferenceBackendsResponse)
async def list_inference_backends() -> InferenceBackendsResponse:
    return InferenceBackendsResponse(
        backends=[
            InferenceBackendInfo(
                id="ollama",
                name="Ollama REST API",
                available=True,
                supports_logprobs=True,
                supports_attention_weights=False,
                supports_kv_cache_fork=False,
                details=f"Configured endpoint: {get_ollama_base_url()} (automatic deterministic fallback when offline).",
            ),
            *get_cloud_backends_status(),
            get_llama_cpp_status(),
            InferenceBackendInfo(
                id="fallback",
                name="Deterministic Context-Grounded Engine",
                available=True,
                supports_logprobs=True,
                supports_attention_weights=True,
                supports_kv_cache_fork=True,
                details="Zero-dependency local fallback with calibrated token logprobs and leave-one-out ablation.",
            ),
        ]
    )


@app.get("/api/radix/tree", response_model=RadixTreeResponse)
async def get_radix_tree(
    radix_cache: RadixKVCache = Depends(get_radix_cache),
) -> RadixTreeResponse:
    return radix_cache.get_tree()


@app.post("/api/radix/insert")
async def insert_radix_prefix(
    request: RadixInsertRequest,
    radix_cache: RadixKVCache = Depends(get_radix_cache),
) -> Dict[str, Any]:
    match = radix_cache.insert_or_match(
        text=request.text,
        branch_id=request.branch_id,
        model=request.model,
        label=request.label,
        parent_kv_cache_id=request.parent_kv_cache_id,
    )
    return {
        "node_id": match.node_id,
        "kv_cache_id": match.kv_cache_id,
        "prefix_tokens_reused": match.prefix_tokens_reused,
        "new_tokens": match.new_tokens,
        "total_tokens": match.total_tokens,
        "cache_hit": match.cache_hit,
        "tree": radix_cache.get_tree().model_dump(),
    }


@app.post("/api/radix/fork", response_model=RadixNodeSummary)
async def fork_radix_branch(
    request: RadixForkRequest,
    radix_cache: RadixKVCache = Depends(get_radix_cache),
) -> RadixNodeSummary:
    node = radix_cache.fork(
        parent_id=request.parent_id,
        label=request.label,
        branch_id=request.branch_id,
        model=request.model,
    )
    if node is None:
        raise HTTPException(
            status_code=404,
            detail=f"Radix node '{request.parent_id}' not found",
        )
    return node


@app.delete("/api/radix/nodes/{node_id}")
async def prune_radix_node(
    node_id: str,
    radix_cache: RadixKVCache = Depends(get_radix_cache),
) -> Dict[str, Any]:
    ok, removed_count = radix_cache.prune(node_id)
    if not ok:
        raise HTTPException(
            status_code=404,
            detail=f"Radix node '{node_id}' not found or cannot prune root",
        )
    return {"pruned": True, "node_id": node_id, "removed_nodes": removed_count}


@app.post("/api/radix/clear", response_model=RadixTreeResponse)
async def clear_radix_cache(
    radix_cache: RadixKVCache = Depends(get_radix_cache),
) -> RadixTreeResponse:
    radix_cache.clear()
    return radix_cache.get_tree()


# ---------------------------------------------------------------------------
# Production Single-Container Static Frontend Serving (when frontend/dist exists)
# ---------------------------------------------------------------------------
_FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if (_FRONTEND_DIST / "index.html").is_file():
    _ASSETS_DIR = _FRONTEND_DIST / "assets"
    if _ASSETS_DIR.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_ASSETS_DIR)), name="frontend-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            raise HTTPException(status_code=404, detail="Not Found")
        candidate = (_FRONTEND_DIST / full_path).resolve()
        if candidate.is_file() and _FRONTEND_DIST in candidate.parents:
            return FileResponse(str(candidate))
        return FileResponse(str(_FRONTEND_DIST / "index.html"))
