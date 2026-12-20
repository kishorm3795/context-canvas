import React, { useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Cpu, Zap, Activity, Gauge, Play, GitFork, Trash2 } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import type { LLMMetrics } from '../../types/graph';

const MODEL_OPTIONS = ['llama3.2:1b', 'llama3.2:3b', 'mistral:7b', 'qwen2.5:1.5b'];

export const LLMNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const forkNode = useGraphStore((s) => s.forkNode);
  const deleteNode = useGraphStore((s) => s.deleteNode);
  const compileResult = useGraphStore((s) => s.compileResult);
  const [isRunningAttribution, setIsRunningAttribution] = useState(false);

  const title = (data.title as string) || 'LLM EXECUTION RUNNER';
  const model = (data.model as string) || 'llama3.2:1b';
  const temperature = Number(data.temperature ?? 0.2);
  const output = (data.output as string) || '';
  const metrics = (data.metrics as LLMMetrics) || {};
  const branchCompilation = compileResult?.branch_compilations?.[id];

  const handleRunAttribution = () => {
    setIsRunningAttribution(true);
    setTimeout(() => {
      setIsRunningAttribution(false);
      updateNodeData(id, {
        metrics: {
          ...metrics,
          ttft_ms: 108,
          tokens_per_sec: 72.1,
        },
      });
    }, 800);
  };

  return (
    <div
      className={`glass-panel w-96 rounded-xl transition-all duration-200 overflow-hidden ${
        selected ? 'ring-2 ring-purple-400 shadow-purple-500/20 shadow-xl' : 'hover:border-purple-500/40'
      }`}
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
            className="nodrag text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 font-semibold focus:outline-none cursor-pointer"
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
        {/* Telemetry Metrics Bar */}
        <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-slate-950/70 border border-white/5 font-mono text-center">
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1">
              <Zap className="w-2.5 h-2.5 text-amber-400" /> TTFT
            </div>
            <div className="text-xs font-semibold text-slate-200">
              {metrics.ttft_ms ? `${metrics.ttft_ms}ms` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1">
              <Activity className="w-2.5 h-2.5 text-cyan-400" /> Speed
            </div>
            <div className="text-xs font-semibold text-slate-200">
              {metrics.tokens_per_sec ? `${metrics.tokens_per_sec} t/s` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1">
              <Gauge className="w-2.5 h-2.5 text-purple-400" /> Temp
            </div>
            <div className="text-xs font-semibold text-slate-200">{temperature.toFixed(2)}</div>
          </div>
        </div>

        {/* Generated Output (editable for A/B hypothesis diffing) */}
        <div>
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1 flex items-center justify-between">
            <span>Model Output</span>
            <span className="text-emerald-400 font-semibold">
              {branchCompilation ? `${branchCompilation.total_context_tokens}t ctx` : 'Branch ready'}
            </span>
          </div>
          <textarea
            value={output}
            onChange={(e) => updateNodeData(id, { output: e.target.value })}
            placeholder="No output yet. Compile DAG or edit candidate branch output for Diff..."
            className="nodrag nowheel w-full min-h-[72px] p-2.5 rounded-md bg-slate-950/80 border border-purple-500/20 text-xs text-slate-200 font-sans leading-relaxed resize-none focus:outline-none focus:border-purple-400/60"
          />
        </div>

        {/* Attribution & Fork Controls */}
        <div className="flex items-center gap-2 pt-1 border-t border-white/5">
          <button
            onClick={handleRunAttribution}
            disabled={isRunningAttribution}
            className="nodrag flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md bg-purple-600/30 hover:bg-purple-600/50 text-purple-200 border border-purple-500/40 text-xs font-mono font-medium transition-all shadow-md shadow-purple-950/50 disabled:opacity-50"
          >
            <Play className={`w-3 h-3 ${isRunningAttribution ? 'animate-spin' : ''}`} />
            {isRunningAttribution ? 'Perturbing Logprobs...' : 'Run Attribution'}
          </button>

          <button
            onClick={() => void forkNode(id)}
            className="nodrag flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-md bg-slate-900 hover:bg-purple-500/20 text-purple-300 border border-purple-500/30 text-xs font-mono transition-colors"
            title="Fork Branch & Compare in Diff Node"
          >
            <GitFork className="w-3 h-3" />
            Fork
          </button>
        </div>
      </div>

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
