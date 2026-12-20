import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Check, Terminal, Eye, VolumeX, GitBranch } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';

export const InspectorDrawer: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('__all__');
  const compileResult = useGraphStore((s) => s.compileResult);

  const branchEntries = compileResult?.branch_compilations
    ? Object.values(compileResult.branch_compilations)
    : [];

  const activeBranchView =
    selectedBranchId !== '__all__'
      ? branchEntries.find((b) => b.target_id === selectedBranchId) ?? null
      : null;

  const displayedPrompt = activeBranchView
    ? activeBranchView.assembled_prompt
    : compileResult?.assembled_prompt ?? '';

  const displayedIncluded = activeBranchView
    ? activeBranchView.nodes_included
    : compileResult?.nodes_included ?? [];

  const displayedMuted = activeBranchView
    ? activeBranchView.nodes_muted
    : compileResult?.nodes_muted ?? [];

  const copyPrompt = () => {
    if (!displayedPrompt) return;
    void navigator.clipboard.writeText(displayedPrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[95%] max-w-3xl">
      <div className="glass-panel rounded-xl overflow-hidden shadow-2xl transition-all duration-300">
        {/* Toggle Bar */}
        <div
          onClick={() => setIsOpen(!isOpen)}
          className="glass-panel-header px-4 py-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-800/60 transition-colors select-none"
        >
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-mono font-semibold text-slate-200">
              TELEMETRY & ASSEMBLED CONTEXT INSPECTOR
            </span>
            {compileResult && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                {displayedIncluded.length} nodes active
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono text-slate-400">
              {isOpen ? 'Collapse' : 'Expand Inspector'}
            </span>
            {isOpen ? (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            )}
          </div>
        </div>

        {/* Collapsible Content */}
        {isOpen && (
          <div className="p-4 space-y-3 max-h-72 overflow-y-auto bg-slate-950/70 border-t border-white/5">
            {compileResult ? (
              <>
                {branchEntries.length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap pb-1 border-b border-white/5">
                    <span className="text-[10px] font-mono text-slate-500 flex items-center gap-1 mr-1">
                      <GitBranch className="w-3 h-3 text-purple-400" /> Branch:
                    </span>
                    <button
                      onClick={() => setSelectedBranchId('__all__')}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono transition-colors ${
                        selectedBranchId === '__all__'
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
                          : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Full DAG ({compileResult.total_context_tokens}t)
                    </button>
                    {branchEntries.map((branch) => (
                      <button
                        key={branch.target_id}
                        onClick={() => setSelectedBranchId(branch.target_id)}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono transition-colors ${
                          selectedBranchId === branch.target_id
                            ? 'bg-purple-500/25 text-purple-200 border border-purple-400/40'
                            : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {branch.target_title} ({branch.total_context_tokens}t)
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">
                    Assembled Linear Prompt:
                  </span>
                  <button
                    onClick={copyPrompt}
                    className="flex items-center gap-1 text-[11px] font-mono px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    {copied ? 'Copied' : 'Copy Full Prompt'}
                  </button>
                </div>

                <pre className="p-3 rounded-lg bg-slate-900 border border-white/5 text-xs font-mono text-cyan-200/90 whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto">
                  {displayedPrompt || '(No active nodes wired to this target)'}
                </pre>

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div className="p-2.5 rounded-lg bg-slate-900/60 border border-emerald-500/20">
                    <div className="text-[10px] font-mono uppercase text-emerald-400 font-semibold mb-1 flex items-center gap-1">
                      <Eye className="w-3 h-3" /> Included Nodes ({displayedIncluded.length})
                    </div>
                    <ul className="text-xs font-mono space-y-1 text-slate-300">
                      {displayedIncluded.map((n) => (
                        <li key={n.id} className="flex justify-between text-[11px]">
                          <span>{n.title}</span>
                          <span className="text-slate-500">{n.token_count}t</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-2.5 rounded-lg bg-slate-900/60 border border-rose-500/20">
                    <div className="text-[10px] font-mono uppercase text-rose-400 font-semibold mb-1 flex items-center gap-1">
                      <VolumeX className="w-3 h-3" /> Muted Nodes ({displayedMuted.length})
                    </div>
                    {displayedMuted.length > 0 ? (
                      <ul className="text-xs font-mono space-y-1 text-slate-400">
                        {displayedMuted.map((n) => (
                          <li key={n.id} className="flex justify-between text-[11px]">
                            <span>{n.title}</span>
                            <span className="text-rose-500/70">Muted</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-[11px] text-slate-500 font-mono italic">
                        No nodes currently muted.
                      </span>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="text-center py-6 text-xs font-mono text-slate-500">
                Click <span className="text-cyan-400 font-semibold">"Compile DAG"</span> in the top bar to inspect assembled linear prompt and token allocation.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
