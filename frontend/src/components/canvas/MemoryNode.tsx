import React, { useEffect, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Brain,
  VolumeX,
  Volume2,
  GitFork,
  Trash2,
  Sparkles,
  Flame,
  Pencil,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import type { TokenAttentionItem } from '../../types/graph';
import { getAttributionColorTier } from '../../utils/streamClient';
import { TokenHeatmap } from './TokenHeatmap';

export const MemoryNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const toggleMute = useGraphStore((s) => s.toggleMute);
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const forkNode = useGraphStore((s) => s.forkNode);
  const deleteNode = useGraphStore((s) => s.deleteNode);

  const title = (data.title as string) || 'Memory Checkpoint';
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
      className={`loom-node-card glass-panel group relative w-[356px] rounded-2xl overflow-hidden ${
        isMuted
          ? 'opacity-45 grayscale border-white/[0.04]'
          : selected
          ? 'ring-1 ring-sky-400/80 shadow-[0_0_32px_-8px_rgba(56,189,248,0.42),0_18px_44px_-10px_rgba(0,0,0,0.75)]'
          : 'hover:border-sky-400/35'
      }`}
    >
      {/* Top luminous accent hairline */}
      <div
        aria-hidden="true"
        className={`h-[2px] w-full bg-gradient-to-r from-transparent ${
          isMuted ? 'via-slate-600/50' : 'via-sky-400/80'
        } to-transparent`}
      />

      {/* Header */}
      <div className="glass-panel-header px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0 shadow-[0_0_12px_-2px_rgba(56,189,248,0.3)]">
            <Brain className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[9px] font-mono uppercase tracking-[0.14em] text-sky-400/80">
              {isMuted ? 'Muted Memory' : 'Memory State'}
            </div>
            <input
              type="text"
              value={title}
              onChange={(e) => updateNodeData(id, { title: e.target.value })}
              aria-label="Memory checkpoint title"
              className="nodrag bg-transparent text-[13px] font-display font-semibold text-slate-100 truncate max-w-[140px] focus:outline-none focus:text-sky-200 border-b border-transparent focus:border-sky-400/50 transition-colors"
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
              title={isMuted ? 'Unmute Memory Checkpoint' : 'Mute Memory Checkpoint'}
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
              title="Fork Memory Variant"
              className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-purple-500/20 hover:text-purple-300 transition-colors"
            >
              <GitFork className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => deleteNode(id)}
              title="Delete Node"
              className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-2.5">
        {hasHeatmap && (
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-slate-500 uppercase tracking-wider">Attention View</span>
            <div className="flex items-center bg-black/40 rounded-lg p-0.5 border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setViewMode('heatmap')}
                className={`nodrag flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  viewMode === 'heatmap'
                    ? 'bg-sky-500/20 text-sky-200 font-semibold'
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
            className="nodrag nowheel loom-recessed w-full h-[84px] rounded-xl px-3 py-2.5 text-[12.5px] text-slate-200 placeholder:text-slate-500 font-sans resize-none focus:outline-none focus:border-sky-400/50 transition-colors leading-relaxed"
            value={content}
            onChange={(e) => updateNodeData(id, { content: e.target.value })}
            placeholder="Persistent state or conversation checkpoint..."
          />
        )}
      </div>

      <Handle
        type="target"
        position={Position.Left}
        className="!bg-sky-400 !text-sky-400"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-sky-400 !text-sky-400"
      />
    </div>
  );
};
