import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Send,
  Sparkles,
  HelpCircle,
  X,
  Square,
  Cpu,
  Paperclip,
  FolderOpen,
  Image as ImageIcon,
  FileText,
  PlayCircle,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';

interface StagedAttachment {
  id: string;
  kind: 'file' | 'folder' | 'image';
  name: string;
  content: string;
  previewUrl?: string;
  meta: string;
}

const QUICK_EXAMPLES = [
  'Analyze the attached context and list the top 3 risks or action items',
  'Explain how Loom measures which context chunks drive an LLM answer',
  'Summarize the active context nodes in 3 concise bullet points',
];

const MODELS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
  { id: 'llama-3.3-70b-versatile', label: 'Groq Llama 3.3 70B' },
  { id: 'llama3.2:1b', label: 'Ollama Llama 3.2' },
];

const IGNORED_DIR_RE = /(?:^|\/)(?:node_modules|\.git|dist|build|__pycache__|\.venv|venv)(?:\/|$)/i;
const SECRET_FILE_RE =
  /(?:^|\/)(?:\.env(?:\.[^/]+)?|\.npmrc|\.pypirc|id_rsa|id_ed25519|credentials\.json|secrets\.json|service[-_]?account.*\.json|.*\.(?:pem|key|p12|pfx))$/i;
const MAX_TEXT_READ_BYTES = 200_000;
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'json', 'yaml', 'yml', 'toml', 'ini',
  'js', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'c', 'cpp', 'h',
  'css', 'scss', 'html', 'xml', 'svg', 'sql', 'sh', 'bash', 'csv', 'log',
  'dockerfile', 'gitignore',
]);

function isSecretFile(pathOrName: string): boolean {
  return SECRET_FILE_RE.test(pathOrName.replace(/\\/g, '/'));
}

function isLikelyTextFile(file: File): boolean {
  if (file.type.startsWith('text/') || file.type === 'application/json' || file.type === 'application/xml') {
    return true;
  }
  const name = file.name.toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() || '' : name;
  return TEXT_EXTS.has(ext);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
}

function readImageDimensions(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 0, h: 0 });
    img.src = dataUrl;
  });
}

