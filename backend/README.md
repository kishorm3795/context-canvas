# Loom Backend Services
FastAPI asynchronous telemetry, context compilation, diff/similarity, SQLite snapshot ledger, live Ollama streaming with automatic fallback, and leave-one-out attribution service.

## Endpoints (Phase 4)
- `GET /api/health` — Service readiness (`version: "0.4.0"`) and active feature list (`dag_compiler`, `diff_fork`, `sqlite_ledger`, `ollama_streaming`, `leave_one_out_attribution`, `attention_heatmaps`, `time_travel_scrubber`, `branch_lineage`)
- `GET /api/models` — Available local model options
- `GET /api/sample-graph` — Canonical Loom seed snapshot (`snap_004`)
- `POST /api/compile` — Topological DAG compiler with per-branch `branch_compilations` and optional `target_id`
- `POST /api/inference/stream` — Server-Sent Events (`start`, `token`, `done`) streaming inference via local Ollama (`/api/generate`), automatically falling back to deterministic context-grounded heuristic streaming when Ollama is unreachable or fails mid-stream
- `POST /api/attribution` — Leave-one-out ablation across all active (non-muted) upstream input ancestors (`system`, `context_chunk`, `memory_state`, `prompt_query`), returning normalized node/edge attribution scores (`[0.0, 1.0]`) and span-exact `token_attention` heatmaps
- `POST /api/diff` — Word/line diff hunks, token delta, and semantic similarity metrics
- `GET /api/snapshots` — List SQLite snapshots and branches for a workspace
- `GET /api/snapshots/timeline` — Chronological snapshot lineage with branch lanes, DAG depth, fork points, branch heads, and parent token deltas (optional `branch_name` filter)
- `POST /api/snapshots` — Commit a new `GraphSnapshot` to SQLite (`LOOM_DB_PATH` or `backend/data/loom_ledger.db`)
- `GET /api/snapshots/{snapshot_id}` — Fetch full snapshot payload
- `POST /api/snapshots/{snapshot_id}/fork` — Fork a named branch from an existing snapshot
- `POST /api/snapshots/diff` — Compare a snapshot against another snapshot or live canvas state
- `DELETE /api/snapshots/{snapshot_id}` — Delete a snapshot from the ledger
- `POST /api/branches/checkout` — Set the workspace's active branch and return its head `GraphSnapshot`
- `POST /api/branches/rename` — Rename a non-`main` branch across all snapshots and active workspace state
- `DELETE /api/branches` — Delete all snapshots on a non-`main` branch (`workspace_id`, `branch_name` query params), falling back active branch to `main`

## Environment Variables
- `LOOM_DB_PATH` — Optional path to the SQLite ledger database (default: `backend/data/loom_ledger.db`)
- `OLLAMA_BASE_URL` — Base URL for the local Ollama daemon (default: `http://127.0.0.1:11434`)
- `OLLAMA_CONNECT_TIMEOUT_SECONDS` — Connect timeout for fast local fallback (default: `1.5`)
- `OLLAMA_READ_TIMEOUT_SECONDS` — Stream read timeout (default: `30.0`)
- `LOOM_MOCK_TOKEN_DELAY_MS` — Inter-token delay in milliseconds during fallback streaming (default: `15`; set to `0` in tests)
