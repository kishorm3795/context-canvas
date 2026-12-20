import React from 'react';
import {
  ShieldCheck,
  FileText,
  Brain,
  Terminal,
  Cpu,
  GitCompare,
  Plus,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import type { NodeTypeString } from '../../types/graph';

interface PaletteItem {
  type: NodeTypeString;
  label: string;
  icon: React.FC<{ className?: string }>;
  accentClass: string;
}

const PALETTE_ITEMS: PaletteItem[] = [
  {
    type: 'system',
    label: 'System',
    icon: ShieldCheck,
    accentClass: 'text-emerald-400 hover:bg-emerald-500/15 hover:border-emerald-500/30',
  },
  {
    type: 'context_chunk',
    label: 'Context',
    icon: FileText,
    accentClass: 'text-amber-400 hover:bg-amber-500/15 hover:border-amber-500/30',
  },
  {
    type: 'memory_state',
    label: 'Memory',
    icon: Brain,
    accentClass: 'text-sky-400 hover:bg-sky-500/15 hover:border-sky-500/30',
  },
  {
    type: 'prompt_query',
    label: 'Prompt',
    icon: Terminal,
    accentClass: 'text-cyan-400 hover:bg-cyan-500/15 hover:border-cyan-500/30',
  },
  {
    type: 'llm_runner',
    label: 'Runner',
    icon: Cpu,
    accentClass: 'text-purple-400 hover:bg-purple-500/15 hover:border-purple-500/30',
  },
  {
    type: 'diff_fork',
    label: 'Diff / Fork',
    icon: GitCompare,
    accentClass: 'text-fuchsia-400 hover:bg-fuchsia-500/15 hover:border-fuchsia-500/30',
  },
];

export const CanvasToolbar: React.FC = () => {
  const addNode = useGraphStore((s) => s.addNode);

  return (
    <aside
      aria-label="Node Palette"
      className="absolute left-4 bottom-24 z-10 glass-panel rounded-2xl p-1.5 flex flex-col gap-1 border border-white/10 shadow-2xl"
    >
      <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-widest text-slate-500 flex items-center gap-1 border-b border-white/5">
        <Plus className="w-2.5 h-2.5" /> Add Node
      </div>
      {PALETTE_ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.type}
            onClick={() => addNode(item.type)}
            title={`Add ${item.label} Node`}
            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-transparent text-[11px] font-mono text-slate-300 transition-all ${item.accentClass}`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">{item.label}</span>
          </button>
        );
      })}
    </aside>
  );
};
