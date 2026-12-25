<div align="center">

# Loom (ContextGraph)

**Figma meets an LLM interpretability engine.**  
A spatial 2D/3D developer workbench for visual context packing, non-destructive prompt muting & branching, leave-one-out token attribution, time-travel history scrubbing, automated eval suites, and Radix KV-cache inspection.

`v0.6.0` · `MIT License` · `React 19 + React Flow + Three.js` · `FastAPI + SQLite` · `Gemini / Groq / Ollama`

<!-- Drag a 10–15s .mp4 or .gif screen recording here in GitHub's README editor to replace the static banner -->
<img src="docs/social-preview.svg" alt="Loom ContextGraph Spatial Prompt & Context Debugger" width="100%" />

</div>

---

## Why Loom?

Debugging long prompts and RAG pipelines in raw text editors hides which context chunks actually drive an LLM's output. **Loom** turns your prompt into an interactive spatial DAG where you can:

- **Compile & budget context visually:** Topological DAG compilation (System → Context → Memory → Prompt) with real-time token budgeting and non-destructive node muting.
- **Measure exact influence:** One-click **leave-one-out ablation** scores every upstream node and renders D3 perceptual (`Inferno` / `Turbo` / `Classic`) token attention heatmaps directly inside each card and along glowing signal edges.
- **Prune hallucinations & inspect KV reuse:** Streams token logprobs, flags low-confidence tokens (`p < 0.35`) with one-click undoable pruning, and visualizes prefix reuse in a **RadixAttention KV-cache tree**.
- **Fork, diff, time-travel & evaluate:** Spawn side-by-side A/B `DiffForkNode` comparisons, scrub across SQLite branch lineage in a floating Time-Travel bar, and run weighted Case × Target regression eval suites with CI gating.
- **Switch themes & dimensions:** Toggle between **Obsidian Atelier** (dark glassmorphic HUD) and a **50/50 pure black & white brutalist** light mode, or flip the entire graph into an interactive **React Three Fiber 3D spatial view**.
- **Works anywhere:** Supports live **Google Gemini API**, **Groq Cloud API**, local **Ollama**, optional `llama-cpp-python`, and a zero-dependency **deterministic fallback** engine for instant demos.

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

### 1. Backend (FastAPI)
```bash
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (React + Vite)
```bash
cd frontend
npm install
npm run dev
```

Visit `http://localhost:5173`.

### 3. Live Cloud or Local Models (Optional)
Copy [.env.example](.env.example) to `.env` and set **any** of:
- `GEMINI_API_KEY` — live Google Gemini (`gemini-2.5-flash`, `gemini-2.0-flash`)
- `GROQ_API_KEY` — live Groq Cloud (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`)
- `OLLAMA_BASE_URL` — local Ollama (`llama3.2:1b`, `mistral:7b`, `qwen2.5:1.5b`)
- Leave all blank to run in zero-cost deterministic context-grounded fallback mode.

### 4. One-Container Docker Deploy
```bash
docker build -t loom-context-canvas .
docker run -p 8000:8000 -e GEMINI_API_KEY="your_key" loom-context-canvas
```
Includes a pre-configured [render.yaml](render.yaml) Blueprint and multi-stage [Dockerfile](Dockerfile) for single-service deployment.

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
