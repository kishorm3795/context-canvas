from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

from app.graph_compiler import DAGCompiler
from app.schemas import (
    BranchDeleteResponse,
    BranchSummary,
    CanvasEdge,
    CanvasNode,
    EvalCaseResult,
    EvalRun,
    EvalRunListResponse,
    EvalRunSummary,
    EvalSuite,
    EvalSuiteCreateRequest,
    EvalSuiteListResponse,
    EvalSuiteUpdateRequest,
    EvalTarget,
    EvalTargetSummary,
    EvalTestCase,
    GraphSnapshot,
    SnapshotCreateRequest,
    SnapshotForkRequest,
    SnapshotListResponse,
    SnapshotSummary,
    SnapshotTimelineResponse,
    TimelineEntry,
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
        self._wal_ready = False
        self._wal_lock = threading.Lock()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA busy_timeout=15000;")
            with self._wal_lock:
                if not self._wal_ready:
                    conn.execute("PRAGMA journal_mode=WAL;")
                    self._wal_ready = True
            conn.execute("PRAGMA foreign_keys=ON;")
            # Preserve sqlite3's commit/rollback semantics and close even on failure.
            with conn:
                yield conn
        finally:
            conn.close()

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

                CREATE TABLE IF NOT EXISTS eval_suites (
                    suite_id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    cases_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_eval_suites_ws
                    ON eval_suites(workspace_id, updated_at DESC);

                CREATE TABLE IF NOT EXISTS eval_runs (
                    run_id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    suite_id TEXT NOT NULL,
                    suite_name TEXT NOT NULL,
                    baseline_run_id TEXT NULL,
                    targets_json TEXT NOT NULL DEFAULT '[]',
                    target_summaries_json TEXT NOT NULL DEFAULT '[]',
                    results_json TEXT NOT NULL DEFAULT '[]',
                    overall_pass_rate REAL NOT NULL DEFAULT 0.0,
                    overall_avg_score REAL NOT NULL DEFAULT 0.0,
                    passed_count INTEGER NOT NULL DEFAULT 0,
                    failed_count INTEGER NOT NULL DEFAULT 0,
                    total_cells INTEGER NOT NULL DEFAULT 0,
                    inference_mode TEXT NOT NULL DEFAULT 'fallback',
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_eval_runs_ws_ts
                    ON eval_runs(workspace_id, created_at DESC);

                CREATE INDEX IF NOT EXISTS idx_eval_runs_suite
                    ON eval_runs(workspace_id, suite_id);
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
            existing = conn.execute(
                "SELECT workspace_id FROM snapshots WHERE snapshot_id = ?",
                (snapshot_id,),
            ).fetchone()
            if existing is not None and existing["workspace_id"] != req.workspace_id:
                raise PermissionError(
                    f"Snapshot '{snapshot_id}' belongs to a different workspace."
                )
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
            found_branches = [str(r["branch_name"]) for r in branch_rows]
            branches = sorted(set(found_branches)) if found_branches else ["main"]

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

    def _get_snapshot_sync(
        self, snapshot_id: str, workspace_id: Optional[str] = None
    ) -> Optional[GraphSnapshot]:
        with self._connect() as conn:
            if workspace_id is not None:
                row = conn.execute(
                    "SELECT * FROM snapshots WHERE snapshot_id = ? AND workspace_id = ?",
                    (snapshot_id, workspace_id),
                ).fetchone()
            else:
                row = conn.execute(
                    "SELECT * FROM snapshots WHERE snapshot_id = ?",
                    (snapshot_id,),
                ).fetchone()
            if row is None:
                return None
            return self._row_to_snapshot(row)

    async def get_snapshot(
        self, snapshot_id: str, workspace_id: Optional[str] = None
    ) -> Optional[GraphSnapshot]:
        return await asyncio.to_thread(self._get_snapshot_sync, snapshot_id, workspace_id)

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

    def _delete_snapshot_sync(
        self, snapshot_id: str, workspace_id: Optional[str] = None
    ) -> bool:
        with self._connect() as conn:
            if workspace_id is not None:
                cursor = conn.execute(
                    "DELETE FROM snapshots WHERE snapshot_id = ? AND workspace_id = ?",
                    (snapshot_id, workspace_id),
                )
            else:
                cursor = conn.execute(
                    "DELETE FROM snapshots WHERE snapshot_id = ?",
                    (snapshot_id,),
                )
            if cursor.rowcount > 0:
                if workspace_id is not None:
                    conn.execute(
                        "UPDATE snapshots SET parent_id = NULL WHERE parent_id = ? AND workspace_id = ?",
                        (snapshot_id, workspace_id),
                    )
                else:
                    conn.execute(
                        "UPDATE snapshots SET parent_id = NULL WHERE parent_id = ?",
                        (snapshot_id,),
                    )
            conn.commit()
            return cursor.rowcount > 0

    async def delete_snapshot(
        self, snapshot_id: str, workspace_id: Optional[str] = None
    ) -> bool:
        return await asyncio.to_thread(self._delete_snapshot_sync, snapshot_id, workspace_id)

    def _get_active_branch_sync(self, conn: sqlite3.Connection, workspace_id: str) -> str:
        ws_row = conn.execute(
            "SELECT active_branch FROM workspaces WHERE workspace_id = ?",
            (workspace_id,),
        ).fetchone()
        if ws_row and ws_row["active_branch"]:
            return str(ws_row["active_branch"])
        return "main"

    def _get_timeline_sync(
        self, workspace_id: str, branch_name: Optional[str] = None
    ) -> SnapshotTimelineResponse:
        with self._connect() as conn:
            active_branch = self._get_active_branch_sync(conn, workspace_id)
            rows = conn.execute(
                """
                SELECT snapshot_id, workspace_id, parent_id, branch_name, label,
                       commit_message, timestamp, total_tokens, node_count, edge_count
                FROM snapshots
                WHERE workspace_id = ?
                ORDER BY timestamp ASC, rowid ASC
                """,
                (workspace_id,),
            ).fetchall()

        if not rows:
            return SnapshotTimelineResponse(
                workspace_id=workspace_id,
                active_branch=active_branch,
                branches=[],
                timeline=[],
            )

        by_id: Dict[str, sqlite3.Row] = {r["snapshot_id"]: r for r in rows}
        children_map: Dict[str, List[str]] = {r["snapshot_id"]: [] for r in rows}
        for r in rows:
            parent_id = r["parent_id"]
            if parent_id and parent_id in children_map:
                children_map[parent_id].append(r["snapshot_id"])

        # Deterministic lane assignment: 'main' is always lane 0 when present
        lane_map: Dict[str, int] = {}
        if any(r["branch_name"] == "main" for r in rows):
            lane_map["main"] = 0
        next_lane = 1 if "main" in lane_map else 0
        for r in rows:
            b = str(r["branch_name"])
            if b not in lane_map:
                lane_map[b] = next_lane
                next_lane += 1

        # Cycle-safe DAG depth calculation
        depth_memo: Dict[str, int] = {}

        def resolve_depth(snap_id: str) -> int:
            if snap_id in depth_memo:
                return depth_memo[snap_id]
            visited = set()
            chain: List[str] = []
            current: Optional[str] = snap_id
            base_depth = 0
            while current and current in by_id:
                if current in depth_memo:
                    base_depth = depth_memo[current] + 1
                    break
                if current in visited:
                    base_depth = 0
                    break
                visited.add(current)
                chain.append(current)
                parent_id = by_id[current]["parent_id"]
                if not parent_id or parent_id not in by_id:
                    base_depth = 0
                    break
                current = str(parent_id)
            for idx, cid in enumerate(reversed(chain)):
                depth_memo[cid] = base_depth + idx
            return depth_memo[snap_id]

        # Track per-branch aggregates in chronological order
        branch_order: List[str] = []
        branch_rows_map: Dict[str, List[sqlite3.Row]] = {}
        for r in rows:
            b = str(r["branch_name"])
            if b not in branch_rows_map:
                branch_order.append(b)
                branch_rows_map[b] = []
            branch_rows_map[b].append(r)

        branch_heads: Dict[str, str] = {
            b: str(b_rows[-1]["snapshot_id"]) for b, b_rows in branch_rows_map.items()
        }

        if active_branch not in branch_rows_map:
            active_branch = "main" if "main" in branch_rows_map else branch_order[0]

        branches = [
            BranchSummary(
                branch_name=b,
                head_snapshot_id=str(branch_rows_map[b][-1]["snapshot_id"]),
                root_snapshot_id=str(branch_rows_map[b][0]["snapshot_id"]),
                snapshot_count=len(branch_rows_map[b]),
                latest_timestamp=str(branch_rows_map[b][-1]["timestamp"]),
                head_tokens=int(branch_rows_map[b][-1]["total_tokens"]),
                is_active=(b == active_branch),
            )
            for b in sorted(branch_order, key=lambda name: (0 if name == "main" else 1, lane_map[name]))
        ]

        selected_rows = (
            [r for r in rows if r["branch_name"] == branch_name]
            if branch_name
            else list(rows)
        )

        timeline: List[TimelineEntry] = []
        for idx, r in enumerate(selected_rows):
            sid = str(r["snapshot_id"])
            parent_id = r["parent_id"]
            b = str(r["branch_name"])
            total_tokens = int(r["total_tokens"])
            if parent_id and parent_id in by_id:
                token_delta = total_tokens - int(by_id[parent_id]["total_tokens"])
            else:
                token_delta = 0

            children = children_map.get(sid, [])
            is_fork_point = len(children) >= 2 or any(
                str(by_id[cid]["branch_name"]) != b for cid in children
            )
            timeline.append(
                TimelineEntry(
                    index=idx,
                    snapshot_id=sid,
                    parent_id=str(parent_id) if parent_id else None,
                    branch_name=b,
                    label=str(r["label"] or ""),
                    commit_message=str(r["commit_message"] or ""),
                    timestamp=str(r["timestamp"]),
                    total_tokens=total_tokens,
                    token_delta_from_parent=token_delta,
                    node_count=int(r["node_count"]),
                    edge_count=int(r["edge_count"]),
                    depth=resolve_depth(sid),
                    lane=lane_map[b],
                    is_branch_head=(branch_heads.get(b) == sid),
                    is_fork_point=is_fork_point,
                    children_ids=children,
                )
            )

        return SnapshotTimelineResponse(
            workspace_id=workspace_id,
            active_branch=active_branch,
            branches=branches,
            timeline=timeline,
        )

    async def get_timeline(
        self, workspace_id: str = "ws_01", branch_name: Optional[str] = None
    ) -> SnapshotTimelineResponse:
        return await asyncio.to_thread(self._get_timeline_sync, workspace_id, branch_name)

    def _checkout_branch_sync(
        self, workspace_id: str, branch_name: str
    ) -> Optional[GraphSnapshot]:
        clean_branch = branch_name.strip()
        if not clean_branch:
            raise ValueError("Branch name must not be empty.")
        now = _utc_now_iso()
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM snapshots
                WHERE workspace_id = ? AND branch_name = ?
                ORDER BY timestamp DESC, rowid DESC
                LIMIT 1
                """,
                (workspace_id, clean_branch),
            ).fetchone()
            if row is None:
                return None
            self._upsert_workspace_sync(conn, workspace_id, clean_branch, now)
            conn.commit()
            return self._row_to_snapshot(row)

    async def checkout_branch(
        self, workspace_id: str, branch_name: str
    ) -> Optional[GraphSnapshot]:
        return await asyncio.to_thread(self._checkout_branch_sync, workspace_id, branch_name)

    def _rename_branch_sync(
        self, workspace_id: str, old_name: str, new_name: str
    ) -> Tuple[str, int]:
        src = old_name.strip()
        dst = new_name.strip()
        if not src or not dst:
            raise ValueError("Branch names must not be empty.")
        if src == "main":
            raise ValueError("Cannot rename the protected 'main' branch.")

        now = _utc_now_iso()
        with self._connect() as conn:
            src_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM snapshots WHERE workspace_id = ? AND branch_name = ?",
                (workspace_id, src),
            ).fetchone()
            if not src_row or src_row["cnt"] == 0:
                raise LookupError(f"Branch '{src}' not found.")

            if src == dst:
                return dst, 0

            dst_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM snapshots WHERE workspace_id = ? AND branch_name = ?",
                (workspace_id, dst),
            ).fetchone()
            if dst_row and dst_row["cnt"] > 0:
                raise FileExistsError(f"Branch '{dst}' already exists.")

            cursor = conn.execute(
                "UPDATE snapshots SET branch_name = ? WHERE workspace_id = ? AND branch_name = ?",
                (dst, workspace_id, src),
            )
            conn.execute(
                """
                UPDATE workspaces
                SET active_branch = ?, updated_at = ?
                WHERE workspace_id = ? AND active_branch = ?
                """,
                (dst, now, workspace_id, src),
            )
            conn.commit()
            return dst, cursor.rowcount

    async def rename_branch(
        self, workspace_id: str, old_name: str, new_name: str
    ) -> Tuple[str, int]:
        return await asyncio.to_thread(self._rename_branch_sync, workspace_id, old_name, new_name)

    def _delete_branch_sync(
        self, workspace_id: str, branch_name: str
    ) -> BranchDeleteResponse:
        target = branch_name.strip()
        if not target:
            raise ValueError("Branch name must not be empty.")
        if target == "main":
            raise ValueError("Cannot delete the protected 'main' branch.")

        now = _utc_now_iso()
        with self._connect() as conn:
            deleted_rows = conn.execute(
                "SELECT snapshot_id FROM snapshots WHERE workspace_id = ? AND branch_name = ?",
                (workspace_id, target),
            ).fetchall()
            deleted_ids = [str(r["snapshot_id"]) for r in deleted_rows]
            cursor = conn.execute(
                "DELETE FROM snapshots WHERE workspace_id = ? AND branch_name = ?",
                (workspace_id, target),
            )
            if cursor.rowcount == 0:
                raise LookupError(f"Branch '{target}' not found.")

            if deleted_ids:
                placeholders = ",".join("?" for _ in deleted_ids)
                conn.execute(
                    f"UPDATE snapshots SET parent_id = NULL WHERE workspace_id = ? AND parent_id IN ({placeholders})",
                    (workspace_id, *deleted_ids),
                )

            active_branch = self._get_active_branch_sync(conn, workspace_id)
            if active_branch == target:
                remaining = conn.execute(
                    "SELECT DISTINCT branch_name FROM snapshots WHERE workspace_id = ? ORDER BY branch_name",
                    (workspace_id,),
                ).fetchall()
                remaining_names = [str(r["branch_name"]) for r in remaining]
                fallback_branch = "main" if "main" in remaining_names else (remaining_names[0] if remaining_names else "main")
                self._upsert_workspace_sync(conn, workspace_id, fallback_branch, now)
                active_branch = fallback_branch

            conn.commit()
            return BranchDeleteResponse(
                deleted=True,
                workspace_id=workspace_id,
                branch_name=target,
                deleted_count=cursor.rowcount,
                active_branch=active_branch,
            )

    async def delete_branch(
        self, workspace_id: str, branch_name: str
    ) -> BranchDeleteResponse:
        return await asyncio.to_thread(self._delete_branch_sync, workspace_id, branch_name)

    # --- Phase 5: Eval Suites & Runs Persistence ---

    def _row_to_eval_suite(self, row: sqlite3.Row) -> EvalSuite:
        cases = [EvalTestCase(**c) for c in json.loads(row["cases_json"] or "[]")]
        return EvalSuite(
            suite_id=row["suite_id"],
            workspace_id=row["workspace_id"],
            name=row["name"],
            description=row["description"] or "",
            cases=cases,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def _seed_eval_suite_if_empty_sync(self, default_suite: EvalSuite) -> None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM eval_suites WHERE workspace_id = ?",
                (default_suite.workspace_id,),
            ).fetchone()
            if row and row["cnt"] > 0:
                return
            conn.execute(
                """
                INSERT INTO eval_suites (
                    suite_id, workspace_id, name, description,
                    cases_json, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    default_suite.suite_id,
                    default_suite.workspace_id,
                    default_suite.name,
                    default_suite.description,
                    json.dumps([c.model_dump() for c in default_suite.cases]),
                    default_suite.created_at,
                    default_suite.updated_at,
                ),
            )
            conn.commit()

    async def seed_eval_suite_if_empty(self, default_suite: EvalSuite) -> None:
        await asyncio.to_thread(self._seed_eval_suite_if_empty_sync, default_suite)

    def _list_eval_suites_sync(self, workspace_id: str) -> EvalSuiteListResponse:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM eval_suites
                WHERE workspace_id = ?
                ORDER BY updated_at DESC, rowid DESC
                """,
                (workspace_id,),
            ).fetchall()
        return EvalSuiteListResponse(
            workspace_id=workspace_id,
            suites=[self._row_to_eval_suite(r) for r in rows],
        )

    async def list_eval_suites(self, workspace_id: str = "ws_01") -> EvalSuiteListResponse:
        return await asyncio.to_thread(self._list_eval_suites_sync, workspace_id)

    def _get_eval_suite_sync(
        self, suite_id: str, workspace_id: Optional[str] = None
    ) -> Optional[EvalSuite]:
        with self._connect() as conn:
            if workspace_id is not None:
                row = conn.execute(
                    "SELECT * FROM eval_suites WHERE suite_id = ? AND workspace_id = ?",
                    (suite_id, workspace_id),
                ).fetchone()
            else:
                row = conn.execute(
                    "SELECT * FROM eval_suites WHERE suite_id = ?",
                    (suite_id,),
                ).fetchone()
            if row is None:
                return None
            return self._row_to_eval_suite(row)

    async def get_eval_suite(
        self, suite_id: str, workspace_id: Optional[str] = None
    ) -> Optional[EvalSuite]:
        return await asyncio.to_thread(self._get_eval_suite_sync, suite_id, workspace_id)

    def _create_eval_suite_sync(self, req: EvalSuiteCreateRequest) -> EvalSuite:
        suite_id = (req.suite_id or "").strip() or f"suite_{uuid.uuid4().hex[:8]}"
        name = req.name.strip()
        if not name:
            raise ValueError("Eval suite name must not be empty.")
        now = _utc_now_iso()
        cases_json = json.dumps([c.model_dump() for c in req.cases])
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT workspace_id FROM eval_suites WHERE suite_id = ?",
                (suite_id,),
            ).fetchone()
            if existing is not None and existing["workspace_id"] != req.workspace_id:
                raise PermissionError(
                    f"Eval suite '{suite_id}' belongs to a different workspace."
                )
            conn.execute(
                """
                INSERT INTO eval_suites (
                    suite_id, workspace_id, name, description,
                    cases_json, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(suite_id) DO UPDATE SET
                    name = excluded.name,
                    description = excluded.description,
                    cases_json = excluded.cases_json,
                    updated_at = excluded.updated_at
                """,
                (
                    suite_id,
                    req.workspace_id,
                    name,
                    req.description.strip(),
                    cases_json,
                    now,
                    now,
                ),
            )
            conn.commit()
        return EvalSuite(
            suite_id=suite_id,
            workspace_id=req.workspace_id,
            name=name,
            description=req.description.strip(),
            cases=req.cases,
            created_at=now,
            updated_at=now,
        )

    async def create_eval_suite(self, req: EvalSuiteCreateRequest) -> EvalSuite:
        return await asyncio.to_thread(self._create_eval_suite_sync, req)

    def _update_eval_suite_sync(
        self,
        suite_id: str,
        req: EvalSuiteUpdateRequest,
        workspace_id: Optional[str] = None,
    ) -> Optional[EvalSuite]:
        existing = self._get_eval_suite_sync(suite_id, workspace_id=workspace_id)
        if existing is None:
            return None
        next_name = existing.name if req.name is None else req.name.strip()
        if not next_name:
            raise ValueError("Eval suite name must not be empty.")
        next_desc = existing.description if req.description is None else req.description.strip()
        next_cases = existing.cases if req.cases is None else req.cases
        now = _utc_now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE eval_suites
                SET name = ?, description = ?, cases_json = ?, updated_at = ?
                WHERE suite_id = ?
                """,
                (
                    next_name,
                    next_desc,
                    json.dumps([c.model_dump() for c in next_cases]),
                    now,
                    suite_id,
                ),
            )
            conn.commit()
        return EvalSuite(
            suite_id=existing.suite_id,
            workspace_id=existing.workspace_id,
            name=next_name,
            description=next_desc,
            cases=next_cases,
            created_at=existing.created_at,
            updated_at=now,
        )

    async def update_eval_suite(
        self,
        suite_id: str,
        req: EvalSuiteUpdateRequest,
        workspace_id: Optional[str] = None,
    ) -> Optional[EvalSuite]:
        return await asyncio.to_thread(
            self._update_eval_suite_sync, suite_id, req, workspace_id
        )

    def _delete_eval_suite_sync(
        self, suite_id: str, workspace_id: Optional[str] = None
    ) -> bool:
        with self._connect() as conn:
            if workspace_id is not None:
                cursor = conn.execute(
                    "DELETE FROM eval_suites WHERE suite_id = ? AND workspace_id = ?",
                    (suite_id, workspace_id),
                )
                if cursor.rowcount > 0:
                    conn.execute(
                        "DELETE FROM eval_runs WHERE suite_id = ? AND workspace_id = ?",
                        (suite_id, workspace_id),
                    )
            else:
                cursor = conn.execute(
                    "DELETE FROM eval_suites WHERE suite_id = ?",
                    (suite_id,),
                )
                if cursor.rowcount > 0:
                    conn.execute(
                        "DELETE FROM eval_runs WHERE suite_id = ?",
                        (suite_id,),
                    )
            conn.commit()
            return cursor.rowcount > 0

    async def delete_eval_suite(
        self, suite_id: str, workspace_id: Optional[str] = None
    ) -> bool:
        return await asyncio.to_thread(self._delete_eval_suite_sync, suite_id, workspace_id)

    def _row_to_eval_run(self, row: sqlite3.Row) -> EvalRun:
        return EvalRun(
            run_id=row["run_id"],
            workspace_id=row["workspace_id"],
            suite_id=row["suite_id"],
            suite_name=row["suite_name"],
            baseline_run_id=row["baseline_run_id"],
            targets=[EvalTarget(**t) for t in json.loads(row["targets_json"] or "[]")],
            target_summaries=[
                EvalTargetSummary(**s) for s in json.loads(row["target_summaries_json"] or "[]")
            ],
            results=[EvalCaseResult(**r) for r in json.loads(row["results_json"] or "[]")],
            overall_pass_rate=float(row["overall_pass_rate"]),
            overall_avg_score=float(row["overall_avg_score"]),
            passed_count=int(row["passed_count"]),
            failed_count=int(row["failed_count"]),
            total_cells=int(row["total_cells"]),
            inference_mode=row["inference_mode"],
            created_at=row["created_at"],
        )

    def _save_eval_run_sync(self, run: EvalRun) -> EvalRun:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO eval_runs (
                    run_id, workspace_id, suite_id, suite_name, baseline_run_id,
                    targets_json, target_summaries_json, results_json,
                    overall_pass_rate, overall_avg_score,
                    passed_count, failed_count, total_cells,
                    inference_mode, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run.run_id,
                    run.workspace_id,
                    run.suite_id,
                    run.suite_name,
                    run.baseline_run_id,
                    json.dumps([t.model_dump() for t in run.targets]),
                    json.dumps([s.model_dump() for s in run.target_summaries]),
                    json.dumps([r.model_dump() for r in run.results]),
                    run.overall_pass_rate,
                    run.overall_avg_score,
                    run.passed_count,
                    run.failed_count,
                    run.total_cells,
                    run.inference_mode,
                    run.created_at,
                ),
            )
            conn.commit()
        return run

    async def save_eval_run(self, run: EvalRun) -> EvalRun:
        return await asyncio.to_thread(self._save_eval_run_sync, run)

    def _list_eval_runs_sync(
        self,
        workspace_id: str,
        suite_id: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> EvalRunListResponse:
        safe_limit = max(1, min(200, limit))
        safe_offset = max(0, offset)
        with self._connect() as conn:
            if suite_id:
                total_row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM eval_runs WHERE workspace_id = ? AND suite_id = ?",
                    (workspace_id, suite_id),
                ).fetchone()
                rows = conn.execute(
                    """
                    SELECT run_id, workspace_id, suite_id, suite_name, baseline_run_id,
                           targets_json, overall_pass_rate, overall_avg_score,
                           passed_count, failed_count, total_cells,
                           inference_mode, created_at
                    FROM eval_runs
                    WHERE workspace_id = ? AND suite_id = ?
                    ORDER BY created_at DESC, rowid DESC
                    LIMIT ? OFFSET ?
                    """,
                    (workspace_id, suite_id, safe_limit, safe_offset),
                ).fetchall()
            else:
                total_row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM eval_runs WHERE workspace_id = ?",
                    (workspace_id,),
                ).fetchone()
                rows = conn.execute(
                    """
                    SELECT run_id, workspace_id, suite_id, suite_name, baseline_run_id,
                           targets_json, overall_pass_rate, overall_avg_score,
                           passed_count, failed_count, total_cells,
                           inference_mode, created_at
                    FROM eval_runs
                    WHERE workspace_id = ?
                    ORDER BY created_at DESC, rowid DESC
                    LIMIT ? OFFSET ?
                    """,
                    (workspace_id, safe_limit, safe_offset),
                ).fetchall()

        total_count = int(total_row["cnt"]) if total_row else 0
        summaries = [
            EvalRunSummary(
                run_id=r["run_id"],
                workspace_id=r["workspace_id"],
                suite_id=r["suite_id"],
                suite_name=r["suite_name"],
                baseline_run_id=r["baseline_run_id"],
                target_count=len(json.loads(r["targets_json"] or "[]")),
                overall_pass_rate=float(r["overall_pass_rate"]),
                overall_avg_score=float(r["overall_avg_score"]),
                passed_count=int(r["passed_count"]),
                failed_count=int(r["failed_count"]),
                total_cells=int(r["total_cells"]),
                inference_mode=r["inference_mode"],
                created_at=r["created_at"],
            )
            for r in rows
        ]
        return EvalRunListResponse(
            workspace_id=workspace_id,
            runs=summaries,
            total_count=total_count,
            limit=safe_limit,
            offset=safe_offset,
        )

    async def list_eval_runs(
        self,
        workspace_id: str = "ws_01",
        suite_id: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> EvalRunListResponse:
        return await asyncio.to_thread(
            self._list_eval_runs_sync, workspace_id, suite_id, limit, offset
        )

    def _duplicate_eval_suite_sync(
        self,
        suite_id: str,
        new_name: Optional[str] = None,
        workspace_id: Optional[str] = None,
    ) -> Optional[EvalSuite]:
        source = self._get_eval_suite_sync(suite_id)
        if source is None:
            return None
        clone_req = EvalSuiteCreateRequest(
            workspace_id=workspace_id or source.workspace_id,
            name=(new_name or f"{source.name} (Copy)").strip(),
            description=source.description,
            cases=source.cases,
        )
        return self._create_eval_suite_sync(clone_req)

    async def duplicate_eval_suite(
        self,
        suite_id: str,
        new_name: Optional[str] = None,
        workspace_id: Optional[str] = None,
    ) -> Optional[EvalSuite]:
        return await asyncio.to_thread(
            self._duplicate_eval_suite_sync, suite_id, new_name, workspace_id
        )

    def _list_full_eval_runs_for_suite_sync(
        self, suite_id: str, limit: int = 100
    ) -> List[EvalRun]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM eval_runs
                WHERE suite_id = ?
                ORDER BY created_at DESC, rowid DESC
                LIMIT ?
                """,
                (suite_id, max(1, min(200, limit))),
            ).fetchall()
        return [self._row_to_eval_run(r) for r in rows]

    async def list_full_eval_runs_for_suite(
        self, suite_id: str, limit: int = 100
    ) -> List[EvalRun]:
        return await asyncio.to_thread(
            self._list_full_eval_runs_for_suite_sync, suite_id, limit
        )

    def _get_eval_run_sync(
        self, run_id: str, workspace_id: Optional[str] = None
    ) -> Optional[EvalRun]:
        with self._connect() as conn:
            if workspace_id is not None:
                row = conn.execute(
                    "SELECT * FROM eval_runs WHERE run_id = ? AND workspace_id = ?",
                    (run_id, workspace_id),
                ).fetchone()
            else:
                row = conn.execute(
                    "SELECT * FROM eval_runs WHERE run_id = ?",
                    (run_id,),
                ).fetchone()
            if row is None:
                return None
            return self._row_to_eval_run(row)

    async def get_eval_run(
        self, run_id: str, workspace_id: Optional[str] = None
    ) -> Optional[EvalRun]:
        return await asyncio.to_thread(self._get_eval_run_sync, run_id, workspace_id)

    def _delete_eval_run_sync(
        self, run_id: str, workspace_id: Optional[str] = None
    ) -> bool:
        with self._connect() as conn:
            if workspace_id is not None:
                cursor = conn.execute(
                    "DELETE FROM eval_runs WHERE run_id = ? AND workspace_id = ?",
                    (run_id, workspace_id),
                )
            else:
                cursor = conn.execute(
                    "DELETE FROM eval_runs WHERE run_id = ?",
                    (run_id,),
                )
            conn.commit()
            return cursor.rowcount > 0

    async def delete_eval_run(
        self, run_id: str, workspace_id: Optional[str] = None
    ) -> bool:
        return await asyncio.to_thread(self._delete_eval_run_sync, run_id, workspace_id)
