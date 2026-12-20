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
