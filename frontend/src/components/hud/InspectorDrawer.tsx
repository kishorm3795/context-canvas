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
import { buildCodeSnippet, type SnippetFormat } from '../../utils/codeExport';
import { TokenHeatmap } from '../canvas/TokenHeatmap';

export interface InspectorDrawerProps {
  bottomOffsetClass?: string;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  bottomOffsetClass = 'bottom-4',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'prompt' | 'attribution' | 'radix'>('prompt');
  const [copied, setCopied] = useState(false);
  const [copyFormat, setCopyFormat] = useState<SnippetFormat>('prompt');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('__all__');

  const nodes = useGraphStore((s) => s.nodes);
  const toggleMute = useGraphStore((s) => s.toggleMute);
  const compileGraph = useGraphStore((s) => s.compileGraph);
  const runLLMStream = useGraphStore((s) => s.runLLMStream);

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

  const ragTriage = (() => {
    const activeCtx = attributionEntries.filter(
      (e) => !e.muted && e.node_type === 'context_chunk'
    );
    if (activeCtx.length === 0) return null;
    const topChunk = activeCtx[0];
    const roleOf = (nid: string) =>
      (nodes.find((n) => n.id === nid)?.data?.rag_role as string) || 'none';
    const goldChunk = activeCtx.find((e) => roleOf(e.node_id) === 'gold');
    const topRole = roleOf(topChunk.node_id);

    if (topRole === 'distractor' || (goldChunk && topChunk.node_id !== goldChunk.node_id && topChunk.attribution_score > goldChunk.attribution_score)) {
      return {
        status: 'distractor_hijack' as const,
        label: 'Distractor Hijack Detected',
        detail: `"${topChunk.title}" owns ${Math.round(topChunk.attribution_score * 100)}% of the output${goldChunk ? ` while Gold chunk "${goldChunk.title}" sits at ${Math.round(goldChunk.attribution_score * 100)}%` : ''}.`,
        culpritId: topChunk.node_id,
      };
    }
    if (goldChunk && goldChunk.attribution_score < 0.3) {
      return {
        status: 'generation_failure' as const,
        label: 'Generation Failure (Gold Underused)',
        detail: `Gold chunk "${goldChunk.title}" is in context (${Math.round(goldChunk.attribution_score * 100)}%) but barely drives the answer.`,
        culpritId: null,
      };
    }
    if (goldChunk) {
      return {
        status: 'grounded' as const,
        label: 'Grounded — Gold Chunk Owns Output',
        detail: `Gold chunk "${goldChunk.title}" leads attribution at ${Math.round(goldChunk.attribution_score * 100)}%.`,
        culpritId: null,
      };
    }
    return {
      status: 'ranked' as const,
      label: 'Top Output Driver Identified',
      detail: `"${topChunk.title}" owns ${Math.round(topChunk.attribution_score * 100)}% of the output. Tag Gold / Distractor roles on Context cards to triage RAG failures.`,
      culpritId: topChunk.attribution_score >= 0.55 ? topChunk.node_id : null,
    };
  })();

