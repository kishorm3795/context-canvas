import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  Layers,
  Play,
  RefreshCw,
  Gauge,
  Database,
  FlaskConical,
  History,
  Save,
  GitBranch,
  Check,
  Radio,
  AlertTriangle,
  Cpu,
  Box,
  Undo2,
  Redo2,
  Palette,
} from 'lucide-react';
import { useStore } from 'zustand';
import { useGraphStore } from '../../store/useGraphStore';
import type { HeatmapPalette } from '../../types/graph';

const PALETTE_CYCLE: HeatmapPalette[] = ['inferno', 'turbo', 'classic'];

export const HeaderBar: React.FC = () => {
  const totalTokens = useGraphStore((s) => s.totalTokens);
  const maxLimit = useGraphStore((s) => s.maxContextLimit);
  const isCompiling = useGraphStore((s) => s.isCompiling);
  const compileGraph = useGraphStore((s) => s.compileGraph);
  const resetGraph = useGraphStore((s) => s.resetGraph);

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

  // Subtle GSAP magnetic CTA hover (gsap-motion-design), disabled for reduced-motion / touch
  useEffect(() => {
    const el = compileBtnRef.current;
    if (!el) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const canHover = window.matchMedia?.('(hover: hover)').matches;
    if (reduce || !canHover) return;

    const xTo = gsap.quickTo(el, 'x', { duration: 0.35, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.35, ease: 'power3.out' });

    const onMove = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      xTo((e.clientX - (rect.left + rect.width / 2)) * 0.16);
      yTo((e.clientY - (rect.top + rect.height / 2)) * 0.22);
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
  }, []);

  const usagePercent = Math.min(100, Math.round((totalTokens / maxLimit) * 100));

  let budgetColor = 'bg-emerald-400';
  let budgetTextColor = 'text-emerald-400';
  if (usagePercent > 75) {
    budgetColor = 'bg-amber-400';
    budgetTextColor = 'text-amber-400';
  }
  if (usagePercent > 90) {
    budgetColor = 'bg-rose-500';
    budgetTextColor = 'text-rose-400';
  }

  const handleQuickSave = async () => {
    const saved = await saveSnapshot(`Checkpoint (${totalTokens}t)`);
    if (saved) {
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1800);
    }
  };

  return (
    <header className="gsap-header h-14 border-b border-white/10 bg-[#0B0E17]/85 backdrop-blur-2xl px-4 flex items-center justify-between gap-3 z-20 select-none shadow-[0_8px_32px_rgba(0,0,0,0.45),inset_0_-1px_0_rgba(255,255,255,0.04)]">
      {/* Brand & Workspace / Branch Pill */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="p-1.5 rounded-lg bg-gradient-to-tr from-cyan-500/25 via-sky-500/20 to-purple-500/25 border border-cyan-400/35 text-cyan-300 shadow-[0_0_16px_rgba(0,240,255,0.18)]">
            <Layers className="w-4 h-4" />
          </div>
          <div className="leading-none">
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm tracking-[0.1em] font-mono text-slate-100 whitespace-nowrap">
                LOOM
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-cyan-500/10 text-cyan-300 border border-cyan-400/25 whitespace-nowrap">
                v0.6
              </span>
            </div>
            <p className="text-[10px] text-slate-400 font-sans mt-1 hidden 2xl:block whitespace-nowrap">
              ContextGraph Prompt Debugger
            </p>
          </div>
        </div>

        <div className="h-4 w-px bg-white/10 hidden lg:block shrink-0" />

        <div className="hidden lg:flex items-center gap-1.5 text-[11px] font-mono text-slate-400 bg-slate-950/60 px-2.5 py-1 rounded-lg border border-white/10 whitespace-nowrap shrink-0">
          <GitBranch className="w-3 h-3 text-purple-400 shrink-0" />
          <span className="text-purple-300 font-semibold">{activeBranch}</span>
          {activeSnapshotId && (
            <>
              <span className="text-slate-600">•</span>
              <span className="text-slate-300">{activeSnapshotId}</span>
            </>
          )}
          {isTimeTraveling && (
            <span className="text-[9px] font-mono font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/35">
              Preview
            </span>
          )}
          {isDirty && !isTimeTraveling && (
            <span
              title="Uncommitted canvas changes"
              className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block"
            />
          )}
        </div>

        {/* Compact Inference Mode Pill */}
        {activeInferenceMode === 'ollama' ? (
          <div
            title="Live Ollama streaming & attribution active"
            className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1 rounded-lg border bg-emerald-500/15 text-emerald-300 border-emerald-500/30 whitespace-nowrap shrink-0"
          >
            <Radio
              className={`w-3 h-3 text-emerald-400 shrink-0 ${
                isAnyStreaming ? 'motion-safe:animate-pulse' : ''
              }`}
            />
            <span className="font-semibold">Ollama Live</span>
          </div>
        ) : activeInferenceMode === 'fallback' ? (
          <div
            title={lastFallbackReason || 'Ollama unreachable — deterministic fallback mode active'}
            className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1 rounded-lg border bg-amber-500/15 text-amber-300 border-amber-500/30 cursor-help whitespace-nowrap shrink-0"
          >
            <AlertTriangle
              className={`w-3 h-3 text-amber-400 shrink-0 ${
                isAnyStreaming ? 'motion-safe:animate-pulse' : ''
              }`}
            />
            <span className="font-semibold">Fallback</span>
          </div>
        ) : (
          <div
            title="Inference engine ready (Ollama with automatic fallback)"
            className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1 rounded-lg border bg-slate-950/60 text-slate-400 border-white/10 whitespace-nowrap shrink-0"
          >
            <Cpu className="w-3 h-3 text-cyan-400 shrink-0" />
            <span>Ready</span>
          </div>
        )}
      </div>

      {/* Center Token Budget Progress Bar */}
      <div className="flex items-center gap-3 max-w-[270px] w-full min-w-[160px] mx-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between text-[10px] font-mono mb-1.5 gap-2 whitespace-nowrap">
            <span className="text-slate-400 flex items-center gap-1">
              <Gauge className="w-3 h-3 text-slate-500 shrink-0" />
              <span>Budget</span>
            </span>
            <span className={`font-semibold tabular-nums ${budgetTextColor}`}>
              {totalTokens} <span className="text-slate-500 font-normal">/ {maxLimit}t</span> ({usagePercent}%)
            </span>
          </div>
          <div className="h-1.5 w-full bg-slate-800/90 rounded-full overflow-hidden ring-1 ring-inset ring-white/5">
            <div
              className={`h-full ${budgetColor} transition-all duration-300 rounded-full shadow-[0_0_8px_currentColor]`}
              style={{ width: `${Math.max(2, usagePercent)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Zundo Undo / Redo */}
        <div className="hidden xl:flex items-center bg-slate-950/70 rounded-lg border border-white/10 p-0.5 shrink-0">
          <button
            type="button"
            disabled={pastCount === 0}
            onClick={() => useGraphStore.temporal.getState().undo()}
            aria-label="Undo graph change"
            title={`Undo (Cmd/Ctrl+Z) · ${pastCount} steps`}
            className="p-1 rounded text-slate-300 hover:bg-white/10 disabled:opacity-30 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={futureCount === 0}
            onClick={() => useGraphStore.temporal.getState().redo()}
            aria-label="Redo graph change"
            title={`Redo (Cmd/Ctrl+Shift+Z) · ${futureCount} steps`}
            className="p-1 rounded text-slate-300 hover:bg-white/10 disabled:opacity-30 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 2D / 3D Spatial Toggle & 2D Perspective Tilt */}
        <div className="flex items-center bg-slate-950/70 rounded-lg border border-white/10 p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setViewMode(viewMode === '3d' ? '2d' : '3d')}
            aria-pressed={viewMode === '3d'}
            title="Toggle React Three Fiber 3D Spatial View"
            className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono font-semibold transition-colors whitespace-nowrap ${
              viewMode === '3d'
                ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                : 'text-slate-300 hover:text-slate-100'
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
              className={`hidden 2xl:inline-flex px-1.5 py-1 rounded text-[9px] font-mono transition-colors ${
                tilt3d ? 'bg-purple-500/25 text-purple-200' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Tilt
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={cyclePalette}
          aria-label={`Heatmap palette: ${heatmapPalette}. Click to cycle.`}
          title={`D3 Heatmap Scale: ${heatmapPalette} (click to cycle Inferno / Turbo / Classic)`}
          className="hidden xl:flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 text-slate-300 border border-white/10 text-[10px] font-mono capitalize transition-colors whitespace-nowrap"
        >
          <Palette className="w-3 h-3 text-amber-400 shrink-0" />
          <span>{heatmapPalette}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleQuickSave()}
          title={
            isTimeTraveling
              ? 'Save Snapshot Branched from Preview'
              : 'Commit Snapshot to SQLite Ledger'
          }
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 text-slate-300 border border-white/10 text-xs font-mono transition-colors active:scale-[0.97] whitespace-nowrap"
        >
          {justSaved ? (
            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <Save className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          )}
          <span className="hidden md:inline">{justSaved ? 'Saved' : 'Snapshot'}</span>
        </button>

        <button
          type="button"
          onClick={() => setTimelineOpen(!isTimelineOpen)}
          aria-pressed={isTimelineOpen}
          title="Toggle Time-Travel Scrubber"
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-colors active:scale-[0.97] whitespace-nowrap ${
            isTimeTraveling
              ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
              : isTimelineOpen
              ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40'
              : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-white/10'
          }`}
        >
          <History
            className={`w-3.5 h-3.5 shrink-0 ${isTimeTraveling ? 'text-amber-300' : 'text-cyan-400'}`}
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
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-colors active:scale-[0.97] whitespace-nowrap ${
            isEvalOpen
              ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
              : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-white/10'
          }`}
        >
          <FlaskConical className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="hidden md:inline">Evals</span>
          {activeEvalRun ? (
            <span className="text-[10px] px-1.5 rounded bg-emerald-500/20 text-emerald-300 tabular-nums">
              {Math.round(activeEvalRun.overall_pass_rate * 100)}%
            </span>
          ) : (
            evalSuites.length > 0 && (
              <span className="text-[10px] px-1.5 rounded bg-emerald-500/15 text-emerald-300 tabular-nums">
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
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-colors active:scale-[0.97] whitespace-nowrap ${
            isLedgerOpen
              ? 'bg-purple-500/25 text-purple-200 border-purple-400/50'
              : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-white/10'
          }`}
        >
          <Database className="w-3.5 h-3.5 text-purple-400 shrink-0" />
          <span className="hidden md:inline">Ledger</span>
          {snapshots.length > 0 && (
            <span className="text-[10px] px-1.5 rounded bg-purple-500/20 text-purple-300 tabular-nums">
              {snapshots.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={resetGraph}
          aria-label="Reset to Blueprint Seed Graph"
          title="Reset to Blueprint Seed Graph"
          className="p-1.5 rounded-lg bg-slate-900/80 border border-white/10 text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors active:scale-[0.97] shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>

        <button
          ref={compileBtnRef}
          type="button"
          onClick={() => void compileGraph()}
          disabled={isCompiling}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 border border-cyan-200/70 text-xs font-mono font-bold transition-colors shadow-[0_0_20px_-2px_rgba(0,240,255,0.45)] disabled:opacity-55 whitespace-nowrap active:scale-[0.97] will-change-transform"
        >
          <Play className={`w-3.5 h-3.5 fill-current shrink-0 ${isCompiling ? 'motion-safe:animate-spin' : ''}`} />
          <span>{isCompiling ? 'Compiling...' : 'Compile DAG'}</span>
        </button>
      </div>
    </header>
  );
};
