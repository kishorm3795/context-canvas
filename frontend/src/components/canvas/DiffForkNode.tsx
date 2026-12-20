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
  const tokenDelta = data.token_delta !== undefined && data.token_delta !== null ? Number(data.token_delta) : 0;
  const similarity =
    data.semantic_similarity !== undefined && data.semantic_similarity !== null
      ? Number(data.semantic_similarity)
      : null;
  const compareMode = (data.compare_mode as 'output' | 'prompt') || 'output';
  const diffMode = (data.diff_mode as 'word' | 'line') || 'word';
  const hunks = (data.hunks as DiffHunk[]) || [];
  const addedTerms = (data.added_terms as string[]) || [];
  const removedTerms = (data.removed_terms as string[]) || [];

  // Run initial diff calculation if hunks haven't been computed yet
  useEffect(() => {
    if (hunks.length === 0 && (branchAOutput || branchBOutput)) {
      void syncAndDiffNode(id, false);
    }
  }, [id, hunks.length, branchAOutput, branchBOutput, syncAndDiffNode]);

  const simPct = similarity !== null ? Math.round(similarity * 100) : null;
  let simBadgeClass = 'bg-slate-800 text-slate-300 border-white/10';
  let simBarClass = 'bg-purple-400';
  if (simPct !== null) {
    if (simPct >= 85) {
      simBadgeClass = 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
      simBarClass = 'bg-emerald-400';
    } else if (simPct >= 50) {
      simBadgeClass = 'bg-amber-500/20 text-amber-300 border-amber-500/40';
      simBarClass = 'bg-amber-400';
    } else {
      simBadgeClass = 'bg-rose-500/20 text-rose-300 border-rose-500/40';
      simBarClass = 'bg-rose-500';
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
      className={`glass-panel w-[430px] rounded-xl transition-all duration-200 overflow-hidden ${
        selected
          ? 'ring-2 ring-purple-400 shadow-purple-500/25 shadow-xl'
          : 'border-purple-500/30 hover:border-purple-400/50'
      }`}
    >
      {/* Header */}
      <div className="glass-panel-header px-3.5 py-2.5 flex items-center justify-between border-b border-purple-500/20 bg-purple-950/30">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1 rounded bg-purple-500/20 text-purple-400 shrink-0">
            <GitCompare className="w-3.5 h-3.5" />
          </div>
          <input
            type="text"
            value={title}
            onChange={(e) => updateNodeData(id, { title: e.target.value })}
            aria-label="Diff fork node title"
            className="nodrag bg-transparent text-xs font-semibold tracking-wide text-slate-200 font-mono truncate max-w-[175px] focus:outline-none focus:text-purple-300"
          />
        </div>

        <div className="flex items-center gap-1.5">
          {simPct !== null && (
            <span
              className={`flex items-center gap-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${simBadgeClass}`}
            >
              <Sparkles className="w-2.5 h-2.5" />
              {simPct}% SIM
            </span>
          )}

          <button
            onClick={() => void swapDiffBranches(id)}
            title="Swap Branch A and Branch B"
            className="nodrag p-1 rounded bg-slate-800 text-slate-400 hover:bg-purple-500/20 hover:text-purple-300 transition-colors"
          >
            <ArrowLeftRight className="w-3 h-3" />
          </button>

          <button
            onClick={() => void syncAndDiffNode(id, true)}
            title="Sync Upstream Branches & Recompute Diff"
            className="nodrag p-1 rounded bg-slate-800 text-slate-400 hover:bg-cyan-500/20 hover:text-cyan-300 transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
          </button>

          <button
            onClick={() => deleteNode(id)}
            title="Delete Diff Node"
            className="nodrag p-1 rounded bg-slate-800 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 transition-colors"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Controls & Metrics */}
      <div className="p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          {/* Source compare mode */}
          <div className="flex items-center bg-slate-950/80 rounded-md p-0.5 border border-white/5">
            <button
              onClick={() => void handleToggleCompareMode('output')}
              className={`nodrag px-2 py-0.5 rounded transition-colors ${
                compareMode === 'output'
                  ? 'bg-purple-500/30 text-purple-200 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Outputs
            </button>
            <button
              onClick={() => void handleToggleCompareMode('prompt')}
              className={`nodrag px-2 py-0.5 rounded transition-colors ${
                compareMode === 'prompt'
                  ? 'bg-purple-500/30 text-purple-200 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Prompts
            </button>
          </div>

          {/* Diff granularity & layout toggle */}
          <div className="flex items-center gap-1.5">
            <div className="flex items-center bg-slate-950/80 rounded-md p-0.5 border border-white/5">
              <button
                onClick={() => void handleToggleDiffMode('word')}
                className={`nodrag px-1.5 py-0.5 rounded transition-colors ${
                  diffMode === 'word' ? 'bg-slate-800 text-cyan-300' : 'text-slate-500'
                }`}
              >
                Word
              </button>
              <button
                onClick={() => void handleToggleDiffMode('line')}
                className={`nodrag px-1.5 py-0.5 rounded transition-colors ${
                  diffMode === 'line' ? 'bg-slate-800 text-cyan-300' : 'text-slate-500'
                }`}
              >
                Line
              </button>
            </div>

            <div className="flex items-center bg-slate-950/80 rounded-md p-0.5 border border-white/5">
              <button
                onClick={() => setViewMode('unified')}
                title="Unified Inline Diff"
                className={`nodrag p-1 rounded ${
                  viewMode === 'unified' ? 'bg-slate-800 text-purple-300' : 'text-slate-500'
                }`}
              >
                <AlignJustify className="w-3 h-3" />
              </button>
              <button
                onClick={() => setViewMode('split')}
                title="Edit Split A/B Inputs"
                className={`nodrag p-1 rounded ${
                  viewMode === 'split' ? 'bg-slate-800 text-purple-300' : 'text-slate-500'
                }`}
              >
                <Columns2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Branch telemetry strip */}
        <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-slate-950/70 border border-white/5 font-mono text-[10px]">
          <div className="truncate">
            <span className="text-cyan-400 font-semibold">A:</span>{' '}
            <span className="text-slate-300">{branchALabel}</span>
            <div className="text-slate-500">{branchATokens}t</div>
          </div>
          <div className="text-center border-x border-white/5">
            <div className="text-[9px] uppercase text-slate-500">Token Delta</div>
            <div
              className={`font-semibold ${
                tokenDelta > 0 ? 'text-amber-300' : tokenDelta < 0 ? 'text-emerald-300' : 'text-slate-400'
              }`}
            >
              {tokenDelta > 0 ? `+${tokenDelta}t` : `${tokenDelta}t`}
            </div>
          </div>
          <div className="truncate text-right">
            <span className="text-purple-400 font-semibold">B:</span>{' '}
            <span className="text-slate-300">{branchBLabel}</span>
            <div className="text-slate-500">{branchBTokens}t</div>
          </div>
        </div>

        {/* Similarity Meter */}
        {simPct !== null && (
          <div className="h-1 w-full bg-slate-800 rounded-full overflow-hidden">
            <div
              className={`h-full ${simBarClass} transition-all duration-300`}
              style={{ width: `${Math.max(3, simPct)}%` }}
            />
          </div>
        )}

        {/* Unified Inline Diff View OR Split Editable View */}
        {viewMode === 'unified' ? (
          <div className="nodrag nowheel max-h-44 overflow-y-auto p-2.5 rounded-lg bg-slate-950/85 border border-purple-500/20 font-mono text-[11px] leading-relaxed whitespace-pre-wrap select-text">
            {hunks.length > 0 ? (
              hunks.map((h, idx) => {
                if (h.type === 'delete') {
                  return (
                    <span
                      key={idx}
                      className="bg-rose-500/20 text-rose-300 line-through decoration-rose-400/80 px-0.5 rounded-sm"
                    >
                      {h.text}
                    </span>
                  );
                }
                if (h.type === 'insert') {
                  return (
                    <span
                      key={idx}
                      className="bg-emerald-500/20 text-emerald-300 px-0.5 rounded-sm border-b border-emerald-400/40"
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
                Connect Branch A & Branch B runners (or switch to Split view to enter text) and click Sync.
              </span>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="text-[9px] font-mono uppercase text-cyan-400 mb-1 truncate">
                Branch A ({branchALabel})
              </div>
              <textarea
                value={branchAOutput}
                onChange={(e) => updateNodeData(id, { branch_a_output: e.target.value })}
                onBlur={() => void syncAndDiffNode(id, false)}
                placeholder="Branch A text..."
                className="nodrag nowheel w-full h-28 bg-slate-950/80 border border-cyan-500/20 rounded-md p-2 text-[11px] font-mono text-slate-200 resize-none focus:outline-none focus:border-cyan-400/60 leading-relaxed"
              />
            </div>
            <div>
              <div className="text-[9px] font-mono uppercase text-purple-400 mb-1 truncate">
                Branch B ({branchBLabel})
              </div>
              <textarea
                value={branchBOutput}
                onChange={(e) => updateNodeData(id, { branch_b_output: e.target.value })}
                onBlur={() => void syncAndDiffNode(id, false)}
                placeholder="Branch B text..."
                className="nodrag nowheel w-full h-28 bg-slate-950/80 border border-purple-500/20 rounded-md p-2 text-[11px] font-mono text-slate-200 resize-none focus:outline-none focus:border-purple-400/60 leading-relaxed"
              />
            </div>
          </div>
        )}

        {/* Divergent Terms Strip */}
        {(removedTerms.length > 0 || addedTerms.length > 0) && (
          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-white/5">
            {removedTerms.slice(0, 4).map((term) => (
              <span
                key={`rem-${term}`}
                className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30"
              >
                -{term}
              </span>
            ))}
            {addedTerms.slice(0, 4).map((term) => (
              <span
                key={`add-${term}`}
                className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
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
        className="!bg-cyan-400 !border-slate-900"
      />
      <Handle
        id="branch_b"
        type="target"
        position={Position.Left}
        style={{ top: '68%' }}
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
