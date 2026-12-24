import React, { useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Cpu,
  Zap,
  Activity,
  Gauge,
  Play,
  Square,
  Sparkles,
  GitFork,
  Trash2,
  Radio,
  AlertTriangle,
  Flame,
  Scissors,
  Database,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import type { InferenceMode, LLMMetrics, TokenLogprobItem } from '../../types/graph';
import BorderGlow from '../ui/BorderGlow/BorderGlow';
import { TokenHeatmap } from './TokenHeatmap';

const MODEL_OPTIONS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'llama3.2:1b',
  'llama3.2:3b',
  'mistral:7b',
  'qwen2.5:1.5b',
];

export const LLMNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const forkNode = useGraphStore((s) => s.forkNode);
  const deleteNode = useGraphStore((s) => s.deleteNode);
  const runLLMStream = useGraphStore((s) => s.runLLMStream);
  const stopLLMStream = useGraphStore((s) => s.stopLLMStream);
  const runAttribution = useGraphStore((s) => s.runAttribution);
  const pruneHallucinatedTokens = useGraphStore((s) => s.pruneHallucinatedTokens);
  const streamingNodeIds = useGraphStore((s) => s.streamingNodeIds);
  const attributingNodeId = useGraphStore((s) => s.attributingNodeId);
  const compileResult = useGraphStore((s) => s.compileResult);
  const theme = useGraphStore((s) => s.theme);
  const [outputView, setOutputView] = useState<'edit' | 'logprobs'>('edit');

  const isLight = theme === 'light';
  const title = (data.title as string) || 'LLM Runner';
  const model = (data.model as string) || 'llama3.2:1b';
  const temperature = Number(data.temperature ?? 0.2);
  const output = (data.output as string) || '';
  const metrics = (data.metrics as LLMMetrics) || {};
  const isStreaming = Boolean(streamingNodeIds[id] || data.is_streaming);
  const isAttributing = attributingNodeId === id;

  const inferenceMode =
    (data.inference_mode as InferenceMode | undefined) ?? metrics.inference_mode ?? null;
  const fallbackReason =
    (data.fallback_reason as string | null | undefined) ?? metrics.fallback_reason ?? null;
  const branchCompilation = compileResult?.branch_compilations?.[id];
  const tokenLogprobs = (data.token_logprobs as TokenLogprobItem[] | undefined) ?? [];
  const hallucinationCount = Number(data.hallucination_count ?? 0);
  const kvCacheId = typeof data.kv_cache_id === 'string' ? data.kv_cache_id : null;
  const cachedPrefixTokens = Number(data.cached_prefix_tokens ?? 0);
  const cacheHit = Boolean(data.cache_hit);
  const hasLogprobs = tokenLogprobs.length > 0;

  /* WHITE / LIGHT MODE — 50/50 PURE BLACK & WHITE HARSH TECHNICAL */
  if (isLight) {
    return (
      <div
        className={`loom-node-card glass-panel group relative w-[400px] overflow-hidden font-mono ${
          isStreaming ? 'loom-streaming-glow' : selected ? 'ring-2 ring-black' : ''
        }`}
      >
        <div className="glass-panel-header px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Cpu className={`w-4 h-4 shrink-0 ${isStreaming ? 'motion-safe:animate-pulse' : ''}`} />
            <div className="min-w-0 leading-tight">
              <div className="text-[9px] uppercase tracking-[0.16em] opacity-75">
                05 // LLM_RUNNER {isStreaming ? '· LIVE' : ''}
              </div>
              <div className="text-[12.5px] font-bold truncate">{title}</div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <select
              value={model}
              onChange={(e) => updateNodeData(id, { model: e.target.value })}
              aria-label="Select LLM model"
              disabled={isStreaming}
              className="nodrag text-[10px] px-1.5 py-0.5 font-semibold focus:outline-none cursor-pointer disabled:opacity-60"
            >
              {MODEL_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void forkNode(id)}
              title="Fork Branch & Spawn A/B Diff Node"
              className="nodrag p-1 transition-colors"
            >
              <GitFork className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => deleteNode(id)}
              title="Delete Runner Node"
              className="nodrag p-1 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="p-3.5 space-y-3">
          <div className="grid grid-cols-3 divide-x divide-black/25 loom-recessed py-2 text-center">
            <div className="px-2">
              <div className="text-[9px] uppercase tracking-[0.14em] opacity-60 flex items-center justify-center gap-1 mb-0.5">
                <Zap className="w-2.5 h-2.5" />
                TTFT
              </div>
              <div className="text-xs font-bold tabular-nums">
                {metrics.ttft_ms !== undefined && metrics.ttft_ms !== null
                  ? `${Math.round(metrics.ttft_ms)}ms`
                  : '—'}
              </div>
            </div>
            <div className="px-2">
              <div className="text-[9px] uppercase tracking-[0.14em] opacity-60 flex items-center justify-center gap-1 mb-0.5">
                <Activity className="w-2.5 h-2.5" />
                SPEED
              </div>
              <div className="text-xs font-bold tabular-nums">
                {metrics.tokens_per_sec !== undefined && metrics.tokens_per_sec !== null
                  ? `${metrics.tokens_per_sec.toFixed(1)} t/s`
                  : '—'}
              </div>
            </div>
            <div className="px-2">
              <div className="text-[9px] uppercase tracking-[0.14em] opacity-60 flex items-center justify-center gap-1 mb-0.5">
                <Gauge className="w-2.5 h-2.5" />
                TEMP
              </div>
              <div className="text-xs font-bold tabular-nums">{temperature.toFixed(2)}</div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[10px]">
            <div className="flex items-center gap-1.5 min-w-0">
              {inferenceMode === 'ollama' || inferenceMode === 'gemini' || inferenceMode === 'groq' ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-black font-bold uppercase">
                  <Radio className="w-2.5 h-2.5" />
                  {inferenceMode}
                </span>
              ) : inferenceMode === 'fallback' ? (
                <span
                  title={fallbackReason || 'Fallback heuristic streaming active'}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-black cursor-help"
                >
                  <AlertTriangle className="w-2.5 h-2.5" />
                  FALLBACK
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-black opacity-70">
                  READY
                </span>
              )}

              {hasLogprobs && (
                <div className="flex items-center border border-black">
                  <button
                    type="button"
                    onClick={() => setOutputView('logprobs')}
                    className={`nodrag flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] transition-colors ${
                      outputView === 'logprobs' ? 'bg-black text-white font-bold' : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    <Flame className="w-2.5 h-2.5" />
                    LOGPROBS
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutputView('edit')}
                    className={`nodrag px-1.5 py-0.5 text-[9px] transition-colors ${
                      outputView === 'edit' ? 'bg-black text-white font-bold' : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    TEXT
                  </button>
                </div>
              )}
            </div>

            <span className="font-bold tabular-nums shrink-0 opacity-80">
              [
              {branchCompilation
                ? `${branchCompilation.total_context_tokens}t CTX`
                : data.total_context_tokens
                ? `${String(data.total_context_tokens)}t CTX`
                : 'READY'}
              ]
            </span>
          </div>

          {hasLogprobs && (kvCacheId || hallucinationCount > 0) && (
            <div className="flex items-center justify-between gap-1.5 text-[9.5px]">
              {kvCacheId ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-black truncate">
                  <Database className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">
                    {cacheHit ? `KV_HIT +${cachedPrefixTokens}t` : kvCacheId}
                  </span>
                </span>
              ) : (
                <span />
              )}
              {hallucinationCount > 0 && (
                <button
                  type="button"
                  onClick={() => pruneHallucinatedTokens(id)}
                  className="nodrag inline-flex items-center gap-1 px-2 py-0.5 bg-rose-600 text-white font-bold shrink-0 hover:bg-rose-500 transition-colors"
                >
                  <Scissors className="w-2.5 h-2.5" />
                  <span>PRUNE {hallucinationCount} RISK</span>
                </button>
              )}
            </div>
          )}

          {hasLogprobs && outputView === 'logprobs' ? (
            <TokenHeatmap
              logprobs={tokenLogprobs}
              fallbackText={output}
              compact
              className="min-h-[92px] max-h-40"
            />
          ) : (
            <textarea
              value={output}
              readOnly={isStreaming}
              onChange={(e) => updateNodeData(id, { output: e.target.value })}
              placeholder=">_ Click STREAM to run live inference or edit candidate output..."
              className="nodrag nowheel loom-recessed w-full min-h-[92px] px-3 py-2.5 text-[12px] font-sans leading-relaxed resize-none focus:outline-none"
            />
          )}

          <div className="flex items-center gap-2 pt-1">
            {isStreaming ? (
              <button
                type="button"
                onClick={() => stopLLMStream(id)}
                className="nodrag flex items-center justify-center gap-1.5 py-1.5 px-3 bg-rose-600 hover:bg-rose-500 text-white border border-rose-500 text-[11px] font-bold uppercase tracking-wider transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
                STOP
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runLLMStream(id)}
                disabled={isAttributing}
                className="nodrag flex items-center justify-center gap-1.5 py-1.5 px-3 border-[1.5px] bg-black text-white border-black hover:bg-white hover:text-black text-[11px] font-bold uppercase tracking-wider transition-colors disabled:opacity-45"
              >
                <Play className="w-3 h-3 fill-current" />
                STREAM
              </button>
            )}

            <button
              type="button"
              onClick={() => void runAttribution(id)}
              disabled={isAttributing || isStreaming}
              className="nodrag flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 border-[1.5px] border-black text-black hover:bg-black hover:text-white text-[11px] font-bold uppercase tracking-wider transition-colors disabled:opacity-45"
            >
              <Sparkles className={`w-3 h-3 ${isAttributing ? 'motion-safe:animate-spin' : ''}`} />
              {isAttributing ? 'ABLATING...' : '> ATTRIBUTE'}
            </button>

            <button
              type="button"
              onClick={() => void forkNode(id)}
              className="nodrag flex items-center justify-center p-1.5 border-[1.5px] border-black text-black hover:bg-black hover:text-white transition-colors"
            >
              <GitFork className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <Handle type="target" position={Position.Left} />
        <Handle type="source" position={Position.Right} />
      </div>
    );
  }

  /* DARK MODE — OBSIDIAN ATELIER (Previous Design Restored) */
  return (
    <div
      className={`loom-node-card group relative w-[400px] rounded-2xl transition-all duration-200 ${
        isStreaming
          ? 'loom-streaming-glow'
          : selected
          ? 'ring-1 ring-purple-400/85 shadow-[0_0_38px_-8px_rgba(167,139,250,0.5),0_20px_48px_-10px_rgba(0,0,0,0.8)]'
          : ''
      }`}
    >
      <BorderGlow
        edgeSensitivity={22}
        glowColor="266 86 72"
        backgroundColor="rgba(14, 17, 29, 0.92)"
        borderRadius={16}
        glowRadius={26}
        glowIntensity={0.62}
        coneSpread={28}
        colors={['#A78BFA', '#22D3EE', '#38BDF8']}
        fillOpacity={0.2}
        className="w-full overflow-hidden backdrop-blur-2xl shadow-[0_18px_46px_-10px_rgba(0,0,0,0.74),inset_0_1px_0_rgba(255,255,255,0.11)]"
      >
        <div
          aria-hidden="true"
          className="h-[2px] w-full bg-gradient-to-r from-transparent via-purple-400/90 to-cyan-400/85"
        />

        <div className="glass-panel-header px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-purple-500/25 to-cyan-500/15 border border-purple-400/35 text-purple-300 flex items-center justify-center shrink-0 shadow-[0_0_14px_-2px_rgba(167,139,250,0.4)]">
              <Cpu className={`w-3.5 h-3.5 ${isStreaming ? 'motion-safe:animate-pulse text-cyan-300' : ''}`} />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="text-[9px] font-mono uppercase tracking-[0.14em] text-purple-300/85">
                  Execution Engine
                </span>
                {isStreaming && (
                  <span className="inline-flex items-center gap-1 text-[9px] font-mono font-semibold text-cyan-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 motion-safe:animate-pulse" />
                    Live
                  </span>
                )}
              </div>
              <div className="text-[13px] font-display font-semibold text-slate-100 truncate">
                {title}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <select
              value={model}
              onChange={(e) => updateNodeData(id, { model: e.target.value })}
              aria-label="Select LLM model"
              disabled={isStreaming}
              className="nodrag text-[10px] font-mono px-2 py-1 rounded-lg bg-purple-500/15 text-purple-200 border border-purple-400/30 font-semibold focus:outline-none cursor-pointer disabled:opacity-60 hover:bg-purple-500/25 transition-colors"
            >
              {MODEL_OPTIONS.map((m) => (
                <option key={m} value={m} className="bg-[#0B0E17] text-slate-200">
                  {m}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-0.5 ml-0.5 opacity-75 group-hover:opacity-100 transition-opacity">
              <button
                type="button"
                onClick={() => void forkNode(id)}
                title="Fork Branch & Spawn A/B Diff Node"
                className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-purple-500/20 hover:text-purple-200 transition-colors"
              >
                <GitFork className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => deleteNode(id)}
                title="Delete Runner Node"
                className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="p-3.5 space-y-3">
          <div className="grid grid-cols-3 divide-x divide-white/[0.06] rounded-xl loom-recessed py-2 font-mono">
            <div className="px-2 text-center">
              <div className="text-[9px] uppercase tracking-[0.12em] text-slate-500 flex items-center justify-center gap-1 mb-0.5">
                <Zap className="w-2.5 h-2.5 text-amber-400" />
                TTFT
              </div>
              <div className="text-[12px] font-semibold text-slate-100 tabular-nums">
                {metrics.ttft_ms !== undefined && metrics.ttft_ms !== null
                  ? `${Math.round(metrics.ttft_ms)}ms`
                  : '—'}
              </div>
            </div>
            <div className="px-2 text-center">
              <div className="text-[9px] uppercase tracking-[0.12em] text-slate-500 flex items-center justify-center gap-1 mb-0.5">
                <Activity className="w-2.5 h-2.5 text-cyan-400" />
                Speed
              </div>
              <div className="text-[12px] font-semibold text-slate-100 tabular-nums">
                {metrics.tokens_per_sec !== undefined && metrics.tokens_per_sec !== null
                  ? `${metrics.tokens_per_sec.toFixed(1)} t/s`
                  : '—'}
              </div>
            </div>
            <div className="px-2 text-center">
              <div className="text-[9px] uppercase tracking-[0.12em] text-slate-500 flex items-center justify-center gap-1 mb-0.5">
                <Gauge className="w-2.5 h-2.5 text-purple-400" />
                Temp
              </div>
              <div className="text-[12px] font-semibold text-slate-100 tabular-nums">
                {temperature.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
            <div className="flex items-center gap-1.5 min-w-0">
              {inferenceMode === 'ollama' || inferenceMode === 'gemini' || inferenceMode === 'groq' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 font-semibold capitalize">
                  <Radio className="w-2.5 h-2.5" />
                  {inferenceMode}
                </span>
              ) : inferenceMode === 'fallback' ? (
                <span
                  title={fallbackReason || 'Fallback heuristic streaming active'}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/30 font-semibold cursor-help"
                >
                  <AlertTriangle className="w-2.5 h-2.5" />
                  Fallback
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.04] text-slate-400 border border-white/[0.08]">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/80" />
                  Ready
                </span>
              )}

              {hasLogprobs && (
                <div className="flex items-center bg-black/45 rounded-lg p-0.5 border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setOutputView('logprobs')}
                    className={`nodrag flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[9px] transition-colors ${
                      outputView === 'logprobs'
                        ? 'bg-rose-500/25 text-rose-200 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Flame className="w-2.5 h-2.5" />
                    Logprobs
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutputView('edit')}
                    className={`nodrag px-1.5 py-0.5 rounded-md text-[9px] transition-colors ${
                      outputView === 'edit'
                        ? 'bg-white/10 text-slate-100 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Text
                  </button>
                </div>
              )}
            </div>

            <span className="text-emerald-300/90 font-semibold tabular-nums shrink-0 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-400/20">
              {branchCompilation
                ? `${branchCompilation.total_context_tokens}t ctx`
                : data.total_context_tokens
                ? `${String(data.total_context_tokens)}t ctx`
                : 'Branch ready'}
            </span>
          </div>

          {hasLogprobs && (kvCacheId || hallucinationCount > 0) && (
            <div className="flex items-center justify-between gap-1.5 text-[9.5px] font-mono">
              {kvCacheId ? (
                <span
                  title={`Radix KV Prefix ID: ${kvCacheId}${cacheHit ? ` (${cachedPrefixTokens}t reused)` : ''}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border truncate ${
                    cacheHit
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                      : 'bg-white/[0.04] text-slate-400 border-white/[0.08]'
                  }`}
                >
                  <Database className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">
                    {cacheHit ? `KV Hit +${cachedPrefixTokens}t` : kvCacheId}
                  </span>
                </span>
              ) : (
                <span />
              )}
              {hallucinationCount > 0 && (
                <button
                  type="button"
                  onClick={() => pruneHallucinatedTokens(id)}
                  title="Remove low-probability hallucination risk tokens (Undoable with Cmd/Ctrl+Z)"
                  className="nodrag inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border border-rose-400/40 font-semibold shrink-0 transition-colors"
                >
                  <Scissors className="w-2.5 h-2.5" />
                  <span>Prune {hallucinationCount} risk</span>
                </button>
              )}
            </div>
          )}

          {hasLogprobs && outputView === 'logprobs' ? (
            <TokenHeatmap
              logprobs={tokenLogprobs}
              fallbackText={output}
              compact
              className="min-h-[92px] max-h-40 rounded-xl"
            />
          ) : (
            <textarea
              value={output}
              readOnly={isStreaming}
              onChange={(e) => updateNodeData(id, { output: e.target.value })}
              placeholder="Click Stream to run live inference or edit candidate output for A/B diff..."
              className={`nodrag nowheel loom-recessed w-full min-h-[92px] px-3 py-2.5 rounded-xl text-[12.5px] text-slate-200 placeholder:text-slate-500 font-sans leading-relaxed resize-none focus:outline-none transition-colors ${
                isStreaming
                  ? 'border-cyan-400/50 focus:border-cyan-400'
                  : 'focus:border-purple-400/55'
              }`}
            />
          )}

          <div className="flex items-center gap-2 pt-1">
            {isStreaming ? (
              <button
                type="button"
                onClick={() => stopLLMStream(id)}
                className="nodrag flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/40 text-xs font-mono font-semibold transition-all active:scale-[0.98]"
                title="Stop Inference Stream"
              >
                <Square className="w-3 h-3 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runLLMStream(id)}
                disabled={isAttributing}
                className="nodrag flex items-center justify-center gap-1.5 py-2 px-3.5 rounded-xl bg-cyan-400/15 hover:bg-cyan-400/25 text-cyan-200 border border-cyan-400/35 text-xs font-mono font-semibold transition-all active:scale-[0.98] disabled:opacity-50"
                title="Stream Live Inference (Ollama / Fallback)"
              >
                <Play className="w-3 h-3 fill-current" />
                Stream
              </button>
            )}

            <button
              type="button"
              onClick={() => void runAttribution(id)}
              disabled={isAttributing || isStreaming}
              className="nodrag flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-gradient-to-r from-purple-500/25 to-indigo-500/25 hover:from-purple-500/35 hover:to-indigo-500/35 text-purple-100 border border-purple-400/35 text-xs font-mono font-semibold transition-all active:scale-[0.98] shadow-[0_6px_18px_-6px_rgba(139,92,246,0.45)] disabled:opacity-50"
              title="Compute Leave-One-Out Attribution & Token Heatmaps"
            >
              <Sparkles className={`w-3.5 h-3.5 text-purple-300 ${isAttributing ? 'motion-safe:animate-spin' : ''}`} />
              {isAttributing ? 'Ablating...' : 'Run Attribution'}
            </button>

            <button
              type="button"
              onClick={() => void forkNode(id)}
              className="nodrag flex items-center justify-center p-2 rounded-xl bg-white/[0.04] hover:bg-purple-500/20 text-purple-300 border border-white/[0.08] hover:border-purple-400/35 transition-all active:scale-[0.98]"
              title="Fork Branch & Compare in Diff Node"
            >
              <GitFork className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </BorderGlow>

      <Handle type="target" position={Position.Left} className="!bg-purple-400 !text-purple-400" />
      <Handle type="source" position={Position.Right} className="!bg-cyan-400 !text-cyan-400" />
    </div>
  );
};
