import React, { useEffect, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { ShieldCheck, Pin, Hash, Sparkles, Flame, Pencil } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import type { TokenAttentionItem } from '../../types/graph';
import { getAttributionColorTier } from '../../utils/streamClient';
import { TokenHeatmap } from './TokenHeatmap';

export const SystemNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const title = (data.title as string) || 'System Persona';
  const content = (data.content as string) || '';
  const tokenCount = Number(data.token_count) || 0;
  const isMuted = Boolean(data.muted);
  const attributionScore =
    data.attribution_score !== undefined && data.attribution_score !== null
      ? Number(data.attribution_score)
      : null;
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
        selected ? 'ring-2 ring-emerald-400 shadow-emerald-500/20 shadow-xl' : 'hover:border-emerald-400/45'
      }`}
    >
      <div className="glass-panel-header px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-emerald-500/20 bg-emerald-950/20">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1 rounded bg-emerald-500/20 text-emerald-400 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" />
          </div>
          <span className="text-xs font-semibold tracking-wide text-slate-200 uppercase font-mono truncate">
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
          <span className="flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 whitespace-nowrap">
            <Pin className="w-2.5 h-2.5" /> Pinned
          </span>
          <span className="flex items-center gap-0.5 text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-white/5">
            <Hash className="w-2.5 h-2.5" />
            {tokenCount}t
          </span>
        </div>
      </div>

      <div className="p-3 space-y-2">
        {hasHeatmap && (
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-slate-500 uppercase tracking-wider">Attention View</span>
            <div className="flex items-center bg-slate-950/80 rounded-md p-0.5 border border-white/5">
              <button
                onClick={() => setViewMode('heatmap')}
                className={`nodrag flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
                  viewMode === 'heatmap'
                    ? 'bg-emerald-500/25 text-emerald-200 font-semibold'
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
            className="nodrag nowheel w-full h-20 bg-slate-950/60 border border-white/5 rounded-md p-2 text-xs text-slate-300 font-sans resize-none focus:outline-none focus:border-emerald-500/50 leading-relaxed"
            value={content}
            onChange={(e) => updateNodeData(id, { content: e.target.value })}
            placeholder="System instructions & persona..."
          />
        )}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!bg-emerald-400 !border-slate-900"
      />
    </div>
  );
};
