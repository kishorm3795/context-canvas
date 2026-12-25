import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  Play,
  Gauge,
  Database,
  FlaskConical,
  History,
  Save,
  GitBranch,
  Check,
  Radio,
  AlertTriangle,
  Box,
  Undo2,
  Redo2,
  Palette,
  Sun,
  Moon,
  Film,
} from 'lucide-react';
import { useStore } from 'zustand';
import { useGraphStore } from '../../store/useGraphStore';
import type { HeatmapPalette } from '../../types/graph';

const PALETTE_CYCLE: HeatmapPalette[] = ['inferno', 'turbo', 'classic'];

const LoomMark: React.FC = () => (
  <div className="relative w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-400/20 via-sky-500/15 to-purple-500/25 border border-cyan-400/35 flex items-center justify-center shrink-0 shadow-[0_0_20px_-4px_rgba(34,211,238,0.4)]">
    <svg
      viewBox="0 0 24 24"
      className="w-4 h-4 text-cyan-300"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M3.5 12h4M16.5 12h4M12 3.5v4M12 16.5v4" />
      <circle cx="12" cy="12" r="8.25" stroke="#A78BFA" strokeOpacity="0.55" strokeWidth="1.25" />
    </svg>
  </div>
);

export interface HeaderBarProps {
  onOpenDemo?: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({ onOpenDemo }) => {
  const totalTokens = useGraphStore((s) => s.totalTokens);
  const maxLimit = useGraphStore((s) => s.maxContextLimit);
  const isCompiling = useGraphStore((s) => s.isCompiling);
  const compileGraph = useGraphStore((s) => s.compileGraph);

  const activeBranch = useGraphStore((s) => s.activeBranch);
  const activeSnapshotId = useGraphStore((s) => s.activeSnapshotId);
  const isDirty = useGraphStore((s) => s.isDirty);
  const snapshots = useGraphStore((s) => s.snapshots);
  const isLedgerOpen = useGraphStore((s) => s.isLedgerOpen);
  const setLedgerOpen = useGraphStore((s) => s.setLedgerOpen);
  const isEvalOpen = useGraphStore((s) => s.isEvalOpen);
  const setEvalOpen = useGraphStore((s) => s.setEvalOpen);
  const evalSuites = useGraphStore((s) => s.evalSuites);
  const activeEvalRun = useGraphStore((s) => s.activeEvalRun);
  const isTimelineOpen = useGraphStore((s) => s.isTimelineOpen);
  const setTimelineOpen = useGraphStore((s) => s.setTimelineOpen);
  const isTimeTraveling = useGraphStore((s) => s.isTimeTraveling);
  const saveSnapshot = useGraphStore((s) => s.saveSnapshot);
  const activeInferenceMode = useGraphStore((s) => s.activeInferenceMode);
  const lastFallbackReason = useGraphStore((s) => s.lastFallbackReason);
  const streamingNodeIds = useGraphStore((s) => s.streamingNodeIds);
  const theme = useGraphStore((s) => s.theme);
  const toggleTheme = useGraphStore((s) => s.toggleTheme);
  const viewMode = useGraphStore((s) => s.viewMode);
  const setViewMode = useGraphStore((s) => s.setViewMode);
  const tilt3d = useGraphStore((s) => s.tilt3d);
  const setTilt3d = useGraphStore((s) => s.setTilt3d);
  const heatmapPalette = useGraphStore((s) => s.heatmapPalette);
  const setHeatmapPalette = useGraphStore((s) => s.setHeatmapPalette);
  const pastCount = useStore(useGraphStore.temporal, (s) => s.pastStates.length);
  const futureCount = useStore(useGraphStore.temporal, (s) => s.futureStates.length);

  const cyclePalette = () => {
    const idx = PALETTE_CYCLE.indexOf(heatmapPalette);
    setHeatmapPalette(PALETTE_CYCLE[(idx + 1) % PALETTE_CYCLE.length]);
  };

  const [justSaved, setJustSaved] = useState(false);
  const compileBtnRef = useRef<HTMLButtonElement>(null);
  const isAnyStreaming = Object.values(streamingNodeIds).some(Boolean);
  const isLight = theme === 'light';

  useEffect(() => {
    const el = compileBtnRef.current;
    if (!el || isLight) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const canHover = window.matchMedia?.('(hover: hover)').matches;
    if (reduce || !canHover) return;

    const xTo = gsap.quickTo(el, 'x', { duration: 0.35, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.35, ease: 'power3.out' });

    const onMove = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      xTo((e.clientX - (rect.left + rect.width / 2)) * 0.14);
      yTo((e.clientY - (rect.top + rect.height / 2)) * 0.18);
    };
    const onLeave = () => {
      xTo(0);
      yTo(0);
    };

    el.addEventListener('mousemove', onMove);
    el.addEventListener('mouseleave', onLeave);
    return () => {
      el.removeEventListener('mousemove', onMove);
      el.removeEventListener('mouseleave', onLeave);
    };
  }, [isLight]);

