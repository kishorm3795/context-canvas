# Loom Backend Services
FastAPI asynchronous telemetry, context compilation, diff/similarity, and SQLite snapshot ledger service.

## Endpoints (Phase 2)
- `GET /api/health` — Service readiness and active feature list
- `GET /api/models` — Available local model options
- `GET /api/sample-graph` — Canonical Loom seed snapshot (`snap_004`)
- `POST /api/compile` — Topological DAG compiler with per-branch `branch_compilations` and optional `target_id`
- `POST /api/diff` — Word/line diff hunks, token delta, and semantic similarity metrics
- `GET /api/snapshots` — List SQLite snapshots and branches for a workspace
- `POST /api/snapshots` — Commit a new `GraphSnapshot` to SQLite (`LOOM_DB_PATH` or `backend/data/loom_ledger.db`)
- `GET /api/snapshots/{snapshot_id}` — Fetch full snapshot payload
- `POST /api/snapshots/{snapshot_id}/fork` — Fork a named branch from an existing snapshot
- `POST /api/snapshots/diff` — Compare a snapshot against another snapshot or live canvas state
- `DELETE /api/snapshots/{snapshot_id}` — Delete a snapshot from the ledger
