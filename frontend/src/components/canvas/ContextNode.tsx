import React, { useEffect, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  FileText,
  VolumeX,
  Volume2,
  Sparkles,
  GitFork,
  Trash2,
  Flame,
  Pencil,
  ShieldAlert,
  Award,
  Play,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import type { TokenAttentionItem, TokenHighlight } from '../../types/graph';
import { getAttributionColorTier } from '../../utils/streamClient';
import { TokenHeatmap } from './TokenHeatmap';

export const ContextNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const toggleMute = useGraphStore((s) => s.toggleMute);
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const forkNode = useGraphStore((s) => s.forkNode);
  const deleteNode = useGraphStore((s) => s.deleteNode);
  const nodes = useGraphStore((s) => s.nodes);
  const compileGraph = useGraphStore((s) => s.compileGraph);
  const runLLMStream = useGraphStore((s) => s.runLLMStream);

  const title = (data.title as string) || 'Context Chunk';
  const content = (data.content as string) || '';
  const tokenCount = Number(data.token_count) || 0;
  const isMuted = Boolean(data.muted);
  const weight = Number(data.weight ?? 1.0);
  const ragRole = (data.rag_role as 'gold' | 'distractor' | 'none') || 'none';
  const attributionScore =
    data.attribution_score !== undefined && data.attribution_score !== null
      ? Number(data.attribution_score)
      : null;
  const tokenHighlights = (data.token_highlights as TokenHighlight[]) || [];
  const tokenAttention = (data.token_attention as TokenAttentionItem[]) || [];

  const hasHeatmap = tokenAttention.length > 0 && !isMuted;
  const [viewMode, setViewMode] = useState<'heatmap' | 'edit'>('heatmap');

  useEffect(() => {
    if (tokenAttention.length > 0 && !isMuted) {
      setViewMode('heatmap');
    }
  }, [tokenAttention, isMuted]);

  const tier = attributionScore !== null ? getAttributionColorTier(attributionScore) : null;

  const isDistractorCulprit =
    !isMuted &&
    attributionScore !== null &&
    ((ragRole === 'distractor' && attributionScore >= 0.3) ||
      (ragRole === 'none' && attributionScore >= 0.65));
  const isGoldIgnored =
    !isMuted && ragRole === 'gold' && attributionScore !== null && attributionScore < 0.3;
  const isGoldDriving =
    !isMuted && ragRole === 'gold' && attributionScore !== null && attributionScore >= 0.45;

  const handleMuteAndRerun = async () => {
    if (!isMuted) toggleMute(id);
    await compileGraph();
    const llm = nodes.find((n) => n.type === 'llm_runner');
    if (llm) {
      await runLLMStream(llm.id);
    }
  };

  return (
    <div
      className={`loom-node-card glass-panel group relative w-[364px] rounded-2xl overflow-hidden ${
        isMuted
          ? 'opacity-45 grayscale border-white/[0.04]'
          : selected
          ? 'ring-1 ring-amber-400/80 shadow-[0_0_32px_-8px_rgba(251,191,36,0.42),0_18px_44px_-10px_rgba(0,0,0,0.75)]'
          : 'hover:border-amber-400/35'
      }`}
    >
      {/* Top luminous accent hairline */}
      <div
        aria-hidden="true"
        className={`h-[2px] w-full bg-gradient-to-r from-transparent ${
          isMuted ? 'via-slate-600/50' : 'via-amber-400/80'
        } to-transparent`}
      />

      {/* Header */}
      <div className="glass-panel-header px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0 shadow-[0_0_12px_-2px_rgba(251,191,36,0.3)]">
            <FileText className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[9px] font-mono uppercase tracking-[0.14em] text-amber-400/80">
              {isMuted ? 'Muted Context' : 'Context Chunk'}
            </div>
            <input
              type="text"
              value={title}
              onChange={(e) => updateNodeData(id, { title: e.target.value })}
              aria-label="Context chunk title"
              className="nodrag bg-transparent text-[13px] font-display font-semibold text-slate-100 truncate max-w-[155px] focus:outline-none focus:text-amber-200 border-b border-transparent focus:border-amber-400/50 transition-colors"
            />
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {attributionScore !== null && tier && !isMuted && (
            <span
              style={{
                backgroundColor: tier.backgroundColor,
                borderColor: tier.borderColor,
                color: tier.color,
              }}
              title={`Attribution Score: ${(attributionScore * 100).toFixed(1)}% (${tier.label})`}
              className="flex items-center gap-0.5 text-[10px] font-mono font-semibold tabular-nums px-1.5 py-0.5 rounded-full border"
            >
              <Sparkles className="w-2.5 h-2.5" />
              {(attributionScore * 100).toFixed(0)}%
            </span>
          )}

          <span className="text-[10px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-white/[0.04] text-slate-300 border border-white/[0.08]">
            {tokenCount}t
          </span>

          <div className="flex items-center gap-0.5 ml-0.5 opacity-75 group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => toggleMute(id)}
              title={isMuted ? 'Unmute Context Node' : 'Mute Context Node'}
              className={`nodrag p-1.5 rounded-lg transition-colors ${
                isMuted
                  ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                  : 'text-slate-400 hover:bg-white/10 hover:text-slate-100'
              }`}
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => void forkNode(id)}
              title="Fork Context Branch"
              className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-purple-500/20 hover:text-purple-300 transition-colors"
            >
              <GitFork className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => deleteNode(id)}
              title="Delete Context Node"
              className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-3">
        {hasHeatmap && (
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-slate-500 uppercase tracking-wider">Attention View</span>
            <div className="flex items-center bg-black/40 rounded-lg p-0.5 border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setViewMode('heatmap')}
                className={`nodrag flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  viewMode === 'heatmap'
                    ? 'bg-amber-500/20 text-amber-200 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Flame className="w-2.5 h-2.5" />
                Heatmap
              </button>
              <button
                type="button"
                onClick={() => setViewMode('edit')}
                className={`nodrag flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  viewMode === 'edit'
                    ? 'bg-white/10 text-slate-100 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Pencil className="w-2.5 h-2.5" />
                Edit
              </button>
            </div>
          </div>
        )}

        {hasHeatmap && viewMode === 'heatmap' ? (
          <TokenHeatmap
            tokens={tokenAttention}
            fallbackText={content}
            compact
            className="min-h-[82px] max-h-32"
          />
        ) : (
          <textarea
            className="nodrag nowheel loom-recessed w-full h-[84px] rounded-xl px-3 py-2.5 text-[12.5px] text-slate-200 placeholder:text-slate-500 font-sans resize-none focus:outline-none focus:border-amber-400/50 transition-colors leading-relaxed"
            value={content}
            onChange={(e) => updateNodeData(id, { content: e.target.value })}
            placeholder="Retrieved RAG chunk or document evidence..."
          />
        )}

        {/* RAG Triage Role Selector & Culprit Action */}
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          <span className="text-slate-500 uppercase tracking-wider">RAG Role</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                updateNodeData(id, { rag_role: ragRole === 'gold' ? 'none' : 'gold' })
              }
              title="Mark as ground-truth Gold Chunk"
              className={`nodrag inline-flex items-center gap-1 px-2 py-0.5 rounded-md border transition-colors ${
                ragRole === 'gold'
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 font-semibold'
                  : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-emerald-200'
              }`}
            >
              <Award className="w-2.5 h-2.5" />
              Gold
            </button>
            <button
              type="button"
              onClick={() =>
                updateNodeData(id, {
                  rag_role: ragRole === 'distractor' ? 'none' : 'distractor',
                })
              }
              title="Mark as suspected Distractor Chunk"
              className={`nodrag inline-flex items-center gap-1 px-2 py-0.5 rounded-md border transition-colors ${
                ragRole === 'distractor'
                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-200 font-semibold'
                  : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-rose-200'
              }`}
            >
              <ShieldAlert className="w-2.5 h-2.5" />
              Distractor
            </button>
          </div>
        </div>

        {isDistractorCulprit && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-rose-500/12 border border-rose-400/35 text-[10.5px] font-mono text-rose-200">
            <span className="truncate">
              {ragRole === 'distractor' ? 'Distractor owning output' : 'Dominant culprit chunk'}
            </span>
            <button
              type="button"
              onClick={() => void handleMuteAndRerun()}
              className="nodrag inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-semibold shrink-0 transition-colors"
            >
              <Play className="w-2.5 h-2.5 fill-current" />
              Mute &amp; Re-run
            </button>
          </div>
        )}

        {isGoldIgnored && (
          <div className="px-2.5 py-1.5 rounded-xl bg-amber-500/12 border border-amber-400/30 text-[10px] font-mono text-amber-200">
            Gold chunk underused (&lt;30%) — mute distractors or check prompt order.
          </div>
        )}

        {isGoldDriving && (
          <div className="px-2.5 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-400/30 text-[10px] font-mono text-emerald-200">
            Gold chunk actively driving the output.
          </div>
        )}

        {/* Sensitivity Weight Slider */}
        <div className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl bg-white/[0.025] border border-white/[0.05]">
          <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-slate-400">
            Weight
          </span>
          <div className="flex items-center gap-2.5 flex-1 justify-end">
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={weight}
              disabled={isMuted}
              onChange={(e) => updateNodeData(id, { weight: parseFloat(e.target.value) })}
              className="nodrag loom-slider w-28 text-amber-400 disabled:opacity-40"
              style={{
                background: `linear-gradient(to right, rgba(251,191,36,0.75) ${weight * 100}%, rgba(148,163,184,0.18) ${weight * 100}%)`,
              }}
            />
            <span className="w-9 text-right text-[11px] font-mono font-semibold text-amber-200 tabular-nums">
              {weight.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Influential Token Highlights */}
        {tokenHighlights.length > 0 && !isMuted && (
          <div className="pt-1 space-y-1.5">
            <div className="text-[9px] uppercase tracking-[0.14em] text-slate-500 font-mono">
              Key Influential Spans
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tokenHighlights.map((th, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/12 border border-amber-400/25 text-amber-200"
                >
                  <span>&ldquo;{th.token}&rdquo;</span>
                  <span className="text-amber-400/75 text-[9px] tabular-nums">
                    {th.score.toFixed(2)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <Handle
        type="target"
        position={Position.Left}
        className="!bg-amber-400 !text-amber-400"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-amber-400 !text-amber-400"
      />
    </div>
  );
};
