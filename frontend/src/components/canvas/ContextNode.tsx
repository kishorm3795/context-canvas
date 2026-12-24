import React, { useEffect, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  FileText,
  VolumeX,
  Volume2,
  Hash,
  Sparkles,
  GitFork,
  Trash2,
  Flame,
  Pencil,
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

  const title = (data.title as string) || 'Context Chunk';
  const content = (data.content as string) || '';
  const tokenCount = Number(data.token_count) || 0;
  const isMuted = Boolean(data.muted);
  const weight = Number(data.weight ?? 1.0);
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

  return (
    <div
      className={`glass-panel w-[372px] rounded-xl transition-all duration-200 overflow-hidden ${
        isMuted
          ? 'opacity-40 grayscale border-slate-700/50'
          : selected
          ? 'ring-2 ring-amber-400 shadow-amber-500/20 shadow-xl'
          : 'hover:border-amber-400/45'
      }`}
    >
      <div className="glass-panel-header px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-white/5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1 rounded bg-amber-500/20 text-amber-400 shrink-0">
            <FileText className="w-3.5 h-3.5" />
          </div>
          <span className="text-xs font-semibold tracking-wide text-slate-200 font-mono truncate">
            {title}
          </span>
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
              className="flex items-center gap-0.5 text-[10px] font-mono font-semibold tabular-nums px-1.5 py-0.5 rounded border"
            >
              <Sparkles className="w-2.5 h-2.5" />
              {(attributionScore * 100).toFixed(0)}%
            </span>
          )}

          <span className="flex items-center gap-0.5 text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-white/5">
            <Hash className="w-2.5 h-2.5" />
            {tokenCount}t
          </span>

          <button
            onClick={() => toggleMute(id)}
            title={isMuted ? 'Unmute Context Node' : 'Mute Context Node'}
            className={`nodrag p-1 rounded transition-colors ${
              isMuted
                ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500/30'
                : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
            }`}
          >
            {isMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
          </button>

          <button
            onClick={() => void forkNode(id)}
            title="Fork Context Branch"
            className="nodrag p-1 rounded bg-slate-800 text-slate-400 hover:bg-purple-500/20 hover:text-purple-300 transition-colors"
          >
            <GitFork className="w-3 h-3" />
          </button>

          <button
            onClick={() => deleteNode(id)}
            title="Delete Context Node"
            className="nodrag p-1 rounded bg-slate-800 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 transition-colors"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="p-3 space-y-2.5">
        {hasHeatmap && (
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-slate-500 uppercase tracking-wider">Attention View</span>
            <div className="flex items-center bg-slate-950/80 rounded-md p-0.5 border border-white/5">
              <button
                onClick={() => setViewMode('heatmap')}
                className={`nodrag flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
                  viewMode === 'heatmap'
                    ? 'bg-amber-500/25 text-amber-200 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Flame className="w-2.5 h-2.5" />
                Heatmap
              </button>
              <button
                onClick={() => setViewMode('edit')}
                className={`nodrag flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
                  viewMode === 'edit'
                    ? 'bg-slate-800 text-slate-200 font-semibold'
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
            className="min-h-[80px] max-h-32"
          />
        ) : (
          <textarea
            className="nodrag nowheel w-full h-20 bg-slate-950/60 border border-white/5 rounded-md p-2 text-xs text-slate-300 font-sans resize-none focus:outline-none focus:border-amber-500/50 leading-relaxed"
            value={content}
            onChange={(e) => updateNodeData(id, { content: e.target.value })}
            placeholder="Retrieved context chunk or document..."
          />
        )}

        {/* Sensitivity Weight Slider */}
        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 pt-1">
          <span className="text-[10px] uppercase tracking-wider text-slate-500">Weight</span>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={weight}
              disabled={isMuted}
              onChange={(e) => updateNodeData(id, { weight: parseFloat(e.target.value) })}
              className="nodrag w-20 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-amber-400 disabled:opacity-50"
            />
            <span className="w-8 text-right text-slate-200 font-medium tabular-nums">{weight.toFixed(2)}</span>
          </div>
        </div>

        {/* Influential Token Highlights */}
        {tokenHighlights.length > 0 && !isMuted && (
          <div className="pt-1.5 border-t border-white/5">
            <div className="text-[9px] uppercase tracking-wider text-slate-500 font-mono mb-1">
              Top Influential Tokens:
            </div>
            <div className="flex flex-wrap gap-1">
              {tokenHighlights.map((th, i) => (
                <span
                  key={i}
                  className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-amber-500/15 border border-amber-500/30 text-amber-200"
                >
                  "{th.token}" <span className="opacity-70 text-[9px]">({th.score.toFixed(2)})</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <Handle
        type="target"
        position={Position.Left}
        className="!bg-amber-400 !border-slate-900"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-amber-400 !border-slate-900"
      />
    </div>
  );
};