  const copyPrompt = () => {
    if (!displayedPrompt || !navigator.clipboard?.writeText) return;
    const runnerNode =
      (activeBranchView
        ? nodes.find((n) => n.id === activeBranchView.target_id)
        : undefined) ?? nodes.find((n) => n.type === 'llm_runner');
    const model = typeof runnerNode?.data?.model === 'string' ? runnerNode.data.model : 'llama3.2:1b';
    const temp = typeof runnerNode?.data?.temperature === 'number' ? runnerNode.data.temperature : 0.2;
    const text = buildCodeSnippet(copyFormat, displayedPrompt, model, temp);
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  return (
    <div
      className={`gsap-inspector absolute left-1/2 -translate-x-1/2 z-20 w-[min(700px,calc(100vw-22rem))] transition-[bottom] duration-200 ${bottomOffsetClass}`}
    >
      <div className="glass-panel rounded-2xl overflow-hidden transition-all duration-300">
        {/* Toggle Bar */}
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          className="w-full glass-panel-header px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.04] transition-colors select-none text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-cyan-400/12 border border-cyan-400/25 text-cyan-300 flex items-center justify-center shrink-0">
              <Terminal className="w-3.5 h-3.5" />
            </div>
            <span className="text-[12px] font-display font-semibold tracking-wide text-slate-100 truncate">
              Context & Telemetry Inspector
            </span>
            {compileResult && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 shrink-0 tabular-nums">
                {displayedIncluded.length} active
              </span>
            )}
            {attributedCount > 0 && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-400/25 shrink-0 tabular-nums">
                {attributedCount} attributed
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 text-slate-400">
            <span className="text-[10px] font-mono hidden sm:inline">
              {isOpen ? 'Collapse' : 'Inspect'}
            </span>
            {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </div>
        </button>

        {/* Collapsible Content */}
        {isOpen && (
          <div className="p-4 space-y-3.5 max-h-80 overflow-y-auto bg-[#070910]/85 border-t border-white/[0.06]">
            {/* Segmented Pill Tabs */}
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
              <div className="flex items-center gap-1 bg-black/45 p-0.5 rounded-xl border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setActiveTab('prompt')}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-mono transition-colors ${
                    activeTab === 'prompt'
                      ? 'bg-cyan-400/18 text-cyan-200 border border-cyan-400/35 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Terminal className="w-3 h-3" />
                  Prompt & Nodes
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('attribution')}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-mono transition-colors ${
                    activeTab === 'attribution'
                      ? 'bg-purple-500/22 text-purple-200 border border-purple-400/35 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Flame className="w-3 h-3" />
                  Attribution
                  {attributedCount > 0 && (
                    <span className="px-1.5 rounded-full bg-purple-500/30 text-purple-200 text-[9.5px] tabular-nums">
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
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-mono transition-colors ${
                    activeTab === 'radix'
                      ? 'bg-emerald-500/18 text-emerald-200 border border-emerald-400/35 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Database className="w-3 h-3" />
                  Radix KV
                  {radixTree && radixTree.stats.total_nodes > 1 && (
                    <span className="px-1.5 rounded-full bg-emerald-500/25 text-emerald-200 text-[9.5px] tabular-nums">
                      {Math.round(radixTree.stats.hit_rate * 100)}%
                    </span>
                  )}
                </button>
              </div>

              {activeInferenceMode && (
                <div className="text-[10px] font-mono flex items-center gap-1.5">
                  {activeInferenceMode === 'ollama' || activeInferenceMode === 'gemini' || activeInferenceMode === 'groq' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                      <Radio className="w-2.5 h-2.5" />
                      {activeInferenceMode}
                    </span>
                  ) : (
                    <span
                      title={lastFallbackReason || 'Fallback mode active'}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25 cursor-help"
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
                  <div className="flex flex-wrap items-center gap-1.5 text-slate-300 tabular-nums">
                    <span className="px-2.5 py-1 rounded-lg loom-recessed">
                      Nodes: <strong className="text-cyan-300">{radixTree?.stats.total_nodes ?? 1}</strong>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg loom-recessed">
                      Cached:{' '}
                      <strong className="text-amber-300">
                        {radixTree?.stats.total_cached_tokens ?? 0}t
                      </strong>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg loom-recessed">
                      Reused:{' '}
                      <strong className="text-emerald-300">
                        {radixTree?.stats.reused_tokens ?? 0}t
                      </strong>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-400/25 text-emerald-300">
                      Hit Rate:{' '}
                      <strong>{Math.round((radixTree?.stats.hit_rate ?? 0) * 100)}%</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void fetchRadixTree()}
                      aria-label="Refresh Radix KV Tree"
                      className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border border-white/[0.08] transition-colors"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${isRadixLoading ? 'motion-safe:animate-spin' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('Clear the entire Radix KV-cache tree?')) {
                          void clearRadixCache();
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-white/[0.08] transition-colors"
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
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl loom-recessed text-[10px] font-mono"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-cyan-300 font-semibold truncate">{node.label}</span>
                            <span className="text-slate-500">{node.kv_cache_id}</span>
                            <span className="text-emerald-300 tabular-nums">{node.token_count}t</span>
                            {node.hit_count > 1 && (
                              <span className="px-1.5 rounded-full bg-emerald-500/15 text-emerald-300 tabular-nums">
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
                            className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 shrink-0 transition-colors"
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
                    <div className="flex items-center gap-1.5 flex-wrap pb-1.5 border-b border-white/[0.06]">
                      <span className="text-[10px] font-mono text-slate-500 flex items-center gap-1 mr-1">
                        <GitBranch className="w-3 h-3 text-purple-400" /> Branch:
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedBranchId('__all__')}
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono transition-colors ${
                          selectedBranchId === '__all__'
                            ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-400/35'
                            : 'bg-white/[0.04] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Full DAG ({compileResult.total_context_tokens}t)
                      </button>
                      {branchEntries.map((branch) => (
                        <button
                          key={branch.target_id}
                          type="button"
                          onClick={() => setSelectedBranchId(branch.target_id)}
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono transition-colors ${
                            selectedBranchId === branch.target_id
                              ? 'bg-purple-500/22 text-purple-200 border border-purple-400/35'
                              : 'bg-white/[0.04] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {branch.target_title} ({branch.total_context_tokens}t)
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-mono text-slate-400 uppercase tracking-[0.14em]">
                      Assembled Linear Prompt
                    </span>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Select copy format"
                        value={copyFormat}
                        onChange={(e) => setCopyFormat(e.target.value as SnippetFormat)}
                        className="text-[10.5px] font-mono px-2 py-1 rounded-lg bg-slate-950/90 text-slate-200 border border-white/[0.1] focus:outline-none focus:border-cyan-400/50"
                      >
                        <option value="prompt">Prompt</option>
                        <option value="curl">cURL</option>
                        <option value="python">Python</option>
                        <option value="typescript">TypeScript</option>
                      </select>
                      <button
                        type="button"
                        onClick={copyPrompt}
                        className="flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.08] transition-colors"
                      >
                        {copied ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3 text-cyan-300" />
                        )}
                        {copied ? 'Copied' : copyFormat === 'prompt' ? 'Copy Prompt' : `Copy ${copyFormat}`}
                      </button>
                    </div>
                  </div>

                  <pre className="p-3 rounded-xl loom-recessed text-xs font-mono text-cyan-100/90 whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto select-text">
                    {displayedPrompt || '(No active nodes wired to this target)'}
                  </pre>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="p-3 rounded-xl loom-recessed border-emerald-400/20">
                      <div className="text-[10px] font-mono uppercase text-emerald-400 font-semibold mb-1.5 flex items-center gap-1.5">
                        <Eye className="w-3 h-3" /> Included ({displayedIncluded.length})
                      </div>
                      <ul className="text-xs font-mono space-y-1 text-slate-300">
                        {displayedIncluded.map((n) => (
                          <li key={n.id} className="flex justify-between text-[11px] gap-2">
                            <span className="truncate">{n.title}</span>
                            <span className="text-slate-500 tabular-nums shrink-0">
                              {n.token_count}t
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="p-3 rounded-xl loom-recessed border-rose-400/20">
                      <div className="text-[10px] font-mono uppercase text-rose-400 font-semibold mb-1.5 flex items-center gap-1.5">
                        <VolumeX className="w-3 h-3" /> Muted ({displayedMuted.length})
                      </div>
                      {displayedMuted.length > 0 ? (
                        <ul className="text-xs font-mono space-y-1 text-slate-400">
                          {displayedMuted.map((n) => (
                            <li key={n.id} className="flex justify-between text-[11px] gap-2">
                              <span className="truncate">{n.title}</span>
                              <span className="text-rose-400/75 shrink-0">Muted</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-[11px] text-slate-500 font-mono italic">
                          No nodes muted.
                        </span>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-center py-6 text-xs font-mono text-slate-500">
                  Click <span className="text-cyan-300 font-semibold">Compile DAG</span> in the top
                  bar to inspect the assembled linear prompt and token allocation.
                </div>
              )
            ) : lastAttributionResult ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-xl loom-recessed font-mono text-[11px]">
                  <div>
                    <span className="text-[9px] uppercase text-slate-500 block">Model</span>
                    <span className="text-purple-300 font-semibold truncate block">
                      {lastAttributionResult.model}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-slate-500 block">Mode</span>
                    <span
                      className={`font-semibold capitalize ${
                        lastAttributionResult.inference_mode !== 'fallback'
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {lastAttributionResult.inference_mode !== 'fallback'
                        ? `${lastAttributionResult.inference_mode} Live`
                        : 'Fallback'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-slate-500 block">TTFT</span>
                    <span className="text-slate-200 font-semibold tabular-nums">
                      {lastAttributionResult.metrics.ttft_ms !== undefined &&
                      lastAttributionResult.metrics.ttft_ms !== null
                        ? `${Math.round(lastAttributionResult.metrics.ttft_ms)}ms`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-slate-500 block">Speed</span>
                    <span className="text-slate-200 font-semibold tabular-nums">
                      {lastAttributionResult.metrics.tokens_per_sec !== undefined &&
                      lastAttributionResult.metrics.tokens_per_sec !== null
                        ? `${lastAttributionResult.metrics.tokens_per_sec.toFixed(1)} t/s`
                        : '—'}
                    </span>
                  </div>
                </div>

                {lastAttributionResult.fallback_reason && (
                  <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[11px] font-mono text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Fallback reason: {lastAttributionResult.fallback_reason}</span>
                  </div>
                )}

                {ragTriage && (
                  <div
                    className={`p-3 rounded-xl border font-mono text-[11px] flex items-center justify-between gap-3 ${
                      ragTriage.status === 'distractor_hijack'
                        ? 'bg-rose-500/12 border-rose-400/35 text-rose-200'
                        : ragTriage.status === 'generation_failure'
                        ? 'bg-amber-500/12 border-amber-400/35 text-amber-200'
                        : ragTriage.status === 'grounded'
                        ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-200'
                        : 'bg-cyan-500/10 border-cyan-400/30 text-cyan-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider font-bold">
                        RAG Triage · {ragTriage.label}
                      </div>
                      <div className="text-[11px] font-sans opacity-90 mt-0.5">
                        {ragTriage.detail}
                      </div>
                    </div>
                    {ragTriage.culpritId && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!ragTriage.culpritId) return;
                          toggleMute(ragTriage.culpritId);
                          await compileGraph();
                          const llm = nodes.find((n) => n.type === 'llm_runner');
                          if (llm) await runLLMStream(llm.id);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[10.5px] font-bold shrink-0 transition-colors"
                      >
                        Mute Culprit &amp; Re-run
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between flex-wrap gap-2 text-[10px] font-mono text-slate-400">
                  <span className="uppercase tracking-[0.12em] text-slate-500 flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-purple-400" /> Leave-One-Out Attribution
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-sky-400" />
                      Low &lt;40%
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      Med 40–75%
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-rose-400" />
                      High &gt;75%
                    </span>
                  </div>
                </div>

                {attributionEntries.length > 0 ? (
                  <div className="space-y-2.5">
                    {attributionEntries.map((detail) => {
                      const pct = Math.round(detail.attribution_score * 100);
                      const tier = getAttributionColorTier(detail.attribution_score);

                      return (
                        <div
                          key={detail.node_id}
                          className={`p-3 rounded-xl border space-y-2 ${
                            detail.muted
                              ? 'bg-white/[0.02] border-white/[0.05] opacity-65'
                              : 'loom-recessed'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-slate-100 font-semibold truncate">
                                {detail.title}
                              </span>
                              <span className="text-[9px] uppercase px-1.5 py-0.5 rounded-full bg-white/[0.05] text-slate-400">
                                {detail.node_type}
                              </span>
                              {detail.muted && (
                                <span className="inline-flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-400/25">
                                  <VolumeX className="w-2.5 h-2.5" />
                                  Muted
                                </span>
                              )}
                            </div>

                            <span
                              className="font-bold tabular-nums shrink-0"
                              style={{ color: detail.muted ? '#64748B' : tier.color }}
                            >
                              {pct}%
                            </span>
                          </div>

                          <div className="h-1.5 w-full bg-white/[0.06] rounded-full overflow-hidden">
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
                Click <span className="text-purple-300 font-semibold">Run Attribution</span> on an
                LLM Runner node to inspect leave-one-out scores and token-level attention heatmaps.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