  const usagePercent = Math.min(100, Math.round((totalTokens / maxLimit) * 100));

  let budgetBarGradient = 'from-emerald-400 to-cyan-400';
  let budgetTextColor = 'text-emerald-300';
  if (usagePercent > 75) {
    budgetBarGradient = 'from-amber-400 to-orange-400';
    budgetTextColor = 'text-amber-300';
  }
  if (usagePercent > 90) {
    budgetBarGradient = 'from-rose-500 to-pink-500';
    budgetTextColor = 'text-rose-300';
  }

  const handleQuickSave = async () => {
    const saved = await saveSnapshot(`Checkpoint (${totalTokens}t)`);
    if (saved) {
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1800);
    }
  };

  if (isLight) {
    const navBtnBase =
      'flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono uppercase tracking-[0.08em] transition-colors whitespace-nowrap border border-transparent text-black hover:bg-black hover:text-white';

    return (
      <header className="gsap-header h-14 px-4 flex items-center justify-between gap-3 z-20 select-none font-mono bg-white border-b-[1.5px] border-black">
        {/* Left: Terminal Brand Mark + Branch + Engine Status */}
        <div className="flex items-center gap-3 min-w-0 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="px-2 py-1 text-xs font-bold tracking-[0.14em] border-[1.5px] bg-black text-white border-black">
              &gt;_ LOOM_
            </div>
            <span className="text-[10px] px-1.5 py-0.5 border border-black text-black">v0.6</span>
          </div>

          <span className="text-black/30 hidden lg:inline">|</span>

          <button
            type="button"
            onClick={() => setLedgerOpen(!isLedgerOpen)}
            title="Open Snapshot Ledger & Branches"
            className="hidden lg:flex items-center gap-1.5 text-[11px] px-2 py-1 border border-black/40 text-black hover:bg-black hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <GitBranch className="w-3 h-3 shrink-0" />
            <span className="font-semibold">{activeBranch}</span>
            {activeSnapshotId && (
              <>
                <span className="opacity-50">/</span>
                <span className="opacity-80">{activeSnapshotId}</span>
              </>
            )}
            {isTimeTraveling && (
              <span className="text-[9px] font-bold uppercase px-1 bg-amber-400 text-black">
                PREVIEW
              </span>
            )}
            {isDirty && !isTimeTraveling && <span className="w-1.5 h-1.5 inline-block bg-black" />}
          </button>

          {activeInferenceMode === 'ollama' || activeInferenceMode === 'gemini' || activeInferenceMode === 'groq' ? (
            <div className="hidden xl:inline-flex items-center gap-1.5 text-[10px] px-2 py-1 border border-black text-black whitespace-nowrap shrink-0 uppercase">
              <Radio className={`w-3 h-3 shrink-0 ${isAnyStreaming ? 'motion-safe:animate-pulse' : ''}`} />
              <span className="font-bold">{activeInferenceMode}</span>
            </div>
          ) : activeInferenceMode === 'fallback' ? (
            <div
              title={lastFallbackReason || 'Ollama unreachable — deterministic fallback mode active'}
              className="hidden xl:inline-flex items-center gap-1.5 text-[10px] px-2 py-1 border border-black text-black cursor-help whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>FALLBACK</span>
            </div>
          ) : (
            <div className="hidden xl:inline-flex items-center gap-1.5 text-[10px] px-2 py-1 border border-black/30 text-black/75 whitespace-nowrap shrink-0">
              <span>SYS:READY</span>
            </div>
          )}
        </div>

        {/* Center: Monochrome Token Budget Bar */}
        <div className="hidden md:flex items-center gap-2.5 max-w-[230px] w-full min-w-[150px]">
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between text-[10px] mb-1 gap-2 whitespace-nowrap text-black">
              <span className="opacity-65 uppercase tracking-wider">CTX_BUDGET</span>
              <span className="font-bold tabular-nums">
                {totalTokens}/{maxLimit}t
              </span>
            </div>
            <div className="h-1.5 w-full border border-black bg-white">
              <div
                className={`h-full transition-all duration-200 ${
                  usagePercent > 90
                    ? 'bg-rose-500'
                    : usagePercent > 75
                    ? 'bg-amber-400'
                    : 'bg-black'
                }`}
                style={{ width: `${Math.max(3, usagePercent)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Right: Pipe-Separated Controls & CTA */}
        <div className="flex items-center gap-2 shrink-0">
          {onOpenDemo && (
            <button
              type="button"
              onClick={onOpenDemo}
              title="Watch Homepage Demo Walkthrough"
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider border-[1.5px] border-black text-black hover:bg-black hover:text-white transition-colors shrink-0"
            >
              <Film className="w-3 h-3" />
              <span className="hidden sm:inline">DEMO</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Switch to Dark Mode"
            title="Switch to Obsidian Dark Mode"
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] uppercase tracking-wider border-[1.5px] border-black text-black hover:bg-black hover:text-white transition-colors shrink-0"
          >
            <Moon className="w-3 h-3" />
            <span className="hidden 2xl:inline">DARK</span>
          </button>

          <div className="hidden xl:flex items-center border border-black/40 p-0.5 shrink-0 text-black">
            <button
              type="button"
              disabled={pastCount === 0}
              onClick={() => useGraphStore.temporal.getState().undo()}
              aria-label="Undo graph change"
              className="p-1 disabled:opacity-25 hover:bg-black hover:text-white transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={futureCount === 0}
              onClick={() => useGraphStore.temporal.getState().redo()}
              aria-label="Redo graph change"
              className="p-1 disabled:opacity-25 hover:bg-black hover:text-white transition-colors"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <span className="opacity-30 px-0.5">|</span>
            <button
              type="button"
              onClick={() => setViewMode(viewMode === '3d' ? '2d' : '3d')}
              aria-pressed={viewMode === '3d'}
              className={`flex items-center gap-1 px-2 py-1 text-[10px] font-bold transition-colors ${
                viewMode === '3d' ? 'bg-black text-white' : 'hover:bg-black hover:text-white'
              }`}
            >
              <Box className="w-3 h-3" />
              <span>{viewMode === '3d' ? '3D' : '2D'}</span>
            </button>
            {viewMode === '2d' && (
              <button
                type="button"
                onClick={() => setTilt3d(!tilt3d)}
                aria-pressed={tilt3d}
                className={`hidden 2xl:inline-flex px-1.5 py-1 text-[9.5px] uppercase transition-colors ${
                  tilt3d ? 'bg-black text-white' : 'opacity-70 hover:opacity-100'
                }`}
              >
                TILT
              </button>
            )}
            <span className="opacity-30 px-0.5">|</span>
            <button
              type="button"
              onClick={cyclePalette}
              aria-label={`Heatmap palette: ${heatmapPalette}. Click to cycle.`}
              className="flex items-center gap-1 px-1.5 py-1 text-[10px] uppercase hover:bg-black hover:text-white transition-colors"
            >
              <Palette className="w-3 h-3 shrink-0" />
            </button>
          </div>

          <nav aria-label="Workspace Drawers" className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleQuickSave()}
              className={navBtnBase}
            >
              {justSaved ? <Check className="w-3 h-3 shrink-0" /> : <Save className="w-3 h-3 shrink-0" />}
              <span className="hidden lg:inline">{justSaved ? 'SAVED' : 'SAVE'}</span>
            </button>
            <span className="opacity-30 text-xs text-black">|</span>
            <button
              type="button"
              onClick={() => setTimelineOpen(!isTimelineOpen)}
              aria-pressed={isTimelineOpen}
              className={`${navBtnBase} ${
                isTimelineOpen || isTimeTraveling ? '!bg-black !text-white font-bold' : ''
              }`}
            >
              <History className="w-3 h-3 shrink-0" />
              <span className="hidden md:inline">TIMELINE</span>
            </button>
            <span className="opacity-30 text-xs text-black">|</span>
            <button
              type="button"
              onClick={() => setEvalOpen(!isEvalOpen)}
              aria-pressed={isEvalOpen}
              className={`${navBtnBase} ${isEvalOpen ? '!bg-black !text-white font-bold' : ''}`}
            >
              <FlaskConical className="w-3 h-3 shrink-0" />
              <span className="hidden md:inline">EVALS</span>
              {activeEvalRun ? (
                <span className="text-[9.5px] opacity-80 tabular-nums">
                  [{Math.round(activeEvalRun.overall_pass_rate * 100)}%]
                </span>
              ) : (
                evalSuites.length > 0 && (
                  <span className="text-[9.5px] opacity-75 tabular-nums">[{evalSuites.length}]</span>
                )
              )}
            </button>
            <span className="opacity-30 text-xs text-black">|</span>
            <button
              type="button"
              onClick={() => setLedgerOpen(!isLedgerOpen)}
              aria-pressed={isLedgerOpen}
              className={`${navBtnBase} ${isLedgerOpen ? '!bg-black !text-white font-bold' : ''}`}
            >
              <Database className="w-3 h-3 shrink-0" />
              <span className="hidden md:inline">LEDGER</span>
              {snapshots.length > 0 && (
                <span className="text-[9.5px] opacity-75 tabular-nums">[{snapshots.length}]</span>
              )}
            </button>
          </nav>

          <button
            type="button"
            onClick={() => void compileGraph()}
            disabled={isCompiling}
            className="loom-cta-primary flex items-center gap-1.5 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.1em] disabled:opacity-50 whitespace-nowrap"
          >
            <Play
              className={`w-3 h-3 fill-current shrink-0 ${
                isCompiling ? 'motion-safe:animate-spin' : ''
              }`}
            />
            <span>{isCompiling ? 'COMPILING...' : 'COMPILE_DAG'}</span>
          </button>
        </div>
      </header>
    );
  }

  /* DARK MODE — OBSIDIAN ATELIER (Previous Design Restored) */
  return (
    <header className="gsap-header h-[60px] border-b border-white/[0.08] bg-[#080A12]/88 backdrop-blur-2xl px-4 flex items-center justify-between gap-3 z-20 select-none shadow-[0_10px_34px_rgba(0,0,0,0.5),inset_0_-1px_0_rgba(255,255,255,0.03)]">
      {/* Left: Brand + Branch Context + Live Engine Status */}
      <div className="flex items-center gap-3 min-w-0 shrink-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <LoomMark />
          <div className="leading-none">
            <div className="flex items-center gap-1.5">
              <span className="font-display font-bold text-[15px] tracking-[0.06em] text-slate-100 whitespace-nowrap">
                LOOM
              </span>
              <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded-full bg-cyan-400/10 text-cyan-300 border border-cyan-400/25 whitespace-nowrap">
                v0.6
              </span>
            </div>
            <p className="text-[10px] text-slate-500 font-sans mt-1 hidden 2xl:block whitespace-nowrap">
              Spatial Context Workbench
            </p>
          </div>
        </div>

        <div className="h-5 w-px bg-white/[0.08] hidden lg:block shrink-0" />

        <button
          type="button"
          onClick={() => setLedgerOpen(!isLedgerOpen)}
          title="Open Snapshot Ledger & Branches"
          className="hidden lg:flex items-center gap-1.5 text-[11px] font-mono text-slate-400 bg-white/[0.03] hover:bg-white/[0.06] px-2.5 py-1.5 rounded-xl border border-white/[0.08] transition-colors whitespace-nowrap shrink-0"
        >
          <GitBranch className="w-3 h-3 text-purple-400 shrink-0" />
          <span className="text-purple-200 font-semibold">{activeBranch}</span>
          {activeSnapshotId && (
            <>
              <span className="text-slate-600">/</span>
              <span className="text-slate-300">{activeSnapshotId}</span>
            </>
          )}
          {isTimeTraveling && (
            <span className="text-[9px] font-mono font-semibold uppercase px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/35">
              Preview
            </span>
          )}
          {isDirty && !isTimeTraveling && (
            <span
              title="Uncommitted canvas changes"
              className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block shadow-[0_0_6px_#FBBF24]"
            />
          )}
        </button>

        {activeInferenceMode === 'ollama' || activeInferenceMode === 'gemini' || activeInferenceMode === 'groq' ? (
          <div
            title={`Live ${activeInferenceMode} streaming & attribution active`}
            className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1 rounded-full border bg-emerald-500/12 text-emerald-300 border-emerald-400/25 whitespace-nowrap shrink-0 capitalize"
          >
            <Radio
              className={`w-3 h-3 text-emerald-400 shrink-0 ${
                isAnyStreaming ? 'motion-safe:animate-pulse' : ''
              }`}
            />
            <span className="font-medium">{activeInferenceMode}</span>
          </div>
        ) : activeInferenceMode === 'fallback' ? (
          <div
            title={lastFallbackReason || 'Ollama unreachable — deterministic fallback mode active'}
            className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1 rounded-full border bg-amber-500/12 text-amber-300 border-amber-400/25 cursor-help whitespace-nowrap shrink-0"
          >
            <AlertTriangle
              className={`w-3 h-3 text-amber-400 shrink-0 ${
                isAnyStreaming ? 'motion-safe:animate-pulse' : ''
              }`}
            />
            <span className="font-medium">Fallback</span>
          </div>
        ) : (
          <div
            title="Inference engine ready (Ollama with automatic fallback)"
            className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1 rounded-full border bg-white/[0.03] text-slate-400 border-white/[0.07] whitespace-nowrap shrink-0"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shadow-[0_0_6px_#22D3EE]" />
            <span>Ready</span>
          </div>
        )}
      </div>

      {/* Center: Sculpted Token Budget Meter */}
      <div className="hidden md:flex items-center gap-3 max-w-[260px] w-full min-w-[160px] px-3 py-1.5 rounded-xl bg-white/[0.025] border border-white/[0.06]">
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between text-[10px] font-mono mb-1 gap-2 whitespace-nowrap">
            <span className="text-slate-400 flex items-center gap-1">
              <Gauge className="w-3 h-3 text-slate-500 shrink-0" />
              <span>Context</span>
            </span>
            <span className={`font-semibold tabular-nums ${budgetTextColor}`}>
              {totalTokens}
              <span className="text-slate-500 font-normal">/{maxLimit}t</span>
            </span>
          </div>
          <div className="h-1.5 w-full bg-white/[0.07] rounded-full overflow-hidden">
            <div
              className={`h-full bg-gradient-to-r ${budgetBarGradient} transition-all duration-300 rounded-full`}
              style={{ width: `${Math.max(3, usagePercent)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Right: Grouped Control Clusters & Primary CTA */}
      <div className="flex items-center gap-2 shrink-0">
        {onOpenDemo && (
          <button
            type="button"
            onClick={onOpenDemo}
            title="Watch Homepage Demo Walkthrough"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-cyan-400/10 hover:bg-cyan-400/20 text-cyan-200 border border-cyan-400/30 text-[11px] font-mono font-semibold transition-all active:scale-[0.97] shrink-0 whitespace-nowrap"
          >
            <Film className="w-3.5 h-3.5 text-cyan-300" />
            <span className="hidden sm:inline">Demo</span>
          </button>
        )}
        {/* Theme Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Switch to White Mode"
          title="Switch to 50/50 White Monochrome Mode"
          className="p-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.09] text-slate-300 border border-white/[0.08] transition-all active:scale-[0.95] shrink-0"
        >
          <Sun className="w-3.5 h-3.5 text-amber-400" />
        </button>

        {/* Cluster 1: History + View + Palette */}
        <div className="hidden xl:flex items-center bg-white/[0.03] rounded-xl border border-white/[0.08] p-0.5 shrink-0">
          <button
            type="button"
            disabled={pastCount === 0}
            onClick={() => useGraphStore.temporal.getState().undo()}
            aria-label="Undo graph change"
            title={`Undo (Cmd/Ctrl+Z) · ${pastCount} steps`}
            className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 disabled:opacity-30 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={futureCount === 0}
            onClick={() => useGraphStore.temporal.getState().redo()}
            aria-label="Redo graph change"
            title={`Redo (Cmd/Ctrl+Shift+Z) · ${futureCount} steps`}
            className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 disabled:opacity-30 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <div className="h-3.5 w-px bg-white/[0.08] mx-0.5" />
          <button
            type="button"
            onClick={() => setViewMode(viewMode === '3d' ? '2d' : '3d')}
            aria-pressed={viewMode === '3d'}
            title="Toggle React Three Fiber 3D Spatial View"
            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-mono font-semibold transition-colors whitespace-nowrap ${
              viewMode === '3d'
                ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-400/35'
                : 'text-slate-300 hover:bg-white/[0.07]'
            }`}
          >
            <Box className="w-3 h-3" />
            <span>{viewMode === '3d' ? '3D' : '2D'}</span>
          </button>
          {viewMode === '2d' && (
            <button
              type="button"
              onClick={() => setTilt3d(!tilt3d)}
              aria-pressed={tilt3d}
              title="Toggle subtle 2D CSS perspective tilt"
              className={`hidden 2xl:inline-flex px-1.5 py-1 rounded-lg text-[9.5px] font-mono transition-colors ${
                tilt3d
                  ? 'bg-purple-500/25 text-purple-200'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
              }`}
            >
              Tilt
            </button>
          )}
          <div className="h-3.5 w-px bg-white/[0.08] mx-0.5" />
          <button
            type="button"
            onClick={cyclePalette}
            aria-label={`Heatmap palette: ${heatmapPalette}. Click to cycle.`}
            title={`D3 Heatmap Scale: ${heatmapPalette} (click to cycle Inferno / Turbo / Classic)`}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-slate-300 hover:bg-white/[0.07] text-[10px] font-mono capitalize transition-colors whitespace-nowrap"
          >
            <Palette className="w-3 h-3 text-amber-400 shrink-0" />
            <span className="hidden 2xl:inline">{heatmapPalette}</span>
          </button>
        </div>

        {/* Cluster 2: Workspace Drawers & Snapshot */}
        <div className="flex items-center bg-white/[0.03] rounded-xl border border-white/[0.08] p-0.5 gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleQuickSave()}
            title={
              isTimeTraveling
                ? 'Save Snapshot Branched from Preview'
                : 'Commit Snapshot to SQLite Ledger'
            }
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-white/[0.08] text-slate-300 text-[11px] font-mono transition-colors active:scale-[0.97] whitespace-nowrap"
          >
            {justSaved ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Save className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            )}
            <span className="hidden lg:inline">{justSaved ? 'Saved' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={() => setTimelineOpen(!isTimelineOpen)}
            aria-pressed={isTimelineOpen}
            title="Toggle Time-Travel Scrubber"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-mono transition-colors active:scale-[0.97] whitespace-nowrap ${
              isTimeTraveling
                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                : isTimelineOpen
                ? 'bg-cyan-500/18 text-cyan-200 border border-cyan-400/35'
                : 'text-slate-300 hover:bg-white/[0.08]'
            }`}
          >
            <History
              className={`w-3.5 h-3.5 shrink-0 ${
                isTimeTraveling ? 'text-amber-300' : 'text-cyan-400'
              }`}
            />
            <span className="hidden md:inline">Timeline</span>
            {isTimeTraveling && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 motion-safe:animate-pulse" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setEvalOpen(!isEvalOpen)}
            aria-pressed={isEvalOpen}
            title="Toggle Automated Eval & Regression Suite"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-mono transition-colors active:scale-[0.97] whitespace-nowrap ${
              isEvalOpen
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                : 'text-slate-300 hover:bg-white/[0.08]'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="hidden md:inline">Evals</span>
            {activeEvalRun ? (
              <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-300 tabular-nums">
                {Math.round(activeEvalRun.overall_pass_rate * 100)}%
              </span>
            ) : (
              evalSuites.length > 0 && (
                <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-300 tabular-nums">
                  {evalSuites.length}
                </span>
              )
            )}
          </button>

          <button
            type="button"
            onClick={() => setLedgerOpen(!isLedgerOpen)}
            aria-pressed={isLedgerOpen}
            title="Toggle SQLite Snapshot Ledger"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-mono transition-colors active:scale-[0.97] whitespace-nowrap ${
              isLedgerOpen
                ? 'bg-purple-500/22 text-purple-200 border border-purple-400/40'
                : 'text-slate-300 hover:bg-white/[0.08]'
            }`}
          >
            <Database className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            <span className="hidden md:inline">Ledger</span>
            {snapshots.length > 0 && (
              <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-purple-500/20 text-purple-300 tabular-nums">
                {snapshots.length}
              </span>
            )}
          </button>
        </div>

        {/* Primary CTA */}
        <button
          ref={compileBtnRef}
          type="button"
          onClick={() => void compileGraph()}
          disabled={isCompiling}
          className="loom-cta-primary flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-400 to-sky-300 hover:from-cyan-300 hover:to-sky-200 text-slate-950 border border-cyan-100/70 text-xs font-mono font-bold transition-all shadow-[0_0_24px_-4px_rgba(34,211,238,0.55)] disabled:opacity-55 whitespace-nowrap active:scale-[0.97] will-change-transform"
        >
          <Play
            className={`w-3.5 h-3.5 fill-current shrink-0 ${
              isCompiling ? 'motion-safe:animate-spin' : ''
            }`}
          />
          <span>{isCompiling ? 'Compiling...' : 'Compile DAG'}</span>
        </button>
      </div>
    </header>
  );
};
