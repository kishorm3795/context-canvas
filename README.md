# Loom (ContextGraph) — Spatial Canvas & Node-Based Prompt/Context Debugger

> **Figma meets an LLM interpretability engine.**  
> A local-first, dark-mode developer workbench for visualizing context packing, non-destructive prompt tuning (muting/branching), and leave-one-out attribution.

---

## 1. System Architecture Overview

Loom splits into:
- **Backend (`backend/`):** FastAPI asynchronous context compilation engine, topological DAG sorter, token budgeting calculations, and local inference/telemetry hooks.
- **Frontend (`frontend/`):** Spatial canvas powered by React Flow (`@xyflow/react`), custom glassmorphic telemetry nodes, and dynamic vector glowing edges with attribution shaders.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         FRONTEND (React + Vite)                         │
│  ┌───────────────────────────────┐   ┌───────────────────────────────┐  │
│  │   Spatial Canvas (React Flow  │   │   Inspector & Token Heatmap   │  │
│  │   / Custom WebGL 2D Viewport) │   │   Drawer (Glassmorphic HUD)   │  │
│  └───────────────┬───────────────┘   └───────────────┬───────────────┘  │
│                  └─────────────────┬─────────────────┘                  │
│                            Zustand Graph Store                          │
└────────────────────────────────────┼────────────────────────────────────┘
                                     │ REST + SSE / WebSocket
┌────────────────────────────────────▼────────────────────────────────────┐
│                       BACKEND (FastAPI + Python)                        │
│  ┌───────────────────────────────┐   ┌───────────────────────────────┐  │
│  │   DAG Compiler & Context      │   │   Attribution & Logit Engine  │  │
│  │   Assembler (Token Budgeting) │   │   (Leave-One-Out / Attention) │  │
│  └───────────────┬───────────────┘   └───────────────┬───────────────┘  │
│                  └─────────────────┬─────────────────┘                  │
│                     Inference Adapter (Ollama / Llama)                  │
│                  ┌─────────────────┴─────────────────┐                  │
│                  │   SQLite / JSON Snapshot Ledger   │                  │
│                  └───────────────────────────────────┘                  │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Implemented Foundation (Phase 1 Baseline)

- **Topological DAG Context Compiler:**
  - Implements Kahn's algorithm in `backend/app/graph_compiler.py`
  - Sorts System Persona -> Weighted Context Chunks -> Memory Checkpoints -> Active User Instruction
  - Handles non-destructive node muting (omits muted chunks from prompt while tracking token savings)
  - Real-time token budgeting and threshold warning calculations
- **Spatial React Flow Canvas:**
  - `SystemNode`: Pinned system constraints with token badge
  - `ContextNode`: RAG chunk with mute toggle, weight sensitivity slider, and influential token highlights
  - `PromptNode`: Active user instruction with live token counts
  - `LLMNode`: Model selector, TTFT & tok/s telemetry badges, streaming output viewer, leave-one-out attribution trigger
  - `GlowingEdge`: SVG shader edge shifting from Cyan to Amber/Crimson based on attribution influence
  - `HeaderBar`: Live token budget meter (Emerald -> Amber -> Crimson)
  - `InspectorDrawer`: Collapsible assembled prompt and node breakdown inspector
- **Design System:** Full specification in `design-system.md` adhering to Dark Obsidian Glassmorphism and technical HUD aesthetics.

## 2.1 Implemented Phase 2 (Diff / Fork Nodes & SQLite Snapshot Ledger)

- **SQLite Snapshot & Branch Ledger (`backend/app/ledger.py`):**
  - Persists immutable DAG snapshots (`nodes`, `edges`, edge handles, parent lineage, branch names, and token budgets) in SQLite (`backend/data/loom_ledger.db` or `LOOM_DB_PATH`).
  - Exposes `/api/snapshots`, `/api/snapshots/{id}`, `/api/snapshots/{id}/fork`, and `/api/snapshots/diff` endpoints for committing, restoring, forking branches, and diffing snapshots against saved states or the live canvas.
