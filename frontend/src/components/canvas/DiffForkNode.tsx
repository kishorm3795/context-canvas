import React, { useEffect, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  GitCompare,
  ArrowLeftRight,
  RefreshCw,
  Trash2,
  Columns2,
  AlignJustify,
  Sparkles,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import type { DiffHunk } from '../../types/graph';

export const DiffForkNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const syncAndDiffNode = useGraphStore((s) => s.syncAndDiffNode);
  const swapDiffBranches = useGraphStore((s) => s.swapDiffBranches);
  const deleteNode = useGraphStore((s) => s.deleteNode);
  const compileGraph = useGraphStore((s) => s.compileGraph);

  const [viewMode, setViewMode] = useState<'unified' | 'split'>('unified');

  const title = (data.title as string) || 'Branch Diff';
  const branchALabel = (data.branch_a_label as string) || 'Branch A';
  const branchBLabel = (data.branch_b_label as string) || 'Branch B';
  const branchAOutput = (data.branch_a_output as string) || '';
  const branchBOutput = (data.branch_b_output as string) || '';
  const branchATokens = Number(data.branch_a_tokens ?? 0);
  const branchBTokens = Number(data.branch_b_tokens ?? 0);
  const tokenDelta =
    data.token_delta !== undefined && data.token_delta !== null ? Number(data.token_delta) : 0;
  const similarity =
    data.semantic_similarity !== undefined && data.semantic_similarity !== null
      ? Number(data.semantic_similarity)
      : null;
  const compareMode = (data.compare_mode as 'output' | 'prompt') || 'output';
  const diffMode = (data.diff_mode as 'word' | 'line') || 'word';
  const hunks = (data.hunks as DiffHunk[]) || [];
  const addedTerms = (data.added_terms as string[]) || [];
  const removedTerms = (data.removed_terms as string[]) || [];

  useEffect(() => {
    if (hunks.length === 0 && (branchAOutput || branchBOutput)) {
      void syncAndDiffNode(id, false);
    }
  }, [id, hunks.length, branchAOutput, branchBOutput, syncAndDiffNode]);

  const simPct = similarity !== null ? Math.round(similarity * 100) : null;
  let simBadgeClass = 'bg-white/[0.05] text-slate-300 border-white/10';
  let simBarClass = 'from-fuchsia-400 to-purple-400';
  if (simPct !== null) {
    if (simPct >= 85) {
      simBadgeClass = 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35';
      simBarClass = 'from-emerald-400 to-teal-300';
    } else if (simPct >= 50) {
      simBadgeClass = 'bg-amber-500/15 text-amber-300 border-amber-400/35';
      simBarClass = 'from-amber-400 to-yellow-300';
    } else {
      simBadgeClass = 'bg-rose-500/15 text-rose-300 border-rose-400/35';
      simBarClass = 'from-rose-500 to-pink-400';
    }
  }

  const handleToggleCompareMode = async (nextMode: 'output' | 'prompt') => {
    updateNodeData(id, { compare_mode: nextMode });
    if (nextMode === 'prompt') {
      await compileGraph();
    }
    await syncAndDiffNode(id, true);
  };

  const handleToggleDiffMode = async (nextGranularity: 'word' | 'line') => {
    updateNodeData(id, { diff_mode: nextGranularity });
    await syncAndDiffNode(id, false);
  };

  return (
    <div
      className={`loom-node-card glass-panel group relative w-[436px] rounded-2xl overflow-hidden ${
        selected
          ? 'ring-1 ring-fuchsia-400/85 shadow-[0_0_36px_-8px_rgba(217,70,239,0.48),0_18px_44px_-10px_rgba(0,0,0,0.78)]'
          : 'hover:border-fuchsia-400/40'
      }`}
    >
      {/* Top orchid-to-violet luminous hairline */}
      <div
        aria-hidden="true"
        className="h-[2px] w-full bg-gradient-to-r from-cyan-400/75 via-fuchsia-400/90 to-purple-400/75"
      />

      {/* Header */}
      <div className="glass-panel-header px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-fuchsia-500/15 border border-fuchsia-400/35 text-fuchsia-300 flex items-center justify-center shrink-0 shadow-[0_0_12px_-2px_rgba(217,70,239,0.35)]">
            <GitCompare className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[9px] font-mono uppercase tracking-[0.14em] text-fuchsia-300/85">
              A/B Divergence
            </div>
            <input
              type="text"
              value={title}
              onChange={(e) => updateNodeData(id, { title: e.target.value })}
              aria-label="Diff fork node title"
              className="nodrag bg-transparent text-[13px] font-display font-semibold text-slate-100 truncate max-w-[185px] focus:outline-none focus:text-fuchsia-200 border-b border-transparent focus:border-fuchsia-400/50 transition-colors"
            />
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {simPct !== null && (
            <span
              className={`flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border tabular-nums ${simBadgeClass}`}
            >
              <Sparkles className="w-2.5 h-2.5" />
              {simPct}%
            </span>
          )}

          <div className="flex items-center gap-0.5 ml-0.5 opacity-75 group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => void swapDiffBranches(id)}
              title="Swap Branch A and Branch B"
              className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-purple-500/20 hover:text-purple-200 transition-colors"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void syncAndDiffNode(id, true)}
              title="Sync Upstream Branches & Recompute Diff"
              className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-cyan-500/20 hover:text-cyan-200 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => deleteNode(id)}
              title="Delete Diff Node"
              className="nodrag p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-3">
        {/* Segmented Mode Controls */}
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          <div className="flex items-center bg-black/45 rounded-lg p-0.5 border border-white/[0.08]">
            <button
              type="button"
              onClick={() => void handleToggleCompareMode('output')}
              className={`nodrag px-2 py-0.5 rounded-md transition-colors ${
                compareMode === 'output'
                  ? 'bg-fuchsia-500/25 text-fuchsia-200 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Outputs
            </button>
            <button
              type="button"
              onClick={() => void handleToggleCompareMode('prompt')}
              className={`nodrag px-2 py-0.5 rounded-md transition-colors ${
                compareMode === 'prompt'
                  ? 'bg-fuchsia-500/25 text-fuchsia-200 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Prompts
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="flex items-center bg-black/45 rounded-lg p-0.5 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => void handleToggleDiffMode('word')}
                className={`nodrag px-2 py-0.5 rounded-md transition-colors ${
                  diffMode === 'word'
                    ? 'bg-white/10 text-cyan-200 font-semibold'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Word
              </button>
              <button
                type="button"
                onClick={() => void handleToggleDiffMode('line')}
                className={`nodrag px-2 py-0.5 rounded-md transition-colors ${
                  diffMode === 'line'
                    ? 'bg-white/10 text-cyan-200 font-semibold'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Line
              </button>
            </div>

            <div className="flex items-center bg-black/45 rounded-lg p-0.5 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setViewMode('unified')}
                title="Unified Inline Diff"
                className={`nodrag p-1 rounded-md transition-colors ${
                  viewMode === 'unified'
                    ? 'bg-white/10 text-fuchsia-200'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                <AlignJustify className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('split')}
                title="Edit Split A/B Inputs"
                className={`nodrag p-1 rounded-md transition-colors ${
                  viewMode === 'split'
                    ? 'bg-white/10 text-fuchsia-200'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                <Columns2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Branch Telemetry Strip */}
        <div className="grid grid-cols-3 divide-x divide-white/[0.06] rounded-xl loom-recessed py-2 px-1 font-mono text-[10px]">
          <div className="px-2 truncate">
            <div className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
              <span className="text-slate-200 truncate">{branchALabel}</span>
            </div>
            <div className="text-slate-500 tabular-nums mt-0.5">{branchATokens}t</div>
          </div>
          <div className="px-2 text-center">
            <div className="text-[9px] uppercase tracking-wider text-slate-500">Delta</div>
            <div
              className={`font-semibold tabular-nums mt-0.5 ${
                tokenDelta > 0
                  ? 'text-amber-300'
                  : tokenDelta < 0
                  ? 'text-emerald-300'
                  : 'text-slate-400'
              }`}
            >
              {tokenDelta > 0 ? `+${tokenDelta}t` : `${tokenDelta}t`}
            </div>
          </div>
          <div className="px-2 truncate text-right">
            <div className="flex items-center justify-end gap-1">
              <span className="text-slate-200 truncate">{branchBLabel}</span>
              <span className="w-1.5 h-1.5 rounded-full bg-purple-400 shrink-0" />
            </div>
            <div className="text-slate-500 tabular-nums mt-0.5">{branchBTokens}t</div>
          </div>
        </div>

        {/* Similarity Gauge */}
        {simPct !== null && (
          <div className="h-1.5 w-full bg-white/[0.06] rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${simBarClass} transition-all duration-300`}
              style={{ width: `${Math.max(4, simPct)}%` }}
            />
          </div>
        )}

        {/* Diff Content */}
        {viewMode === 'unified' ? (
          <div className="nodrag nowheel loom-recessed max-h-44 overflow-y-auto px-3 py-2.5 rounded-xl font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap select-text">
            {hunks.length > 0 ? (
              hunks.map((h, idx) => {
                if (h.type === 'delete') {
                  return (
                    <span
                      key={idx}
                      className="bg-rose-500/20 text-rose-200 line-through decoration-rose-400/80 px-0.5 rounded"
                    >
                      {h.text}
                    </span>
                  );
                }
                if (h.type === 'insert') {
                  return (
                    <span
                      key={idx}
                      className="bg-emerald-500/20 text-emerald-200 px-0.5 rounded border-b border-emerald-400/50"
                    >
                      {h.text}
                    </span>
                  );
                }
                return (
                  <span key={idx} className="text-slate-300">
                    {h.text}
                  </span>
                );
              })
            ) : (
              <span className="text-slate-500 italic">
                Connect Branch A & Branch B runners (or switch to Split view) and click Sync.
              </span>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="text-[9px] font-mono uppercase tracking-wider text-cyan-300 mb-1 truncate">
                Branch A · {branchALabel}
              </div>
              <textarea
                value={branchAOutput}
                onChange={(e) => updateNodeData(id, { branch_a_output: e.target.value })}
                onBlur={() => void syncAndDiffNode(id, false)}
                placeholder="Branch A text..."
                className="nodrag nowheel loom-recessed w-full h-28 rounded-xl p-2.5 text-[11px] font-mono text-slate-200 resize-none focus:outline-none focus:border-cyan-400/60 leading-relaxed"
              />
            </div>
            <div>
              <div className="text-[9px] font-mono uppercase tracking-wider text-purple-300 mb-1 truncate">
                Branch B · {branchBLabel}
              </div>
              <textarea
                value={branchBOutput}
                onChange={(e) => updateNodeData(id, { branch_b_output: e.target.value })}
                onBlur={() => void syncAndDiffNode(id, false)}
                placeholder="Branch B text..."
                className="nodrag nowheel loom-recessed w-full h-28 rounded-xl p-2.5 text-[11px] font-mono text-slate-200 resize-none focus:outline-none focus:border-purple-400/60 leading-relaxed"
              />
            </div>
          </div>
        )}

        {/* Divergent Terms Chips */}
        {(removedTerms.length > 0 || addedTerms.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/[0.06]">
            {removedTerms.slice(0, 4).map((term) => (
              <span
                key={`rem-${term}`}
                className="px-2 py-0.5 rounded-full text-[9.5px] font-mono bg-rose-500/12 text-rose-300 border border-rose-400/25"
              >
                -{term}
              </span>
            ))}
            {addedTerms.slice(0, 4).map((term) => (
              <span
                key={`add-${term}`}
                className="px-2 py-0.5 rounded-full text-[9.5px] font-mono bg-emerald-500/12 text-emerald-300 border border-emerald-400/25"
              >
                +{term}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Dual Branch Target Handles */}
      <Handle
        id="branch_a"
        type="target"
        position={Position.Left}
        style={{ top: '34%' }}
        className="!bg-cyan-400 !text-cyan-400"
      />
      <Handle
        id="branch_b"
        type="target"
        position={Position.Left}
        style={{ top: '68%' }}
        className="!bg-purple-400 !text-purple-400"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-fuchsia-400 !text-fuchsia-400"
      />
    </div>
  );
};
