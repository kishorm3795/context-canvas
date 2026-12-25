import React, { useMemo, useState } from 'react';
import { Send, Sparkles, HelpCircle, X, Square, Cpu } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';

const QUICK_EXAMPLES = [
  'Explain how Loom measures which context chunks drive an LLM answer',
  'Summarize the active context nodes in 3 bullet points',
  'What happens if we mute a redundant RAG chunk?',
];

const MODELS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
  { id: 'llama-3.3-70b-versatile', label: 'Groq Llama 3.3 70B' },
  { id: 'llama3.2:1b', label: 'Ollama Llama 3.2' },
];

export const QuickAskBar: React.FC = () => {
  const nodes = useGraphStore((s) => s.nodes);
  const theme = useGraphStore((s) => s.theme);
  const isTimelineOpen = useGraphStore((s) => s.isTimelineOpen);
  const streamingNodeIds = useGraphStore((s) => s.streamingNodeIds);
  const attributingNodeId = useGraphStore((s) => s.attributingNodeId);
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const compileGraph = useGraphStore((s) => s.compileGraph);
  const runLLMStream = useGraphStore((s) => s.runLLMStream);
  const stopLLMStream = useGraphStore((s) => s.stopLLMStream);
  const runAttribution = useGraphStore((s) => s.runAttribution);

  const isLight = theme === 'light';

  const promptNode = useMemo(
    () => nodes.find((n) => n.type === 'prompt_query'),
    [nodes]
  );
  const llmNode = useMemo(
    () => nodes.find((n) => n.type === 'llm_runner'),
    [nodes]
  );

  const [question, setQuestion] = useState('');
  const [selectedModel, setSelectedModel] = useState<string>(
    () => (llmNode?.data?.model as string) || 'gemini-2.5-flash'
  );
  const [showGuide, setShowGuide] = useState(false);

  const isStreaming = llmNode ? Boolean(streamingNodeIds[llmNode.id]) : false;
  const isAttributing = llmNode ? attributingNodeId === llmNode.id : false;

  const handleAsk = async (customPrompt?: string) => {
    const text = (customPrompt ?? question).trim();
    if (!text || !llmNode) return;

    if (promptNode) {
      updateNodeData(promptNode.id, { content: text });
    }
    updateNodeData(llmNode.id, { model: selectedModel });
    setSelectedNodeId(llmNode.id);
    if (!customPrompt) setQuestion('');

    await compileGraph();
    await runLLMStream(llmNode.id);
  };

  const handleAttribution = async () => {
    if (!llmNode || isAttributing) return;
    setSelectedNodeId(llmNode.id);
    await runAttribution(llmNode.id);
  };

  if (isTimelineOpen) return null;

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 w-[92vw] max-w-2xl pointer-events-auto">
      {/* Interactive Help & Example Prompts Popover */}
      {showGuide && (
        <div
          className={`mb-2.5 p-4 text-xs transition-all ${
            isLight
              ? 'bg-white border-2 border-black shadow-[6px_6px_0px_#000000] text-black font-mono'
              : 'rounded-2xl bg-[#0B1020]/96 backdrop-blur-2xl border border-white/[0.12] shadow-[0_20px_60px_rgba(0,0,0,0.75)] text-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <span
              className={`text-[11px] font-mono font-bold uppercase tracking-wider ${
                isLight ? 'bg-black text-white px-2 py-0.5' : 'text-cyan-300'
              }`}
            >
              How to Interact with Loom
            </span>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              aria-label="Close help guide"
              className="opacity-70 hover:opacity-100 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <ul className="space-y-1.5 text-[11.5px] leading-relaxed mb-3">
            <li>
              <strong>1. Ask Anything:</strong> Type any question in the bar below and press{' '}
              <code className="px-1 py-0.5 rounded bg-white/10">Enter</code> — it updates the Prompt node and streams a live AI answer into the LLM card.
            </li>
            <li>
              <strong>2. Edit or Mute Context:</strong> Click inside any <strong>System</strong>,{' '}
              <strong>Context</strong>, or <strong>Memory</strong> card on the canvas to edit text or toggle mute without deleting it.
            </li>
            <li>
              <strong>3. Run Attribution:</strong> Click <strong>Attribute</strong> (or the sparkle button on the LLM node) to see glowing edges & D3 token heatmaps showing which chunks drove the answer.
            </li>
            <li>
              <strong>4. Explore Views:</strong> Use the top bar to switch <strong>Dark / 50-50 White</strong>, toggle <strong>3D View</strong>, scrub <strong>Timeline</strong>, run <strong>Evals</strong>, or replay the <strong>Demo</strong>.
            </li>
          </ul>

          <div className="space-y-1.5">
            <div
              className={`text-[10px] font-mono uppercase tracking-wider ${
                isLight ? 'text-black/70 font-bold' : 'text-slate-400'
              }`}
            >
              Try asking right now:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => {
                    setShowGuide(false);
                    void handleAsk(ex);
                  }}
                  className={`text-left text-[11px] px-2.5 py-1 transition-colors ${
                    isLight
                      ? 'border border-black text-black hover:bg-black hover:text-white'
                      : 'rounded-lg bg-white/[0.05] hover:bg-cyan-400/15 text-slate-300 hover:text-cyan-200 border border-white/[0.08]'
                  }`}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Main Floating Ask-Anything Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleAsk();
        }}
        className={`flex items-center gap-2 p-2 transition-all ${
          isLight
            ? 'bg-white border-2 border-black shadow-[5px_5px_0px_#000000] font-mono text-black'
            : 'rounded-2xl bg-[#0B1020]/92 backdrop-blur-2xl border border-white/[0.12] shadow-[0_18px_50px_rgba(0,0,0,0.72)] text-slate-100'
        }`}
      >
        <button
          type="button"
          onClick={() => setShowGuide((g) => !g)}
          aria-pressed={showGuide}
          title="How to use Loom & example prompts"
          className={`p-2 shrink-0 transition-colors ${
            isLight
              ? showGuide
                ? 'bg-black text-white border border-black'
                : 'border border-black/40 text-black hover:bg-black hover:text-white'
              : showGuide
              ? 'rounded-xl bg-cyan-400/20 text-cyan-200 border border-cyan-400/40'
              : 'rounded-xl bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 border border-white/[0.08]'
          }`}
        >
          <HelpCircle className="w-4 h-4" />
        </button>

        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask Loom anything... (streams live AI into the graph)"
          className={`flex-1 min-w-0 bg-transparent px-2 py-1.5 text-xs focus:outline-none ${
            isLight
              ? 'text-black placeholder:text-black/45 font-mono'
              : 'text-slate-100 placeholder:text-slate-500 font-sans'
          }`}
        />

        {/* Compact Model Picker */}
        <div
          className={`hidden sm:flex items-center gap-1 px-2 py-1 shrink-0 ${
            isLight
              ? 'border border-black/40 text-black'
              : 'rounded-xl bg-white/[0.04] border border-white/[0.08] text-slate-300'
          }`}
        >
          <Cpu className="w-3 h-3 opacity-65 shrink-0" />
          <select
            aria-label="Select AI Model"
            value={selectedModel}
            onChange={(e) => {
              setSelectedModel(e.target.value);
              if (llmNode) updateNodeData(llmNode.id, { model: e.target.value });
            }}
            className={`bg-transparent text-[10.5px] font-mono focus:outline-none cursor-pointer ${
              isLight ? 'text-black' : 'text-slate-200'
            }`}
          >
            {MODELS.map((m) => (
              <option key={m.id} value={m.id} className="bg-[#0B1020] text-slate-100">
                {m.label}
              </option>
            ))}
          </select>
        </div>

        {/* One-Click Attribution Button */}
        <button
          type="button"
          onClick={() => void handleAttribution()}
          disabled={!llmNode || isAttributing || isStreaming}
          title="Run Leave-One-Out Attribution Heatmap"
          className={`hidden md:flex items-center gap-1 px-2.5 py-2 text-[11px] font-mono font-semibold shrink-0 disabled:opacity-40 transition-colors ${
            isLight
              ? 'border border-black text-black hover:bg-black hover:text-white'
              : 'rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 border border-purple-400/30'
          }`}
        >
          <Sparkles className={`w-3.5 h-3.5 ${isAttributing ? 'animate-spin' : ''}`} />
          <span>{isAttributing ? 'Scoring...' : 'Attribute'}</span>
        </button>

        {/* Submit / Stop Button */}
        {isStreaming && llmNode ? (
          <button
            type="button"
            onClick={() => stopLLMStream(llmNode.id)}
            className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-bold shrink-0 transition-all ${
              isLight
                ? 'bg-black text-white border border-black'
                : 'rounded-xl bg-rose-500 hover:bg-rose-400 text-white'
            }`}
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="submit"
            disabled={!question.trim() || !llmNode}
            className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-bold shrink-0 disabled:opacity-40 transition-all ${
              isLight
                ? 'bg-black text-white border border-black hover:opacity-85'
                : 'rounded-xl bg-gradient-to-r from-cyan-400 to-sky-300 hover:from-cyan-300 hover:to-sky-200 text-slate-950 shadow-[0_0_20px_-4px_rgba(34,211,238,0.5)]'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Ask</span>
          </button>
        )}
      </form>
    </div>
  );
};