- **Branch Diff & Semantic Similarity Engine (`backend/app/diff_engine.py`):**
  - Computes inline word/line diff hunks (`equal`, `insert`, `delete`), token deltas, unique added/removed terms, and composite semantic similarity scores via `POST /api/diff`.
  - Upgraded `DAGCompiler` (`backend/app/graph_compiler.py`) to exclude `diff_fork` sinks from prompt injection and compute isolated `branch_compilations` per `llm_runner` ancestor subgraph.
- **Frontend Diff, Memory & Ledger HUD (`frontend/src/`):**
  - `DiffForkNode`: Dual-input (`branch_a` / `branch_b`) violet comparison node supporting unified inline diff & split A/B views, word/line granularity, Output vs. Compiled Prompt modes, and semantic similarity telemetry.
  - `MemoryNode`: Dedicated node component for `memory_state` checkpoints with mute toggle and branch forking.
  - `CanvasToolbar` & `LedgerDrawer`: Floating node creation palette and slide-over SQLite history/branch manager with one-click snapshot restore, branch fork, and live canvas diffing.

## 2.2 Implemented Phase 3 (Live Ollama Streaming & Leave-One-Out Attribution)

- **SSE Streaming & Fallback (`backend/app/inference.py`):** Streams tokens via `POST /api/inference/stream` from local Ollama with automatic deterministic fallback when Ollama is unreachable or fails mid-stream.
- **Attribution & Attention Heatmaps (`backend/app/attribution.py`, `frontend/src/components/canvas/TokenHeatmap.tsx`):** Leave-one-out ablation across active upstream inputs via `POST /api/attribution`, updating `GlowingEdge` scores, upstream inline heatmaps, and the Inspector's Attribution & Heatmap tab.

## 2.3 Implemented Phase 4 (Time-Travel Scrubber & Branch Lineage)

- **Chronological Timeline & Branch APIs (`backend/app/ledger.py`, `backend/app/main.py`):**
  - `GET /api/snapshots/timeline` returns oldest-to-newest snapshot entries with cycle-safe DAG depth, deterministic branch lane assignments, fork points, branch heads, and token deltas from parent.
  - `POST /api/branches/checkout`, `POST /api/branches/rename`, and `DELETE /api/branches` provide full workspace branch switching and safe management (protecting `main`).
- **Time-Travel Scrubber Dock (`frontend/src/components/hud/TimeTravelBar.tsx`, `frontend/src/utils/timelineMath.ts`):**
  - Floating top-center scrubber with SVG branch lineage lanes, smooth Bézier cross-branch edges, mini token-budget sparkline, playback controls (`1x`/`2x`), keyboard navigation (`←`/`→`/`Space`/`Esc`), and cached zero-latency scrubbing.
  - Non-destructive preview mode stashes uncommitted live canvas edits so users can inspect history, diff any snapshot against the live buffer, fork a new branch from any historical point, restore a snapshot permanently, or return cleanly to live edits.
- **Branch Manager in `LedgerDrawer`:** Adds branch checkout/rename/delete controls and per-snapshot scrub shortcuts.

## 2.4 Implemented Phase 5 (Automated Eval & Regression Suite)

- **Deterministic Assertion & Regression Engine (`backend/app/eval_engine.py`):**
  - Supports 7 weighted assertion types (`contains`, `not_contains`, `regex`, `max_tokens`, `min_tokens`, `similarity_to_reference`, and `json_valid` including fenced JSON) with optional `case_sensitive` matching, safe invalid-regex handling, `DAGCompiler`-isolated prompt overrides, suite draft validation, flaky-case stats aggregation, formula-safe CSV/Markdown export, and CI-style regression gating.
  - Executes multi-target Case × Target matrices across `live_canvas`, `snapshot`, and `branch_head` targets via live Ollama with automatic deterministic fallback, and compares baseline vs. candidate runs to flag `regressed`, `improved`, `unchanged`, `new`, and `removed` items.
