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
import SpotlightCard from '../ui/SpotlightCard/SpotlightCard';

interface PaletteItem {
  type: NodeTypeString;
  label: string;
  icon: React.FC<{ className?: string }>;
  accentClass: string;
  dotClass: string;
}

const PALETTE_ITEMS: PaletteItem[] = [
  {
    type: 'system',
    label: 'System',
    icon: ShieldCheck,
    accentClass: 'text-emerald-300 hover:bg-emerald-500/15 hover:border-emerald-400/35',
    dotClass: 'bg-emerald-400',
  },
  {
    type: 'context_chunk',
    label: 'Context',
    icon: FileText,
    accentClass: 'text-amber-300 hover:bg-amber-500/15 hover:border-amber-400/35',
    dotClass: 'bg-amber-400',
  },
  {
    type: 'memory_state',
    label: 'Memory',
    icon: Brain,
    accentClass: 'text-sky-300 hover:bg-sky-500/15 hover:border-sky-400/35',
    dotClass: 'bg-sky-400',
  },
  {
    type: 'prompt_query',
    label: 'Prompt',
    icon: Terminal,
    accentClass: 'text-cyan-300 hover:bg-cyan-500/15 hover:border-cyan-400/35',
    dotClass: 'bg-cyan-400',
  },
  {
    type: 'llm_runner',
    label: 'Runner',
    icon: Cpu,
    accentClass: 'text-purple-300 hover:bg-purple-500/15 hover:border-purple-400/35',
    dotClass: 'bg-purple-400',
  },
  {
    type: 'diff_fork',
    label: 'Diff / Fork',
    icon: GitCompare,
    accentClass: 'text-fuchsia-300 hover:bg-fuchsia-500/15 hover:border-fuchsia-400/35',
    dotClass: 'bg-fuchsia-400',
  },
];

export const CanvasToolbar: React.FC = () => {
  const addNode = useGraphStore((s) => s.addNode);

  return (
    <aside
      aria-label="Node Palette"
      className="gsap-toolbar absolute left-4 bottom-20 z-10"
    >
      <SpotlightCard
        theme="dark"
        spotlightColor="#00F0FF"
        intensity={0.14}
        spotlightSize={165}
        borderGlow={0.75}
        proximity={70}
        grain={0.04}
        className="!rounded-2xl !p-1.5 backdrop-blur-xl flex flex-col gap-0.5"
        style={
          {
            '--spotlight-card-surface': 'rgba(13, 17, 26, 0.80)',
            '--spotlight-card-border': 'rgba(255, 255, 255, 0.10)',
            '--spotlight-card-shadow':
              '0 14px 40px -8px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
          } as React.CSSProperties
        }
      >
        <div className="px-2.5 py-1.5 text-[9px] font-mono uppercase tracking-[0.18em] text-slate-400 flex items-center gap-1.5 border-b border-white/10 mb-0.5">
          <Plus className="w-2.5 h-2.5 text-cyan-400" />
          <span>Add Node</span>
        </div>
        {PALETTE_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.type}
              type="button"
              onClick={() => addNode(item.type)}
              title={`Add ${item.label} Node`}
              className={`group flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg border border-transparent text-[11px] font-mono text-slate-300 transition-all duration-150 active:scale-[0.97] whitespace-nowrap ${item.accentClass}`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0 transition-transform duration-150 group-hover:scale-110" />
              <span className="hidden md:inline flex-1 text-left">{item.label}</span>
              <span
                aria-hidden="true"
                className={`hidden md:inline-block w-1.5 h-1.5 rounded-full opacity-0 group-hover:opacity-90 transition-opacity ${item.dotClass}`}
              />
            </button>
          );
        })}
      </SpotlightCard>
    </aside>
  );
};
