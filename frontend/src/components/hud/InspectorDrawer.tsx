import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Terminal,
  Eye,
  VolumeX,
  GitBranch,
  Flame,
  Sparkles,
  Radio,
  AlertTriangle,
  Database,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { getAttributionColorTier } from '../../utils/streamClient';
import { TokenHeatmap } from '../canvas/TokenHeatmap';
import SpotlightCard from '../ui/SpotlightCard/SpotlightCard';

export const InspectorDrawer: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'prompt' | 'attribution' | 'radix'>('prompt');
  const [copied, setCopied] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('__all__');

  const compileResult = useGraphStore((s) => s.compileResult);
  const lastAttributionResult = useGraphStore((s) => s.lastAttributionResult);
  const activeInferenceMode = useGraphStore((s) => s.activeInferenceMode);
  const lastFallbackReason = useGraphStore((s) => s.lastFallbackReason);
  const radixTree = useGraphStore((s) => s.radixTree);
  const isRadixLoading = useGraphStore((s) => s.isRadixLoading);
  const fetchRadixTree = useGraphStore((s) => s.fetchRadixTree);
  const pruneRadixNode = useGraphStore((s) => s.pruneRadixNode);
  const clearRadixCache = useGraphStore((s) => s.clearRadixCache);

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

  const attributionEntries = lastAttributionResult
    ? Object.values(lastAttributionResult.node_attributions).sort((a, b) => {
        if (a.muted !== b.muted) return a.muted ? 1 : -1;
        return b.attribution_score - a.attribution_score;
      })
    : [];

  const attributedCount = attributionEntries.length;

  const copyPrompt = () => {
    if (!displayedPrompt) return;
    void navigator.clipboard.writeText(displayedPrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="gsap-inspector absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[95%] max-w-3xl">
      <SpotlightCard
        theme="dark"
        spotlightColor="#00F0FF"
        intensity={0.09}
        spotlightSize={280}
        borderGlow={0.62}
        proximity={55}
        grain={0.03}
        className="!rounded-xl !p-0 overflow-hidden backdrop-blur-2xl transition-all duration-300"
        style={
          {
            '--spotlight-card-surface': 'rgba(13, 17, 26, 0.84)',
            '--spotlight-card-border': 'rgba(255, 255, 255, 0.10)',
            '--spotlight-card-shadow':
              '0 14px 40px -6px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
          } as React.CSSProperties
        }
      >
        {/* Toggle Bar */}
        <div
          onClick={() => setIsOpen(!isOpen)}
          className="glass-panel-header px-4 py-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-800/45 transition-colors select-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Terminal className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="text-xs font-mono font-semibold text-slate-200 truncate">
              TELEMETRY & ASSEMBLED CONTEXT INSPECTOR
            </span>
            {compileResult && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shrink-0">
                {displayedIncluded.length} nodes active
              </span>
            )}
            {attributedCount > 0 && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 shrink-0">
                {attributedCount} attributed
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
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
          <div className="p-4 space-y-3 max-h-80 overflow-y-auto bg-slate-950/70 border-t border-white/5">
            {/* Inspector View Tabs */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/5">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setActiveTab('prompt')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors ${
                    activeTab === 'prompt'
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 font-semibold'
                      : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-white/5'
                  }`}
                >
                  <Terminal className="w-3 h-3" />
                  Prompt & Nodes
                </button>
                <button
                  onClick={() => setActiveTab('attribution')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors ${
                    activeTab === 'attribution'
                      ? 'bg-purple-500/25 text-purple-200 border border-purple-400/40 font-semibold'
                      : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-white/5'
                  }`}
                >
                  <Flame className="w-3 h-3" />
                  Attribution & Heatmap
                  {attributedCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-purple-500/30 text-purple-200 text-[10px]">
                      {attributedCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('radix');
                    void fetchRadixTree();
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors ${
                    activeTab === 'radix'
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 font-semibold'
                      : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-white/5'
                  }`}
                >
                  <Database className="w-3 h-3" />
                  Radix KV
                  {radixTree && radixTree.stats.total_nodes > 1 && (
                    <span className="px-1.5 py-0.2 rounded bg-emerald-500/25 text-emerald-200 text-[10px] tabular-nums">
                      {Math.round(radixTree.stats.hit_rate * 100)}%
                    </span>
                  )}
                </button>
              </div>

              {activeInferenceMode && (
                <div className="text-[10px] font-mono flex items-center gap-1.5">
                  {activeInferenceMode === 'ollama' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      <Radio className="w-2.5 h-2.5" />
                      ollama
                    </span>
                  ) : (
                    <span
                      title={lastFallbackReason || 'Fallback mode active'}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-help"
                    >
                      <AlertTriangle className="w-2.5 h-2.5" />
                      fallback
                    </span>
                  )}
                </div>
              )}
            </div>

            {activeTab === 'radix' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                  <div className="flex flex-wrap items-center gap-2 text-slate-300 tabular-nums">
                    <span className="px-2 py-0.5 rounded bg-slate-900 border border-white/10">
                      Nodes: <strong className="text-cyan-300">{radixTree?.stats.total_nodes ?? 1}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-900 border border-white/10">
                      Cached: <strong className="text-amber-300">{radixTree?.stats.total_cached_tokens ?? 0}t</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-900 border border-white/10">
                      Reused: <strong className="text-emerald-300">{radixTree?.stats.reused_tokens ?? 0}t</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                      Hit Rate: <strong>{Math.round((radixTree?.stats.hit_rate ?? 0) * 100)}%</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void fetchRadixTree()}
                      aria-label="Refresh Radix KV Tree"
                      className="p-1 rounded bg-slate-900 hover:bg-slate-800 text-slate-300 border border-white/10"
                    >
                      <RefreshCw className={`w-3 h-3 ${isRadixLoading ? 'motion-safe:animate-spin' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void clearRadixCache()}
                      className="px-2 py-1 rounded bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-white/10 transition-colors"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {radixTree && radixTree.nodes.length > 0 ? (
                    radixTree.nodes.map((node) => (
                      <div
                        key={node.node_id}
                        style={{ marginLeft: `${Math.min(node.depth, 5) * 14}px` }}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/75 border border-white/10 text-[10px] font-mono"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-cyan-300 font-semibold truncate">{node.label}</span>
                            <span className="text-slate-500">{node.kv_cache_id}</span>
                            <span className="text-emerald-300 tabular-nums">{node.token_count}t</span>
                            {node.hit_count > 1 && (
                              <span className="px-1 rounded bg-emerald-500/15 text-emerald-300 tabular-nums">
                                {node.hit_count}x hit
                              </span>
                            )}
                          </div>
                          {node.preview && (
                            <p className="text-slate-400 font-sans truncate mt-0.5">{node.preview}</p>
                          )}
                        </div>
                        {node.parent_id !== null && (
                          <button
                            type="button"
                            onClick={() => void pruneRadixNode(node.node_id)}
                            aria-label={`Prune Radix branch ${node.label}`}
                            title="Prune KV-cache subtree"
                            className="p-1 rounded bg-slate-950 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-white/5 shrink-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="text-center py-5 text-xs font-mono text-slate-500">
                      Stream an LLM runner node to populate the RadixAttention prefix tree.
                    </div>
                  )}
                </div>
              </div>
            ) : activeTab === 'prompt' ? (
              compileResult ? (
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
                      {copied ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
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
                  Click <span className="text-cyan-400 font-semibold">"Compile DAG"</span> in the top
                  bar to inspect assembled linear prompt and token allocation.
                </div>
              )
            ) : lastAttributionResult ? (
              <div className="space-y-3">
                {/* Runner Telemetry Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-lg bg-slate-900/70 border border-white/5 font-mono text-[11px]">
                  <div>
                    <span className="text-[9px] uppercase text-slate-500 block">Model</span>
                    <span className="text-purple-300 font-semibold truncate block">
                      {lastAttributionResult.model}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-slate-500 block">Inference Mode</span>
                    <span
                      className={`font-semibold ${
                        lastAttributionResult.inference_mode === 'ollama'
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {lastAttributionResult.inference_mode === 'ollama' ? 'Ollama Live' : 'Fallback'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-slate-500 block">TTFT</span>
                    <span className="text-slate-200 font-semibold">
                      {lastAttributionResult.metrics.ttft_ms !== undefined &&
                      lastAttributionResult.metrics.ttft_ms !== null
                        ? `${Math.round(lastAttributionResult.metrics.ttft_ms)}ms`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-slate-500 block">Speed</span>
                    <span className="text-slate-200 font-semibold">
                      {lastAttributionResult.metrics.tokens_per_sec !== undefined &&
                      lastAttributionResult.metrics.tokens_per_sec !== null
                        ? `${lastAttributionResult.metrics.tokens_per_sec.toFixed(1)} t/s`
                        : '—'}
                    </span>
                  </div>
                </div>

                {lastAttributionResult.fallback_reason && (
                  <div className="px-2.5 py-1.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-[11px] font-mono text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Fallback reason: {lastAttributionResult.fallback_reason}</span>
                  </div>
                )}

                {/* Color Legend */}
                <div className="flex items-center justify-between flex-wrap gap-2 text-[10px] font-mono text-slate-400">
                  <span className="uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-purple-400" /> Leave-One-Out Attribution
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: '#38BDF8' }}
                      />
                      Low &lt;40%
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: '#FFB800' }}
                      />
                      Med 40–75%
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: '#FF3366' }}
                      />
                      High &gt;75%
                    </span>
                  </div>
                </div>

                {/* Ranked Attribution Bars & Per-Node Token Heatmaps */}
                {attributionEntries.length > 0 ? (
                  <div className="space-y-2.5">
                    {attributionEntries.map((detail) => {
                      const pct = Math.round(detail.attribution_score * 100);
                      const tier = getAttributionColorTier(detail.attribution_score);

                      return (
                        <div
                          key={detail.node_id}
                          className={`p-2.5 rounded-lg border space-y-2 ${
                            detail.muted
                              ? 'bg-slate-900/40 border-white/5 opacity-70'
                              : 'bg-slate-900/75 border-white/10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-slate-200 font-semibold truncate">
                                {detail.title}
                              </span>
                              <span className="text-[9px] uppercase px-1.5 py-0.2 rounded bg-slate-800 text-slate-400">
                                {detail.node_type}
                              </span>
                              {detail.muted && (
                                <span className="inline-flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                  <VolumeX className="w-2.5 h-2.5" />
                                  Excluded (Muted)
                                </span>
                              )}
                            </div>

                            <span
                              className="font-bold shrink-0"
                              style={{ color: detail.muted ? '#64748B' : tier.color }}
                            >
                              {pct}%
                            </span>
                          </div>

                          <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: detail.muted ? '0%' : `${Math.max(2, pct)}%`,
                                backgroundColor: detail.muted ? '#475569' : tier.color,
                              }}
                            />
                          </div>

                          {!detail.muted && detail.token_attention.length > 0 && (
                            <TokenHeatmap tokens={detail.token_attention} compact />
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-center py-4 text-xs font-mono text-slate-500">
                    No upstream input nodes found for target runner.
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-6 text-xs font-mono text-slate-500">
                Click <span className="text-purple-300 font-semibold">"Run Attribution"</span> on an
                LLM Runner node to inspect leave-one-out scores and token-level attention heatmaps.
              </div>
            )}
          </div>
        )}
      </SpotlightCard>
    </div>
  );
};