export const QuickAskBar: React.FC<{ onOpenShortcuts: () => void }> = ({ onOpenShortcuts }) => {
  const nodes = useGraphStore((s) => s.nodes);
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const theme = useGraphStore((s) => s.theme);
  const isTimelineOpen = useGraphStore((s) => s.isTimelineOpen);
  const streamingNodeIds = useGraphStore((s) => s.streamingNodeIds);
  const attributingNodeId = useGraphStore((s) => s.attributingNodeId);
  const addNode = useGraphStore((s) => s.addNode);
  const onConnect = useGraphStore((s) => s.onConnect);
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const compileGraph = useGraphStore((s) => s.compileGraph);
  const runLLMStream = useGraphStore((s) => s.runLLMStream);
  const stopLLMStream = useGraphStore((s) => s.stopLLMStream);
  const runAttribution = useGraphStore((s) => s.runAttribution);

  const isLight = theme === 'light';

  const promptNode = useMemo(
    () =>
      nodes.find((n) => n.id === selectedNodeId && n.type === 'prompt_query') ??
      nodes.find((n) => n.type === 'prompt_query'),
    [nodes, selectedNodeId]
  );
  const llmNode = useMemo(
    () =>
      nodes.find((n) => n.id === selectedNodeId && n.type === 'llm_runner') ??
      nodes.find((n) => n.type === 'llm_runner'),
    [nodes, selectedNodeId]
  );

  const [question, setQuestion] = useState('');
  const [selectedModel, setSelectedModel] = useState<string>(
    () => (llmNode?.data?.model as string) || 'gemini-2.5-flash'
  );
  const [attachments, setAttachments] = useState<StagedAttachment[]>([]);
  const [skippedSecretCount, setSkippedSecretCount] = useState(0);
  const [showGuide, setShowGuide] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const llmModel = typeof llmNode?.data?.model === 'string' ? llmNode.data.model : undefined;
  useEffect(() => {
    if (llmModel) {
      setSelectedModel(llmModel);
    }
  }, [llmNode?.id, llmModel]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const isStreaming = llmNode ? Boolean(streamingNodeIds[llmNode.id]) : false;
  const isAttributing = llmNode ? attributingNodeId === llmNode.id : false;

  const ingestFiles = async (fileList: FileList | File[], isFolder = false) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    if (isFolder) {
      const firstPath = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const folderName = firstPath.includes('/') ? firstPath.split('/')[0] : 'Uploaded Folder';
      let secretSkipped = 0;
      const usable = files.filter((f) => {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        if (IGNORED_DIR_RE.test(rel.replace(/\\/g, '/'))) return false;
        if (isSecretFile(rel)) {
          secretSkipped += 1;
          return false;
        }
        return isLikelyTextFile(f);
      });
      if (secretSkipped > 0) setSkippedSecretCount((prev) => prev + secretSkipped);
      const picked = usable.slice(0, 10);
      const sections: string[] = [
        `Folder: ${folderName} (${usable.length} readable text/code files; showing top ${picked.length})`,
      ];
      for (const f of picked) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const text = (await f.slice(0, MAX_TEXT_READ_BYTES).text()).slice(0, 1400);
        sections.push(`\n--- ${rel} ---\n${text}`);
      }
      setAttachments((prev) => [
        ...prev,
        {
          id: `att_${Math.random().toString(36).slice(2, 8)}`,
          kind: 'folder',
          name: folderName,
          content: sections.join('\n').slice(0, 10000),
          meta: `${picked.length} files`,
        },
      ]);
      return;
    }

    const next: StagedAttachment[] = [];
    let secretSkipped = 0;
    for (const file of files.slice(0, 6)) {
      if (isSecretFile(file.name)) {
        secretSkipped += 1;
        continue;
      }
      if (file.type.startsWith('image/')) {
        const dataUrl = await readAsDataUrl(file);
        const { w, h } = await readImageDimensions(dataUrl);
        const kb = Math.max(1, Math.round(file.size / 1024));
        next.push({
          id: `att_${Math.random().toString(36).slice(2, 8)}`,
          kind: 'image',
          name: file.name || 'pasted-image.png',
          previewUrl: dataUrl,
          content: `[Attached Image Context — metadata only; pixels not sent]\nFilename: ${file.name || 'pasted-image.png'}\nDimensions: ${w}x${h}px · Size: ${kb} KB · Type: ${file.type}`,
          meta: `${w}×${h} · ${kb}KB`,
        });
      } else if (isLikelyTextFile(file)) {
        const raw = await file.slice(0, MAX_TEXT_READ_BYTES).text();
        const trimmed = raw.slice(0, 6000);
        const kb = Math.max(1, Math.round(file.size / 1024));
        next.push({
          id: `att_${Math.random().toString(36).slice(2, 8)}`,
          kind: 'file',
          name: file.name,
          content: trimmed,
          meta: `${kb}KB`,
        });
      } else {
        const kb = Math.max(1, Math.round(file.size / 1024));
        next.push({
          id: `att_${Math.random().toString(36).slice(2, 8)}`,
          kind: 'file',
          name: file.name,
          content: `[Attached File]\nFilename: ${file.name}\nType: ${file.type || 'binary'} · Size: ${kb} KB\n(Tip: Paste text excerpts or attach .txt/.md/.json/.py/.ts/.csv files for full inline token attribution.)`,
          meta: `${kb}KB`,
        });
      }
    }
    if (secretSkipped > 0) setSkippedSecretCount((prev) => prev + secretSkipped);
    setAttachments((prev) => [...prev, ...next]);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void ingestFiles(pastedFiles, false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (e.dataTransfer?.files?.length) {
      void ingestFiles(e.dataTransfer.files, false);
    }
  };

  const handleAsk = async (customPrompt?: string) => {
    const text = (customPrompt ?? question).trim();
    if ((!text && attachments.length === 0) || !llmNode) return;

    // 1. Convert any attached files / folders / images into real connected ContextNodes on the DAG
    if (attachments.length > 0) {
      for (const att of attachments) {
        const nodeId = addNode('context_chunk');
        const prefix = att.kind === 'folder' ? '📁' : att.kind === 'image' ? '🖼️' : '📄';
        updateNodeData(nodeId, {
          title: `${prefix} ${att.name}`,
          content: att.content,
          muted: false,
        });
        onConnect({
          source: nodeId,
          target: llmNode.id,
          sourceHandle: null,
          targetHandle: null,
        });
      }
      setAttachments([]);
      window.dispatchEvent(new Event('loom:auto-arrange'));
    }

    // 2. Update the Prompt node with the user's question
    const finalQuestion =
      text || 'Analyze the newly attached files/context and summarize the key insights.';
    if (promptNode) {
      updateNodeData(promptNode.id, { content: finalQuestion });
    }
    updateNodeData(llmNode.id, { model: selectedModel });
    setSelectedNodeId(llmNode.id);
    if (!customPrompt) setQuestion('');

    // 3. Compile DAG and stream live AI answer into the LLM node
    await compileGraph();
    await runLLMStream(llmNode.id);
  };

  const handleRunUserSimulation = async () => {
    if (!llmNode) return;
    setShowGuide(false);
    const sampleId = addNode('context_chunk');
    updateNodeData(sampleId, {
      title: '📄 project_spec.md',
      content:
        'Project: Loom Spatial Debugger\nStack: React 19, React Flow, Three.js, FastAPI, SQLite\nGoal: Let developers attach files/folders, visually mute noisy RAG chunks, stream Gemini/Groq/Ollama outputs, and measure exact token attribution.',
      muted: false,
    });
    onConnect({
      source: sampleId,
      target: llmNode.id,
      sourceHandle: null,
      targetHandle: null,
    });
    window.dispatchEvent(new Event('loom:auto-arrange'));

    if (promptNode) {
      updateNodeData(promptNode.id, {
        content: 'Based on project_spec.md, what is the main goal of Loom and what stack does it use?',
      });
    }
    updateNodeData(llmNode.id, { model: selectedModel });
    setSelectedNodeId(llmNode.id);
    await compileGraph();
    await runLLMStream(llmNode.id);
    await runAttribution(llmNode.id);
  };

  const handleRunRagDistractorDemo = async () => {
    if (!llmNode) return;
    setShowGuide(false);

    const goldId = addNode('context_chunk');
    updateNodeData(goldId, {
      title: 'Gold · Refund Policy v2 (2026)',
      content:
        'Current Refund Policy (Effective Jan 2026): Pro annual plans are eligible for a full refund within 30 days of purchase. Support SLA is 4 hours.',
      muted: false,
      rag_role: 'gold',
    });
    onConnect({ source: goldId, target: llmNode.id, sourceHandle: null, targetHandle: null });

    const distractorId = addNode('context_chunk');
    updateNodeData(distractorId, {
      title: 'Distractor · Legacy FAQ v1 (Stale)',
      content:
        'Legacy Billing FAQ (Archived 2023): All annual plans are strictly non-refundable after 7 days. Maximum refund window is 7 days with no exceptions.',
      muted: false,
      rag_role: 'distractor',
    });
    onConnect({ source: distractorId, target: llmNode.id, sourceHandle: null, targetHandle: null });

    window.dispatchEvent(new Event('loom:auto-arrange'));

    if (promptNode) {
      updateNodeData(promptNode.id, {
        content: 'What is the refund window for Pro annual plans?',
      });
    }
    updateNodeData(llmNode.id, { model: selectedModel });
    setSelectedNodeId(llmNode.id);
    await compileGraph();
    await runLLMStream(llmNode.id);
    await runAttribution(llmNode.id);
  };

  const handleAttribution = async () => {
    if (!llmNode || isAttributing) return;
    setSelectedNodeId(llmNode.id);
    await runAttribution(llmNode.id);
  };

  if (isTimelineOpen) return null;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={() => setIsDraggingOver(false)}
      onDrop={handleDrop}
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 w-[94vw] max-w-3xl pointer-events-auto"
    >
      {/* Hidden File / Folder / Image Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void ingestFiles(e.target.files, false);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void ingestFiles(e.target.files, true);
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void ingestFiles(e.target.files, false);
          e.target.value = '';
        }}
      />

      {/* Interactive Help & Live User Simulation Popover */}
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
              How to Add Files, Paste Anything & Run AI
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
              <strong>1. Attach File / Folder / Image:</strong> Click <strong>📎</strong> (files),{' '}
              <strong>📁</strong> (entire project folder), <strong>🖼️</strong> (image),{' '}
              <strong>drag & drop</strong> onto this bar, or press <strong>Cmd/Ctrl+V</strong> to paste an image — each item becomes a live connected Context card on the canvas!
            </li>
            <li>
              <strong>2. Ask Anything & Run:</strong> Type your question below, pick Gemini / Groq / Ollama, and press <strong>Enter</strong> (or <strong>Ask</strong>) to compile the DAG and stream the live answer.
            </li>
            <li>
              <strong>3. Inspect Attribution:</strong> Click <strong>Attribute</strong> to highlight glowing signal edges and D3 token heatmaps showing which file or chunk drove the answer.
            </li>
          </ul>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={(e) => {
                // WebKit doesn't focus buttons on pointer clicks. Give the dialog a return target.
                e.currentTarget.focus();
                onOpenShortcuts();
              }}
              aria-haspopup="dialog"
              aria-keyshortcuts="?"
              className="border border-current px-2.5 py-1.5 text-[11px] font-mono"
            >
              Keyboard shortcuts <kbd>?</kbd>
            </button>
            <button
              type="button"
              onClick={() => void handleRunRagDistractorDemo()}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-mono font-bold transition-colors ${
                isLight
                  ? 'bg-black text-white border border-black'
                  : 'rounded-lg bg-rose-500 hover:bg-rose-400 text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Test RAG Distractor vs. Gold Chunk</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRunUserSimulation()}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-mono font-bold transition-colors ${
                isLight
                  ? 'bg-white text-black border border-black hover:bg-black hover:text-white'
                  : 'rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950'
              }`}
            >
              <PlayCircle className="w-3.5 h-3.5" />
              <span>Simulate User Test (Attach File → Ask → Attribute)</span>
            </button>

            {QUICK_EXAMPLES.slice(0, 2).map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setShowGuide(false);
                  void handleAsk(ex);
                }}
                className={`text-left text-[11px] px-2.5 py-1.5 transition-colors ${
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
      )}

      {/* Notice if secret files were automatically skipped */}
      {skippedSecretCount > 0 && (
        <div
          role="status"
          className={`mb-2 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] font-mono ${
            isLight
              ? 'bg-white border-2 border-black text-black'
              : 'rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-200'
          }`}
        >
          <span>
            Skipped {skippedSecretCount} secret/credential file{skippedSecretCount === 1 ? '' : 's'} (e.g. .env, .key, .pem) for safety.
          </span>
          <button
            type="button"
            onClick={() => setSkippedSecretCount(0)}
            aria-label="Dismiss skipped files notice"
            className="opacity-70 hover:opacity-100"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Staged Attachment Preview Chips (Files, Folders, Images) */}
      {attachments.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2 px-1">
          {attachments.map((att) => (
            <div
              key={att.id}
              className={`flex items-center gap-2 px-2.5 py-1.5 text-[11px] font-mono ${
                isLight
                  ? 'bg-white border-2 border-black shadow-[3px_3px_0px_#000] text-black'
                  : 'rounded-xl bg-[#0D1326]/95 border border-cyan-400/35 text-slate-100 shadow-lg'
              }`}
            >
              {att.previewUrl ? (
                <img
                  src={att.previewUrl}
                  alt={att.name}
                  className="w-6 h-6 object-cover rounded border border-white/20 shrink-0"
                />
              ) : att.kind === 'folder' ? (
                <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              )}
              <span className="max-w-[140px] truncate font-semibold">{att.name}</span>
              <span className="text-[10px] opacity-65">{att.meta}</span>
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                aria-label={`Remove ${att.name}`}
                className="opacity-65 hover:opacity-100"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Main Floating Ask-Anything & Multimodal Attach Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleAsk();
        }}
        className={`flex items-center gap-1.5 p-2 transition-all ${
          isDraggingOver
            ? isLight
              ? 'bg-black text-white border-2 border-black'
              : 'rounded-2xl bg-cyan-950/90 border-2 border-cyan-400 shadow-[0_0_30px_rgba(34,211,238,0.45)]'
            : isLight
            ? 'bg-white border-2 border-black shadow-[5px_5px_0px_#000000] font-mono text-black'
            : 'rounded-2xl bg-[#0B1020]/92 backdrop-blur-2xl border border-white/[0.12] shadow-[0_18px_50px_rgba(0,0,0,0.72)] text-slate-100'
        }`}
      >
        <button
          type="button"
          onClick={() => setShowGuide((g) => !g)}
          aria-pressed={showGuide}
          title="How to use Loom & run a live user test"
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

        {/* Attach File / Folder / Image Buttons */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Attach File (.txt, .md, .py, .ts, .json, .csv...)"
            className={`p-2 transition-colors ${
              isLight
                ? 'border border-black/40 text-black hover:bg-black hover:text-white'
                : 'rounded-xl bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 border border-white/[0.08]'
            }`}
          >
            <Paperclip className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            title="Attach Project Folder"
            className={`hidden sm:inline-flex p-2 transition-colors ${
              isLight
                ? 'border border-black/40 text-black hover:bg-black hover:text-white'
                : 'rounded-xl bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 border border-white/[0.08]'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            title="Attach Image (or press Cmd/Ctrl+V to paste)"
            className={`p-2 transition-colors ${
              isLight
                ? 'border border-black/40 text-black hover:bg-black hover:text-white'
                : 'rounded-xl bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 border border-white/[0.08]'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
          </button>
        </div>

        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onPaste={handlePaste}
          placeholder={
            isDraggingOver
              ? 'Drop files, folders, or images here...'
              : 'Ask anything, paste text/images, or attach files & folders...'
          }
          className={`flex-1 min-w-0 bg-transparent px-2 py-1.5 text-xs focus:outline-none ${
            isLight
              ? 'text-black placeholder:text-black/45 font-mono'
              : 'text-slate-100 placeholder:text-slate-500 font-sans'
          }`}
        />

        {/* Compact Model Picker */}
        <div
          className={`hidden md:flex items-center gap-1 px-2 py-1 shrink-0 ${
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
          className={`hidden lg:flex items-center gap-1 px-2.5 py-2 text-[11px] font-mono font-semibold shrink-0 disabled:opacity-40 transition-colors ${
            isLight
              ? 'border border-black text-black hover:bg-black hover:text-white'
              : 'rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 border border-purple-400/30'
          }`}
        >
          <Sparkles className={`w-3.5 h-3.5 ${isAttributing ? 'motion-safe:animate-spin' : ''}`} />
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
            disabled={(!question.trim() && attachments.length === 0) || !llmNode}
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
