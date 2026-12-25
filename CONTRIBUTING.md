# Contributing to Loom (ContextGraph)

Thanks for your interest in contributing to **Loom**! Whether you're fixing a bug, adding an LLM provider adapter, improving the 2D/3D spatial canvas, or tightening tests, PRs and issues are very welcome.

## Quick Local Setup

### 1. Backend (FastAPI + Python 3.12)
```bash
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (React 19 + Vite + TypeScript)
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Copy `.env.example` to `.env` if you want to test live **Gemini**, **Groq**, or local **Ollama** inference (leaving keys blank runs in deterministic fallback mode).

## Running Tests Before Opening a PR

```bash
# Backend pytest suite
python3 -m pytest -v backend/tests

# Frontend unit tests & TypeScript production build
cd frontend
npm test
npm run build
```

## Pull Request Guidelines
1. Fork the repository and create a descriptive branch (`feat/...`, `fix/...`, `docs/...`).
2. Keep changes focused and preserve both themes:
   - **Dark Mode (`data-theme="dark"`):** Obsidian Atelier glassmorphic palette.
   - **Light Mode (`data-theme="light"`):** Strict 50/50 `#000000` / `#FFFFFF` technical brutalist styling.
3. Never commit `.env` files, API keys, or local SQLite database files.
4. Ensure both CI checks (**Backend Tests** and **Frontend Tests & Build**) pass.

## Looking for a Place to Start?
Browse open tickets in the **Issues** tab labeled `good first issue` — great starting points include new LLM provider adapters in `backend/app/inference.py`, DAG export utilities, and canvas keyboard shortcuts.
