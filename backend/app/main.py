from __future__ import annotations

import time
from contextlib import asynccontextmanager
from typing import Any, Dict, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware

from app.diff_engine import compute_snapshot_diff, compute_text_diff
from app.graph_compiler import DAGCompiler
from app.ledger import SQLiteLedger
from app.schemas import (
    CompileRequest,
    CompileResponse,
    DiffRequest,
    DiffResponse,
    GraphSnapshot,
    SnapshotCreateRequest,
    SnapshotDiffRequest,
    SnapshotDiffResponse,
    SnapshotForkRequest,
    SnapshotListResponse,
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
                "position": {"x": 80, "y": 80},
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
                "position": {"x": 80, "y": 280},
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
                "position": {"x": 80, "y": 500},
                "data": {
                    "title": "Incident Reporting Query",
                    "content": "What is the mandatory timeframe for reporting cybersecurity incidents under RBI guidelines?",
                    "token_count": 22,
                },
            },
            {
                "id": "node_llm_1",
                "type": "llm_runner",
                "position": {"x": 560, "y": 280},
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
        target_app.state.ledger = ledger
    return ledger


@asynccontextmanager
async def lifespan(target_app: FastAPI):
    await _ensure_ledger(target_app)
    yield


async def get_ledger(request: Request) -> SQLiteLedger:
    return await _ensure_ledger(request.app)


app = FastAPI(
    title="Loom / ContextGraph Engine",
    description="Spatial Canvas & Node-Based Prompt/Context Debugger API",
    version="0.2.0",
    lifespan=lifespan,
)

# Enable permissive CORS for local React/Vite development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health_check() -> Dict[str, Any]:
    return {
        "status": "healthy",
        "service": "loom-context-engine",
        "timestamp": time.time(),
        "version": "0.2.0",
        "features": ["dag_compiler", "diff_fork", "sqlite_ledger"],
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
