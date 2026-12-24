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

const MODEL_OPTIONS = ['llama3.2:1b', 'llama3.2:3b', 'mistral:7b', 'qwen2.5:1.5b'];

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
  const [outputView, setOutputView] = useState<'edit' | 'logprobs'>('edit');

  const title = (data.title as string) || 'LLM EXECUTION RUNNER';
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

  return (
    <div
      className={`relative w-96 rounded-xl transition-all duration-200 ${
        selected ? 'ring-2 ring-purple-400 shadow-purple-500/25 shadow-2xl' : ''
      }`}
    >
      <BorderGlow
        edgeSensitivity={22}
        glowColor="272 88 68"
        backgroundColor="rgba(14, 18, 29, 0.90)"
        borderRadius={12}
        glowRadius={24}
        glowIntensity={0.6}
        coneSpread={28}
        colors={['#A855F7', '#00F0FF', '#38BDF8']}
        fillOpacity={0.22}
        className="w-full overflow-hidden backdrop-blur-xl shadow-[0_14px_42px_-8px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.12)]"
      >
      <div className="glass-panel-header px-3.5 py-2.5 flex items-center justify-between border-b border-purple-500/20 bg-purple-950/20">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1 rounded bg-purple-500/20 text-purple-400 shrink-0">
            <Cpu className="w-3.5 h-3.5" />
          </div>
          <span className="text-xs font-semibold tracking-wide text-slate-200 font-mono truncate">
            {title}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <select
            value={model}
            onChange={(e) => updateNodeData(id, { model: e.target.value })}
            aria-label="Select LLM model"
            disabled={isStreaming}
            className="nodrag text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 font-semibold focus:outline-none cursor-pointer disabled:opacity-60"
          >
            {MODEL_OPTIONS.map((m) => (
              <option key={m} value={m} className="bg-slate-900 text-slate-200">
                {m}
              </option>
            ))}
          </select>

          <button
            onClick={() => void forkNode(id)}
            title="Fork Branch & Spawn A/B Diff Node"
            className="nodrag p-1 rounded bg-slate-800 text-slate-300 hover:bg-purple-500/30 hover:text-purple-200 border border-purple-500/20 transition-colors"
          >
            <GitFork className="w-3 h-3" />
          </button>

          <button
            onClick={() => deleteNode(id)}
            title="Delete Runner Node"
            className="nodrag p-1 rounded bg-slate-800 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 transition-colors"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="p-3 space-y-3">
        {/* Inference Mode & Streaming Status Strip */}
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          <div className="flex items-center gap-1.5 min-w-0">
            {inferenceMode === 'ollama' ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                <Radio className="w-2.5 h-2.5" />
                OLLAMA
              </span>
            ) : inferenceMode === 'fallback' ? (
              <span
                title={fallbackReason || 'Fallback heuristic streaming active'}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold cursor-help"
              >
                <AlertTriangle className="w-2.5 h-2.5" />
                FALLBACK
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400 border border-white/10">
                READY
              </span>
            )}

            {fallbackReason && inferenceMode === 'fallback' && (
              <span
                title={fallbackReason}
                className="text-[9px] text-amber-300/80 truncate max-w-[165px]"
              >
                {fallbackReason}
              </span>
            )}
          </div>

          {isStreaming && (
            <span className="inline-flex items-center gap-1 text-cyan-300 font-semibold shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 motion-safe:animate-pulse" />
              Streaming
            </span>
          )}
        </div>

        {/* Telemetry Metrics Bar */}
        <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-slate-950/70 border border-white/5 font-mono text-center">
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1">
              <Zap className="w-2.5 h-2.5 text-amber-400" /> TTFT
            </div>
            <div className="text-xs font-semibold text-slate-100 tabular-nums">
              {metrics.ttft_ms !== undefined && metrics.ttft_ms !== null
                ? `${Math.round(metrics.ttft_ms)}ms`
                : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1">
              <Activity className="w-2.5 h-2.5 text-cyan-400" /> Speed
            </div>
            <div className="text-xs font-semibold text-slate-100 tabular-nums">
              {metrics.tokens_per_sec !== undefined && metrics.tokens_per_sec !== null
                ? `${metrics.tokens_per_sec.toFixed(1)} t/s`
                : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1">
              <Gauge className="w-2.5 h-2.5 text-purple-400" /> Temp
            </div>
            <div className="text-xs font-semibold text-slate-100 tabular-nums">{temperature.toFixed(2)}</div>
          </div>
        </div>

        {/* Generated Output (streams live; toggle Edit vs. Logprob Hallucination Heatmap) */}
        <div>
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span>Output</span>
              {hasLogprobs && (
                <div className="flex items-center bg-slate-950/90 rounded-md p-0.5 border border-white/10 normal-case">
                  <button
                    type="button"
                    onClick={() => setOutputView('logprobs')}
                    className={`nodrag flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] transition-colors ${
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
                    className={`nodrag px-1.5 py-0.5 rounded text-[9px] transition-colors ${
                      outputView === 'edit'
                        ? 'bg-slate-800 text-slate-200 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Edit
                  </button>
                </div>
              )}
            </div>
            <span className="text-emerald-400 font-semibold tabular-nums shrink-0">
              {branchCompilation
                ? `${branchCompilation.total_context_tokens}t ctx`
                : data.total_context_tokens
                ? `${String(data.total_context_tokens)}t ctx`
                : 'Branch ready'}
            </span>
          </div>

          {hasLogprobs && (kvCacheId || hallucinationCount > 0) && (
            <div className="flex items-center justify-between gap-1.5 mb-1.5 text-[9px] font-mono">
              {kvCacheId ? (
                <span
                  title={`Radix KV Prefix ID: ${kvCacheId}${cacheHit ? ` (${cachedPrefixTokens}t reused)` : ''}`}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border truncate ${
                    cacheHit
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-slate-900/90 text-slate-400 border-white/10'
                  }`}
                >
                  <Database className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">{cacheHit ? `HIT +${cachedPrefixTokens}t` : kvCacheId}</span>
                </span>
              ) : (
                <span />
              )}
              {hallucinationCount > 0 && (
                <button
                  type="button"
                  onClick={() => pruneHallucinatedTokens(id)}
                  title="Remove low-probability hallucination risk tokens (Undoable with Cmd/Ctrl+Z)"
                  className="nodrag inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border border-rose-400/40 font-semibold shrink-0 transition-colors"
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
              className="min-h-[84px] max-h-36"
            />
          ) : (
            <textarea
              value={output}
              readOnly={isStreaming}
              onChange={(e) => updateNodeData(id, { output: e.target.value })}
              placeholder="Click Stream to run live inference or edit candidate output for Diff..."
              className={`nodrag nowheel w-full min-h-[84px] p-2.5 rounded-md bg-slate-950/80 border text-xs text-slate-200 font-sans leading-relaxed resize-none focus:outline-none ${
                isStreaming
                  ? 'border-cyan-400/50 focus:border-cyan-400'
                  : 'border-purple-500/20 focus:border-purple-400/60'
              }`}
            />
          )}
        </div>

        {/* Stream / Attribution / Fork Controls */}
        <div className="flex items-center gap-1.5 pt-1 border-t border-white/5">
          {isStreaming ? (
            <button
              onClick={() => stopLLMStream(id)}
              className="nodrag flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border border-rose-500/40 text-xs font-mono font-medium transition-all"
              title="Stop Inference Stream"
            >
              <Square className="w-3 h-3 fill-current" />
              Stop
            </button>
          ) : (
            <button
              onClick={() => void runLLMStream(id)}
              disabled={isAttributing}
              className="nodrag flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md bg-cyan-500/20 hover:bg-cyan-500/35 text-cyan-200 border border-cyan-400/40 text-xs font-mono font-medium transition-all disabled:opacity-50"
              title="Stream Live Inference (Ollama / Fallback)"
            >
              <Play className="w-3 h-3" />
              Stream
            </button>
          )}

          <button
            onClick={() => void runAttribution(id)}
            disabled={isAttributing || isStreaming}
            className="nodrag flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md bg-purple-600/30 hover:bg-purple-600/50 text-purple-200 border border-purple-500/40 text-xs font-mono font-medium transition-all shadow-md shadow-purple-950/50 disabled:opacity-50"
            title="Compute Leave-One-Out Attribution & Token Heatmaps"
          >
            <Sparkles className={`w-3 h-3 ${isAttributing ? 'motion-safe:animate-spin' : ''}`} />
            {isAttributing ? 'Ablating...' : 'Run Attribution'}
          </button>

          <button
            onClick={() => void forkNode(id)}
            className="nodrag flex items-center justify-center gap-1 py-1.5 px-2 rounded-md bg-slate-900 hover:bg-purple-500/20 text-purple-300 border border-purple-500/30 text-xs font-mono transition-colors"
            title="Fork Branch & Compare in Diff Node"
          >
            <GitFork className="w-3 h-3" />
          </button>
        </div>
      </div>
      </BorderGlow>

      <Handle
        type="target"
        position={Position.Left}
        className="!bg-purple-400 !border-slate-900"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-purple-400 !border-slate-900"
      />
    </div>
  );
};
