<div align="center">

# Loom (ContextGraph)

**Figma meets an LLM interpretability engine.**  
A spatial 2D/3D developer workbench for visual context packing, non-destructive prompt muting & branching, leave-one-out token attribution, time-travel history scrubbing, automated eval suites, and Radix KV-cache inspection.

**[Launch Live Demo](https://loom-context-canvas.onrender.com/)**

[![CI](https://github.com/kishorm3795/context-canvas/actions/workflows/ci.yml/badge.svg)](https://github.com/kishorm3795/context-canvas/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/kishorm3795/context-canvas?style=flat)](https://github.com/kishorm3795/context-canvas/stargazers)
![Version](https://img.shields.io/badge/version-0.6.0-22D3EE)
![Stack](https://img.shields.io/badge/stack-React%2019%20%7C%20FastAPI%20%7C%20SQLite-A78BFA)

<img src="docs/loom-demo.gif" alt="Loom ContextGraph 7-Chapter Interactive Walkthrough Demo" width="100%" />

> **Demo note:** The animation above is a synthesized 7-chapter walkthrough. Live API demos work out of the box in zero-cost deterministic fallback mode, or with your own Gemini, Groq, or local Ollama model.

</div>

---

## Why Loom?

Debugging long prompts and RAG pipelines in raw text editors hides which context chunks actually drive an LLM's output. **Loom** turns your prompt into an interactive spatial DAG where you can:

- **Compile & budget context visually:** Topological DAG compilation (System → Context → Memory → Prompt) with real-time token budgeting and non-destructive node muting.
- **Measure exact influence:** One-click **leave-one-out ablation** scores every upstream node and renders D3 perceptual (`Inferno` / `Turbo` / `Classic`) token attention heatmaps directly inside each card and along glowing signal edges.
- **Prune hallucinations & inspect KV reuse:** Streams token logprobs, flags low-confidence tokens (`p < 0.35`) with one-click undoable pruning, and visualizes prefix reuse in a **RadixAttention KV-cache tree**.
- **Fork, diff, time-travel & evaluate:** Spawn side-by-side A/B `DiffForkNode` comparisons, scrub across SQLite branch lineage in a floating Time-Travel bar, run weighted Case × Target regression eval suites with flakiness stats, paginated history & CI gating, and copy compiled prompts as **cURL / Python / TypeScript**.
- **Starter templates & JSON import:** Load built-in presets (*RAG Hallucination Debug*, *Prompt Injection Guardrail*, *Codebase Context Packing*) or paste OpenAI/Groq/Ollama `messages` JSON directly onto the canvas.
- **Switch themes & dimensions:** Toggle between **Obsidian Atelier** (dark glassmorphic HUD) and a **50/50 pure black & white brutalist** light mode, or flip the entire graph into an interactive **React Three Fiber 3D spatial view**.
- **Works anywhere:** Supports live **Google Gemini API**, **Groq Cloud API**, local **Ollama**, optional `llama-cpp-python`, and a zero-dependency **deterministic fallback** engine for instant demos.

### How Loom Compares
| Capability | Loom (ContextGraph) | Promptfoo | LangSmith / Arize Phoenix |
| --- | :---: | :---: | :---: |
| Spatial 2D/3D DAG prompt & context canvas | Yes | — | — |
| Non-destructive node muting & live token budget | Yes | — | — |
| Leave-one-out ablation & token heatmaps | Yes | — | Partial |
| Local-first SQLite branching & time-travel scrubber | Yes | — | Trace logs |
| Automated eval matrix & CI regression gate | Yes | Yes | Yes |
| Zero-cost offline deterministic fallback mode | Yes | — | — |

> **Transparency on telemetry:** Native token `logprobs` are parsed when returned by Ollama or supported Groq models (with automatic HTTP 400 retry fallback). When running Gemini, offline fallback, or models without native logprobs, displayed token probabilities and the in-memory RadixAttention prefix tree are **heuristic / simulated** visualizations rather than raw GPU KV-cache tensors.

---

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         FRONTEND (React + Vite)                         │
│  ┌───────────────────────────────┐   ┌───────────────────────────────┐  │
│  │   2D/3D Spatial Canvas        │   │   HUD Drawers (Inspector,     │  │
│  │   (React Flow + R3F / Drei)   │   │   Time-Travel, Ledger, Evals) │  │
│  └───────────────┬───────────────┘   └───────────────┬───────────────┘  │
│                  └─────────────────┬─────────────────┘                  │
│                      Zustand + Zundo Graph Store                        │
└────────────────────────────────────┼────────────────────────────────────┘
                                     │ REST + SSE
┌────────────────────────────────────▼────────────────────────────────────┐
│                       BACKEND (FastAPI + Python)                        │
│  ┌───────────────────────────────┐   ┌───────────────────────────────┐  │
│  │   DAG Compiler & Context      │   │   Attribution, Diff, Eval &   │  │
│  │   Assembler (Kahn's Algo)     │   │   Radix KV-Cache Engines      │  │
│  └───────────────┬───────────────┘   └───────────────┬───────────────┘  │
│            Inference Router (Gemini / Groq / Ollama / Fallback)         │
│                  ┌─────────────────┴─────────────────┐                  │
│                  │   SQLite Snapshot & Eval Ledger   │                  │
│                  └───────────────────────────────────┘                  │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Quick Start

### One-Command Quick Start (Docker Compose)
```bash
git clone https://github.com/kishorm3795/context-canvas.git
cd context-canvas
docker compose up --build
```
Open `http://localhost:8000` (includes a persistent `loom_data` volume for SQLite snapshots, branches, and eval runs). Pass `GEMINI_API_KEY` or `GROQ_API_KEY` in your shell or `.env` for live cloud models — leave blank for zero-cost fallback mode.

The unauthenticated dashboard is published on loopback only. Compose maps `host.docker.internal` to the Docker host gateway, including on Linux Docker Engine. When using host Ollama, keep the default `OLLAMA_BASE_URL=http://host.docker.internal:11434` (a copied `.env.example` may otherwise point to loopback inside the container). Ollama must listen on an address reachable from the container; do not expose it publicly.

Compose also accepts `LOOM_RATE_LIMIT_PER_MIN` (default 60, 0 disables), `OLLAMA_CONNECT_TIMEOUT_SECONDS` (1.5), `OLLAMA_READ_TIMEOUT_SECONDS` (30) and `LLAMA_GGUF_PATH` (optional path inside the container; the optional backend and model must be available there).

### Local Development Setup

#### 1. Backend (FastAPI)
```bash
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

#### 2. Frontend (React + Vite)
```bash
cd frontend
npm install
npm run dev
```

Visit `http://localhost:5173`.

#### 3. Live Cloud or Local Models (Optional)
Copy [.env.example](.env.example) to `.env` and set **any** of:
- `GEMINI_API_KEY` — live Google Gemini (`gemini-2.5-flash`, `gemini-2.0-flash`)
- `GROQ_API_KEY` — live Groq Cloud (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`)
- `OLLAMA_BASE_URL` — local Ollama (`llama3.2:1b`, `mistral:7b`, `qwen2.5:1.5b`)
- Leave all blank to run in zero-cost deterministic context-grounded fallback mode.

#### 4. Standalone Docker Build
```bash
docker build -t loom-context-canvas .
docker run -p 127.0.0.1:8000:8000 -v loom_data:/app/backend/data -e GEMINI_API_KEY="your_key" loom-context-canvas
```
Includes a pre-configured [render.yaml](render.yaml) Blueprint, [docker-compose.yml](docker-compose.yml), and multi-stage non-root [Dockerfile](Dockerfile) for single-service deployment.

> **Render free tier storage note:** The `render.yaml` Blueprint uses `plan: free` with no persistent disk mounted at `/app/backend/data`. Storage is ephemeral—every restart or redeploy wipes all SQLite snapshots, branches, eval suites, and eval runs (suitable for demos only). For persistent storage, attach a disk or deploy with `docker compose` (which mounts the `loom_data` volume).

> **Security note:** Do not expose an unauthenticated deployment backed by paid cloud API keys to the public internet without upstream auth and rate limiting. See [SECURITY.md](SECURITY.md).

## Keyboard Shortcuts
- `?` — Open keyboard shortcuts dialog
- `Cmd/Ctrl + Z` / `Cmd/Ctrl + Shift + Z` (or `Y`) — Undo / redo canvas edits
- `Alt + Shift + A` — Auto-arrange DAG nodes (2D view)
- `Alt + Shift + T` — Toggle Obsidian Dark / Brutalist Light theme
- `Cmd/Ctrl + V` — Paste images or files when focused in Quick Ask

---

## Implemented Capabilities (Phases 1–6)

- **Phase 1 — Spatial DAG Compiler:** Kahn's topological sort (`backend/app/graph_compiler.py`), non-destructive muting, token budget metering, and custom glassmorphic nodes (`SystemNode`, `ContextNode`, `MemoryNode`, `PromptNode`, `LLMNode`).
- **Phase 2 — Diff / Fork & SQLite Snapshot Ledger:** Immutable DAG snapshots & branching (`backend/app/ledger.py`), inline word/line diff hunks & composite semantic similarity (`backend/app/diff_engine.py`), `DiffForkNode`, and `LedgerDrawer`.
- **Phase 3 — Live Streaming & Leave-One-Out Attribution:** SSE streaming (`backend/app/inference.py`) with Gemini, Groq, Ollama, and automatic fallback, plus ablation attribution (`backend/app/attribution.py`) and inline `TokenHeatmap`.
- **Phase 4 — Time-Travel Scrubber & Branch Lineage:** Chronological DAG timeline with SVG branch lanes, Bézier cross-branch edges, token sparkline, playback (`1x`/`2x`), and non-destructive preview mode (`TimeTravelBar`).
- **Phase 5 — Automated Eval & Regression Suite:** 7 weighted assertion types (`contains`, `not_contains`, `regex`, `max_tokens`, `min_tokens`, `similarity_to_reference`, `json_valid`), multi-target Case × Target matrices, regression diffing, CI gates, and CSV/Markdown export (`EvalDrawer`).
- **Phase 6 — 3D Spatial View, Zundo Undo/Redo, Logprobs & Radix KV-Cache:** Lazy React Three Fiber / Drei 3D canvas (`SpatialScene3D`), temporal `Cmd/Ctrl+Z` undo/redo, D3 perceptual heatmaps (`Inferno`, `Turbo`, `Classic`), low-probability hallucination pruning, and RadixAttention prefix-tree inspection.

---

## Testing & CI

```bash
# Backend pytest suite
python3 -m pytest -v backend/tests

# Frontend unit tests & production build
cd frontend
npm test
npm run build
```

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the backend `pytest` suite (Python 3.12) and frontend tests + production build (Node 22) on every push and pull request to `main`.

## License

Released under the [MIT License](LICENSE).