- **SQLite Eval Persistence & APIs (`backend/app/ledger.py`, `backend/app/main.py`):**
  - Persists `eval_suites` (seeded with `suite_rbi_baseline`) and `eval_runs` in SQLite and exposes `/api/evals/suites` (CRUD, `validate`, `duplicate`, `stats`), `/api/evals/run`, paginated `/api/evals/runs` (with `/export?format=csv|markdown`), `/api/evals/compare`, and `/api/evals/compare/gate` (`version: "0.5.0"`).
- **Eval & Regression Suite HUD (`frontend/src/components/hud/EvalDrawer.tsx`, `frontend/src/utils/evalMath.ts`):**
  - Right-side obsidian glassmorphic drawer (`Evals` toggle in `HeaderBar`, mutually exclusive with `LedgerDrawer`) featuring a searchable/filterable Case × Target scoring matrix with cell inspection & one-click `DiffForkNode` spawning, a Suite/Assertion builder with validation, cloning & case-sensitive toggles, persisted Run History, Regression Diff & CI Gate verdict viewer, and CSV/Markdown report export.

## 2.5 Implemented Phase 6 (3D Spatial View, Zundo Undo/Redo, Logprobs & Radix KV-Cache)

- **Hybrid 2D/3D Spatial Canvas (`frontend/src/components/canvas/SpatialScene3D.tsx`):**
  - Toggle between the React Flow 2D editor (with optional CSS perspective tilt) and a lazy-loaded **React Three Fiber + Drei** WebGL view featuring frosted-glass 3D node slabs, interactive `<Html>` cards, `<Line>` cubic Bézier attention arcs with signal pulses, and `<OrbitControls>`.
- **Temporal Undo/Redo (`zundo` in `frontend/src/store/useGraphStore.ts`):**
  - Tracks graph `{ nodes, edges }` history (limit 50, paused during streaming ticks) with `Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`, and HeaderBar Undo/Redo buttons.
- **Token Logprobs, D3 Perceptual Heatmaps & Hallucination Pruning (`backend/app/inference.py`, `frontend/src/utils/colorScales.ts`):**
  - Requests Ollama `logprobs: true` + `top_logprobs` and streams `{ token, logprob, prob, top_alternatives, is_hallucination_risk, kv_cache_id }` over SSE (with calibrated deterministic fallback when Ollama is offline or omits logprobs).
  - Maps heatmaps through **d3-scale / d3-interpolate** (`inferno`, `turbo`, `classic`), highlights low-confidence tokens (`p < 0.35`) in crimson wavy underline, and adds one-click undoable **Prune risk** in `LLMNode`.
- **RadixAttention Prefix Tree & Optional `llama-cpp-python` Discovery (`backend/app/radix_cache.py`, `backend/app/main.py`):**
  - Exposes `/api/radix/tree`, `/api/radix/insert`, `/api/radix/fork`, `/api/radix/nodes/{node_id}`, `/api/radix/clear`, and `/api/inference/backends` (`version: "0.6.0"`), with a **Radix KV** tab in `InspectorDrawer`.
  - Automatically detects optional `llama-cpp-python` + `LLAMA_GGUF_PATH` without requiring C++ build dependencies.

---

## 3. Getting Started

### Backend
```bash
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```

Visit `http://localhost:5173` to explore the spatial prompt canvas.

See [.env.example](.env.example) for optional backend environment variables (`LOOM_DB_PATH`, `OLLAMA_BASE_URL`, timeouts, and `LOOM_MOCK_TOKEN_DELAY_MS`).

---

## 4. Testing & CI

```bash
# Backend (works from repo root or backend/ via backend/pytest.ini)
python3 -m pytest -v backend/tests

# Frontend unit tests & production build
cd frontend
npm test
npm run build
```

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the backend `pytest` suite (Python 3.12) and frontend tests + build (Node 22) on every push and pull request to `main`.
