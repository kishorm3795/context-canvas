# Loom Backend Services
FastAPI asynchronous telemetry, context compilation, diff/similarity, SQLite snapshot ledger, live Gemini/Groq/Ollama streaming with automatic fallback, and leave-one-out attribution service.

## Endpoints (Phase 6)
- `GET /api/health` — Service readiness (`version: "0.6.0"`) and active feature list (including `radix_kv_cache`, `token_logprobs`, `hallucination_pruning`, `spatial_3d_view`, `temporal_undo_redo`)
- `GET /api/inference/backends` — Runtime discovery for Ollama REST API, optional `llama-cpp-python` (`LLAMA_GGUF_PATH`), and deterministic fallback
- `GET /api/radix/tree` — Inspect RadixAttention-inspired prefix-tree KV-cache nodes and hit-rate telemetry
- `POST /api/radix/insert` — Insert/match a prompt prefix in the radix tree (splitting diverging edges automatically)
- `POST /api/radix/fork` — Fork a named branch off an existing cached KV prefix node
- `DELETE /api/radix/nodes/{node_id}` — Prune a KV-cache subtree (root protected)
- `POST /api/radix/clear` — Reset the in-memory Radix KV-cache tree
- `GET /api/models` — Available local model options
- `GET /api/sample-graph` — Canonical Loom seed snapshot (`snap_004`)
- `POST /api/compile` — Topological DAG compiler with per-branch `branch_compilations` and optional `target_id`
- `POST /api/inference/stream` — Server-Sent Events (`start`, `token`, `done`) streaming inference routed across Gemini, Groq, or local Ollama (`/api/generate`), automatically falling back to deterministic context-grounded heuristic streaming when unconfigured or unreachable. Accepts `branch_id`, `parent_kv_cache_id`, `logprobs` (default `true`), and `top_logprobs` (default `3`), and returns `kv_cache_id` telemetry in stream events.
- `POST /api/attribution` — Leave-one-out ablation across all active (non-muted) upstream input ancestors (`system`, `context_chunk`, `memory_state`, `prompt_query`), accepting optional `baseline_output` override and returning normalized node/edge attribution scores (`[0.0, 1.0]`) and span-exact `token_attention` heatmaps
- `POST /api/diff` — Word/line diff hunks, token delta, and semantic similarity metrics
- `GET /api/snapshots` — List SQLite snapshots and branches for a workspace
- `GET /api/snapshots/timeline` — Chronological snapshot lineage with branch lanes, DAG depth, fork points, branch heads, and parent token deltas (optional `branch_name` filter)
- `POST /api/snapshots` — Commit a new `GraphSnapshot` to SQLite (`LOOM_DB_PATH` or `backend/data/loom_ledger.db`)
- `GET /api/snapshots/{snapshot_id}` — Fetch full snapshot payload (optional `workspace_id` query param)
- `POST /api/snapshots/{snapshot_id}/fork` — Fork a named branch from an existing snapshot
- `POST /api/snapshots/diff` — Compare a snapshot against another snapshot or live canvas state
- `DELETE /api/snapshots/{snapshot_id}` — Delete a snapshot from the ledger (optional `workspace_id` query param)
- `POST /api/branches/checkout` — Set the workspace's active branch and return its head `GraphSnapshot`
- `POST /api/branches/rename` — Rename a non-`main` branch across all snapshots and active workspace state
- `DELETE /api/branches` — Delete all snapshots on a non-`main` branch (`workspace_id`, `branch_name` query params), falling back active branch to `main`
- `GET /api/evals/suites` — List persisted eval suites (seeded with `suite_rbi_baseline`)
- `POST /api/evals/suites` — Create a new eval suite with test cases and weighted assertions (supports `case_sensitive` on `contains`, `not_contains`, and `regex`)
- `POST /api/evals/suites/validate` — Pre-flight validate suite drafts (duplicate IDs, invalid regex, negative bounds, missing reference outputs)
- `POST /api/evals/suites/{suite_id}/duplicate` — Duplicate an existing eval suite under a new ID
- `GET /api/evals/suites/{suite_id}/stats` — Aggregate per-case pass rates, flakiness flags, and assertion pass rates across saved runs
- `GET /api/evals/suites/{suite_id}` — Fetch a single eval suite (optional `workspace_id` query param)
- `PUT /api/evals/suites/{suite_id}` — Update eval suite metadata, cases, or assertions (optional `workspace_id` query param)
- `DELETE /api/evals/suites/{suite_id}` — Delete an eval suite (optional `workspace_id` query param)
- `POST /api/evals/run` — Execute a suite across `live_canvas`, `snapshot`, and/or `branch_head` targets and persist the scoring matrix run
- `GET /api/evals/runs` — List paginated eval run summaries (`workspace_id`, `suite_id`, `limit`, `offset`, `total_count`)
- `GET /api/evals/runs/{run_id}` — Fetch full eval run payload including matrix cells and assertion breakdowns (optional `workspace_id` query param)
- `GET /api/evals/runs/{run_id}/export` — Download a run as RFC-4180 CSV (`format=csv`, formula-injection safe) or Markdown (`format=markdown`)
- `DELETE /api/evals/runs/{run_id}` — Delete a persisted eval run (optional `workspace_id` query param)
- `POST /api/evals/compare` — Compare baseline vs. candidate eval runs and report `regressed`/`improved`/`unchanged`/`new`/`removed` items
- `POST /api/evals/compare/gate` — Evaluate CI regression gate thresholds (`max_regressed`, `min_pass_rate`, `min_avg_score`)

## Environment Variables
- `LOOM_DB_PATH` — Optional path to the SQLite ledger database (default: `backend/data/loom_ledger.db`)
- `GEMINI_API_KEY` — Optional Google AI Studio API key for live Gemini inference
- `GEMINI_DEFAULT_MODEL` — Default Gemini model (default: `gemini-2.5-flash`)
- `GROQ_API_KEY` — Optional Groq API key for live OpenAI-compatible inference
- `GROQ_DEFAULT_MODEL` — Default Groq model (default: `llama-3.3-70b-versatile`)
- `OLLAMA_BASE_URL` — Base URL for the local Ollama daemon (default: `http://127.0.0.1:11434`)
- `OLLAMA_CONNECT_TIMEOUT_SECONDS` — Connect timeout for fast local fallback (default: `1.5`)
- `OLLAMA_READ_TIMEOUT_SECONDS` — Stream read timeout (default: `30.0`)
- `LOOM_MOCK_TOKEN_DELAY_MS` — Inter-token delay in milliseconds during fallback streaming (default: `15`; set to `0` in tests)
- `LOOM_ALLOWED_ORIGINS` — Comma-separated CORS origins (default: `http://localhost:5173,http://127.0.0.1:5173`; credentials are disabled automatically if `*` is specified)
- `LOOM_RATE_LIMIT_PER_MIN` — Optional per-IP requests/min limit for inference and attribution endpoints (default: `0`, disabled)
- `LOOM_SKIP_DOTENV` — Set to `1`, `true`, or `yes` to skip loading repo-root `.env` on startup (default: unset)
- `LLAMA_GGUF_PATH` — Optional path to a local GGUF model when `llama-cpp-python` is installed
