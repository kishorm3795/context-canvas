from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.graph_compiler import DAGCompiler
from app.schemas import (
    CanvasEdge,
    CanvasNode,
    GraphSnapshot,
    SnapshotCreateRequest,
    SnapshotForkRequest,
    SnapshotListResponse,
    SnapshotSummary,
)

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "loom_ledger.db"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _new_snapshot_id() -> str:
    return f"snap_{uuid.uuid4().hex[:8]}"


class SQLiteLedger:
    """
    SQLite-backed immutable snapshot & branch ledger for Loom / ContextGraph.
    Stores versioned DAG states, parent lineage, and branch metadata.
    """

    def __init__(self, db_path: Optional[str | Path] = None) -> None:
        resolved = db_path or os.environ.get("LOOM_DB_PATH") or DEFAULT_DB_PATH
        self.db_path = Path(resolved)

    def _connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_db_sync(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS workspaces (
                    workspace_id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    active_branch TEXT NOT NULL DEFAULT 'main',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS snapshots (
                    snapshot_id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    parent_id TEXT NULL,
                    branch_name TEXT NOT NULL DEFAULT 'main',
                    label TEXT NOT NULL DEFAULT '',
                    commit_message TEXT NOT NULL DEFAULT '',
                    timestamp TEXT NOT NULL,
                    total_tokens INTEGER NOT NULL DEFAULT 0,
                    node_count INTEGER NOT NULL DEFAULT 0,
                    edge_count INTEGER NOT NULL DEFAULT 0,
                    nodes_json TEXT NOT NULL,
                    edges_json TEXT NOT NULL,
                    metadata_json TEXT NOT NULL DEFAULT '{}'
                );

                CREATE INDEX IF NOT EXISTS idx_snapshots_ws_ts
                    ON snapshots(workspace_id, timestamp DESC);

                CREATE INDEX IF NOT EXISTS idx_snapshots_ws_branch
                    ON snapshots(workspace_id, branch_name);
                """
            )
            conn.commit()

    async def init_db(self) -> None:
        await asyncio.to_thread(self._init_db_sync)

    def _upsert_workspace_sync(self, conn: sqlite3.Connection, workspace_id: str, branch_name: str, now: str) -> None:
        conn.execute(
            """
            INSERT INTO workspaces (workspace_id, name, active_branch, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(workspace_id) DO UPDATE SET
                active_branch = excluded.active_branch,
                updated_at = excluded.updated_at
            """,
            (workspace_id, f"Workspace {workspace_id}", branch_name, now, now),
        )

    def _save_snapshot_sync(self, req: SnapshotCreateRequest) -> GraphSnapshot:
        snapshot_id = (req.snapshot_id or "").strip() or _new_snapshot_id()
        branch_name = (req.branch_name or "main").strip() or "main"
        timestamp = _utc_now_iso()

        compiled = DAGCompiler(nodes=req.nodes, edges=req.edges).compile()
        total_tokens = compiled.total_context_tokens

        nodes_payload = [n.model_dump() for n in req.nodes]
        edges_payload = [e.model_dump(exclude_none=True) for e in req.edges]

        with self._connect() as conn:
            self._upsert_workspace_sync(conn, req.workspace_id, branch_name, timestamp)
            conn.execute(
                """
                INSERT INTO snapshots (
                    snapshot_id, workspace_id, parent_id, branch_name,
                    label, commit_message, timestamp, total_tokens,
                    node_count, edge_count, nodes_json, edges_json, metadata_json
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(snapshot_id) DO UPDATE SET
                    parent_id = excluded.parent_id,
                    branch_name = excluded.branch_name,
                    label = excluded.label,
                    commit_message = excluded.commit_message,
                    timestamp = excluded.timestamp,
                    total_tokens = excluded.total_tokens,
                    node_count = excluded.node_count,
                    edge_count = excluded.edge_count,
                    nodes_json = excluded.nodes_json,
                    edges_json = excluded.edges_json,
                    metadata_json = excluded.metadata_json
                """,
                (
                    snapshot_id,
                    req.workspace_id,
                    req.parent_id,
                    branch_name,
                    req.label.strip(),
                    req.commit_message.strip(),
                    timestamp,
                    total_tokens,
                    len(req.nodes),
                    len(req.edges),
                    json.dumps(nodes_payload),
                    json.dumps(edges_payload),
                    json.dumps(req.metadata),
                ),
            )
            conn.commit()

        return GraphSnapshot(
            workspace_id=req.workspace_id,
            snapshot_id=snapshot_id,
            timestamp=timestamp,
            parent_id=req.parent_id,
            branch_name=branch_name,
            label=req.label.strip(),
            commit_message=req.commit_message.strip(),
            total_tokens=total_tokens,
            nodes=req.nodes,
            edges=req.edges,
            metadata=req.metadata,
        )

    async def save_snapshot(self, req: SnapshotCreateRequest) -> GraphSnapshot:
        return await asyncio.to_thread(self._save_snapshot_sync, req)

    def _seed_if_empty_sync(self, seed_snapshot: GraphSnapshot) -> None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM snapshots WHERE workspace_id = ?",
                (seed_snapshot.workspace_id,),
            ).fetchone()
            if row and row["cnt"] > 0:
                return

        req = SnapshotCreateRequest(
            workspace_id=seed_snapshot.workspace_id,
            snapshot_id=seed_snapshot.snapshot_id,
            parent_id=seed_snapshot.parent_id,
            branch_name=seed_snapshot.branch_name or "main",
            label=seed_snapshot.label or "Baseline",
            commit_message=seed_snapshot.commit_message or "Phase 1 canonical seed graph",
            nodes=seed_snapshot.nodes,
            edges=seed_snapshot.edges,
            metadata=seed_snapshot.metadata,
        )
        self._save_snapshot_sync(req)

    async def seed_if_empty(self, seed_snapshot: GraphSnapshot) -> None:
        await asyncio.to_thread(self._seed_if_empty_sync, seed_snapshot)

    def _list_snapshots_sync(
        self, workspace_id: str, branch_name: Optional[str] = None
    ) -> SnapshotListResponse:
        with self._connect() as conn:
            branch_rows = conn.execute(
                "SELECT DISTINCT branch_name FROM snapshots WHERE workspace_id = ? ORDER BY branch_name",
                (workspace_id,),
            ).fetchall()
            branches = sorted({"main", *(r["branch_name"] for r in branch_rows)})

            if branch_name:
                rows = conn.execute(
                    """
                    SELECT snapshot_id, workspace_id, parent_id, branch_name, label,
                           commit_message, timestamp, total_tokens, node_count, edge_count
                    FROM snapshots
                    WHERE workspace_id = ? AND branch_name = ?
                    ORDER BY timestamp DESC, rowid DESC
                    """,
                    (workspace_id, branch_name),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT snapshot_id, workspace_id, parent_id, branch_name, label,
                           commit_message, timestamp, total_tokens, node_count, edge_count
                    FROM snapshots
                    WHERE workspace_id = ?
                    ORDER BY timestamp DESC, rowid DESC
                    """,
                    (workspace_id,),
                ).fetchall()

        summaries = [
            SnapshotSummary(
                workspace_id=r["workspace_id"],
                snapshot_id=r["snapshot_id"],
                parent_id=r["parent_id"],
                branch_name=r["branch_name"],
                label=r["label"],
                commit_message=r["commit_message"],
                timestamp=r["timestamp"],
                total_tokens=r["total_tokens"],
                node_count=r["node_count"],
                edge_count=r["edge_count"],
            )
            for r in rows
        ]
        return SnapshotListResponse(workspace_id=workspace_id, snapshots=summaries, branches=branches)

    async def list_snapshots(
        self, workspace_id: str = "ws_01", branch_name: Optional[str] = None
    ) -> SnapshotListResponse:
        return await asyncio.to_thread(self._list_snapshots_sync, workspace_id, branch_name)

    def _row_to_snapshot(self, row: sqlite3.Row) -> GraphSnapshot:
        nodes = [CanvasNode(**n) for n in json.loads(row["nodes_json"])]
        edges = [CanvasEdge(**e) for e in json.loads(row["edges_json"])]
        metadata: Dict[str, Any] = json.loads(row["metadata_json"] or "{}")
        return GraphSnapshot(
            workspace_id=row["workspace_id"],
            snapshot_id=row["snapshot_id"],
            parent_id=row["parent_id"],
            branch_name=row["branch_name"],
            label=row["label"],
            commit_message=row["commit_message"],
            timestamp=row["timestamp"],
            total_tokens=row["total_tokens"],
            nodes=nodes,
            edges=edges,
            metadata=metadata,
        )

    def _get_snapshot_sync(self, snapshot_id: str) -> Optional[GraphSnapshot]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM snapshots WHERE snapshot_id = ?",
                (snapshot_id,),
            ).fetchone()
            if row is None:
                return None
            return self._row_to_snapshot(row)

    async def get_snapshot(self, snapshot_id: str) -> Optional[GraphSnapshot]:
        return await asyncio.to_thread(self._get_snapshot_sync, snapshot_id)

    def _fork_snapshot_sync(
        self, snapshot_id: str, req: SnapshotForkRequest
    ) -> Optional[GraphSnapshot]:
        source = self._get_snapshot_sync(snapshot_id)
        if source is None:
            return None

        branch_name = req.branch_name.strip() or f"fork-{uuid.uuid4().hex[:4]}"
        create_req = SnapshotCreateRequest(
            workspace_id=source.workspace_id,
            parent_id=source.snapshot_id,
            branch_name=branch_name,
            label=(req.label or f"Fork: {branch_name}").strip(),
            commit_message=(req.commit_message or f"Forked branch '{branch_name}' from {source.snapshot_id}").strip(),
            nodes=source.nodes,
            edges=source.edges,
            metadata={**source.metadata, "forked_from": source.snapshot_id},
        )
        return self._save_snapshot_sync(create_req)

    async def fork_snapshot(
        self, snapshot_id: str, req: SnapshotForkRequest
    ) -> Optional[GraphSnapshot]:
        return await asyncio.to_thread(self._fork_snapshot_sync, snapshot_id, req)

    def _delete_snapshot_sync(self, snapshot_id: str) -> bool:
        with self._connect() as conn:
            cursor = conn.execute(
                "DELETE FROM snapshots WHERE snapshot_id = ?",
                (snapshot_id,),
            )
            conn.commit()
            return cursor.rowcount > 0

    async def delete_snapshot(self, snapshot_id: str) -> bool:
        return await asyncio.to_thread(self._delete_snapshot_sync, snapshot_id)
