import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  ArrowRight,
  Sparkles,
  Download,
  RotateCcw,
  X,
  Compass,
  ChevronRight,
  CheckCircle2,
  Sun,
  Moon,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';

export interface DemoChapter {
  id: number;
  code: string;
  title: string;
  subtitle: string;
  caption: string;
  accent: string;
  durationSec: number;
}

export const DEMO_CHAPTERS: DemoChapter[] = [
  {
    id: 0,
    code: '01',
    title: 'Spatial DAG Canvas',
    subtitle: 'Visual Context Packing',
    caption:
      'Compose System, Context, Memory, and Prompt nodes on an infinite canvas. Kahn’s topological compiler tracks your live token budget in real time.',
    accent: '#22D3EE',
    durationSec: 5,
  },
  {
    id: 1,
    code: '02',
    title: 'Non-Destructive Muting',
    subtitle: 'Auto-Arrange & Ablation Prep',
    caption:
      'Mute noisy RAG chunks without deleting them to test exact token savings, then snap the entire graph into a clean DAG with one click.',
    accent: '#FBBF24',
    durationSec: 5,
  },
  {
    id: 2,
    code: '03',
    title: 'Attribution & Heatmaps',
    subtitle: 'Gemini · Groq · Ollama',
    caption:
      'Run live cloud or local inference, illuminate glowing signal edges via leave-one-out ablation, and prune low-confidence hallucination tokens.',
    accent: '#A78BFA',
    durationSec: 5,
  },
  {
    id: 3,
    code: '04',
    title: 'A/B Diff Forking',
    subtitle: 'Side-by-Side Comparison',
    caption:
      'Spawn a DiffForkNode to compare two prompt or model branches side-by-side with inline word hunks and composite semantic similarity.',
    accent: '#E879F9',
    durationSec: 5,
  },
  {
    id: 4,
    code: '05',
    title: 'Time-Travel & Ledger',
    subtitle: 'SQLite Branch Lineage',
    caption:
      'Commit immutable DAG snapshots, scrub chronologically across branches in preview mode, and replay prompt evolution at 1x or 2x.',
    accent: '#38BDF8',
    durationSec: 5,
  },
  {
    id: 5,
    code: '06',
    title: 'Eval Suites & Radix KV',
    subtitle: 'Regression Gating & Cache',
    caption:
      'Run 7 weighted assertion types across Case × Target matrices with CI gates, and inspect shared prefix reuse in the RadixAttention tree.',
    accent: '#34D399',
    durationSec: 5,
  },
  {
    id: 6,
    code: '07',
    title: '50/50 White & 3D View',
    subtitle: 'Dual Theme + WebGL Space',
    caption:
      'Switch instantly between Obsidian Atelier dark glass and 50/50 pure monochrome brutalism, or flip the whole DAG into interactive 3D space.',
    accent: '#F472B6',
    durationSec: 5,
  },
];

const TOTAL_DURATION_SEC = DEMO_CHAPTERS.reduce((acc, c) => acc + c.durationSec, 0);

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawDemoFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  elapsedSec: number
) {
  const clamped = ((elapsedSec % TOTAL_DURATION_SEC) + TOTAL_DURATION_SEC) % TOTAL_DURATION_SEC;
  let chapterIdx = 0;
  let acc = 0;
  for (let i = 0; i < DEMO_CHAPTERS.length; i++) {
    if (clamped < acc + DEMO_CHAPTERS[i].durationSec) {
      chapterIdx = i;
      break;
    }
    acc += DEMO_CHAPTERS[i].durationSec;
  }
  const chapter = DEMO_CHAPTERS[chapterIdx];
  const localT = Math.min(1, Math.max(0, (clamped - acc) / chapter.durationSec));
  const isBrutalistPhase = chapterIdx === 6 && localT < 0.52;

  // Background
  if (isBrutalistPhase) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let gx = 24; gx < width; gx += 28) {
      for (let gy = 56; gy < height - 56; gy += 28) {
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }
    }
  } else {
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#070911');
    bg.addColorStop(0.55, '#0B1020');
    bg.addColorStop(1, '#090714');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle dot grid
    ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
    for (let gx = 24; gx < width; gx += 32) {
      for (let gy = 60; gy < height - 56; gy += 32) {
        ctx.fillRect(gx, gy, 1.4, 1.4);
      }
    }

    // Ambient radial glow
    const rad = ctx.createRadialGradient(width * 0.68, height * 0.45, 20, width * 0.68, height * 0.45, 360);
    rad.addColorStop(0, `${chapter.accent}24`);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, width, height);
  }

  // Top mock header bar
  ctx.fillStyle = isBrutalistPhase ? '#FFFFFF' : 'rgba(10, 14, 26, 0.92)';
  ctx.fillRect(0, 0, width, 46);
  ctx.strokeStyle = isBrutalistPhase ? '#000000' : 'rgba(255,255,255,0.09)';
  ctx.lineWidth = isBrutalistPhase ? 2 : 1;
  ctx.beginPath();
  ctx.moveTo(0, 46);
  ctx.lineTo(width, 46);
  ctx.stroke();

  // Brand pill
  if (isBrutalistPhase) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(18, 10, 88, 26);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText('>_ LOOM_', 28, 27);
  } else {
    ctx.fillStyle = '#22D3EE';
    ctx.beginPath();
    ctx.arc(28, 23, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F1F5F9';
    ctx.font = '700 13px "Space Grotesk", sans-serif';
    ctx.fillText('LOOM', 42, 27);
    ctx.fillStyle = 'rgba(34,211,238,0.16)';
    roundRect(ctx, 88, 13, 42, 18, 9);
    ctx.fill();
    ctx.fillStyle = '#67E8F9';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillText('v0.6', 97, 25);
  }

  // Top-right token budget & mode pill
  const activeTokens = chapterIdx === 1 && localT > 0.35 ? 1140 : 1480;
  ctx.fillStyle = isBrutalistPhase ? '#000000' : '#94A3B8';
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.fillText(`CTX ${activeTokens} / 4096t`, width - 250, 27);

  ctx.fillStyle = isBrutalistPhase ? '#000000' : chapter.accent;
  roundRect(ctx, width - 118, 11, 100, 24, isBrutalistPhase ? 0 : 8);
  ctx.fill();
  ctx.fillStyle = isBrutalistPhase ? '#FFFFFF' : '#06070B';
  ctx.font = '700 10.5px "JetBrains Mono", monospace';
  ctx.fillText(chapterIdx === 6 && localT >= 0.52 ? '3D SPATIAL' : 'COMPILE DAG', width - 106, 27);

  // Helper to draw a node card
  const drawCard = (
    x: number,
    y: number,
    w: number,
    h: number,
    tag: string,
    title: string,
    bodyLines: string[],
    accent: string,
    opts?: { muted?: boolean; score?: string; heatmap?: boolean }
  ) => {
    ctx.save();
    if (opts?.muted) ctx.globalAlpha = 0.42;
    if (isBrutalistPhase) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(x + 5, y + 5, w, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = '#000000';
      ctx.fillRect(x, y, w, 26);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillText(tag, x + 10, y + 17);
      if (opts?.score) {
        ctx.fillText(opts.score, x + w - 48, y + 17);
      }
      ctx.fillStyle = '#000000';
      ctx.font = '700 12px "JetBrains Mono", monospace';
      ctx.fillText(title, x + 10, y + 46);
    } else {
      ctx.fillStyle = 'rgba(13, 18, 32, 0.92)';
      roundRect(ctx, x, y, w, h, 14);
      ctx.fill();
      ctx.strokeStyle = `${accent}66`;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Header band
      ctx.fillStyle = `${accent}18`;
      roundRect(ctx, x + 1, y + 1, w - 2, 28, 12);
      ctx.fill();

      ctx.fillStyle = accent;
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillText(tag, x + 12, y + 19);

      if (opts?.score) {
        ctx.fillStyle = accent;
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillText(opts.score, x + w - 48, y + 19);
      }

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 12.5px "Space Grotesk", sans-serif';
      ctx.fillText(title, x + 12, y + 47);
    }

    // Body lines or heatmap tokens
    if (opts?.heatmap && !isBrutalistPhase) {
      const tokens = [
        { t: 'Radix', c: '#F97316' },
        { t: 'KV-cache', c: '#EF4444' },
        { t: 'reuses', c: '#FBBF24' },
        { t: 'shared', c: '#F59E0B' },
        { t: 'prefix', c: '#EF4444' },
        { t: 'blocks', c: '#F97316' },
        { t: 'across', c: '#64748B' },
        { t: 'forked', c: '#A78BFA' },
      ];
      let tx = x + 12;
      let ty = y + 66;
      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      for (const tok of tokens) {
        const tw = ctx.measureText(tok.t).width + 10;
        if (tx + tw > x + w - 12) {
          tx = x + 12;
          ty += 22;
        }
        ctx.fillStyle = `${tok.c}38`;
        roundRect(ctx, tx, ty - 12, tw, 17, 4);
        ctx.fill();
        ctx.fillStyle = '#F8FAFC';
        ctx.fillText(tok.t, tx + 5, ty);
        tx += tw + 5;
      }
    } else {
      ctx.fillStyle = isBrutalistPhase ? '#111111' : '#94A3B8';
      ctx.font = '500 10.5px "JetBrains Mono", monospace';
      bodyLines.forEach((line, idx) => {
        ctx.fillText(line, x + 12, y + 67 + idx * 17);
      });
    }

    if (opts?.muted) {
      ctx.strokeStyle = isBrutalistPhase ? '#000000' : '#FBBF24';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x + 10, y + h - 14);
      ctx.lineTo(x + w - 10, y + h - 14);
      ctx.stroke();
      ctx.fillStyle = isBrutalistPhase ? '#000000' : '#FBBF24';
      ctx.font = '700 9.5px "JetBrains Mono", monospace';
      ctx.fillText('MUTED · -340 TOKENS SAVED', x + 12, y + h - 20);
    }

    ctx.restore();
  };

  // Helper to draw glowing Bezier edge with animated traveling bead
  const drawEdge = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
    active = true,
    phaseOffset = 0
  ) => {
    const cx1 = x1 + (x2 - x1) * 0.5;
    const cx2 = x2 - (x2 - x1) * 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.bezierCurveTo(cx1, y1, cx2, y2, x2, y2);
    ctx.strokeStyle = isBrutalistPhase
      ? '#000000'
      : active
      ? color
      : 'rgba(148,163,184,0.22)';
    ctx.lineWidth = active ? 2.4 : 1.2;
    if (!active) ctx.setLineDash([5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (active) {
      const t = (elapsedSec * 0.65 + phaseOffset) % 1;
      const inv = 1 - t;
      const bx =
        inv * inv * inv * x1 +
        3 * inv * inv * t * cx1 +
        3 * inv * t * t * cx2 +
        t * t * t * x2;
      const by =
        inv * inv * inv * y1 +
        3 * inv * inv * t * y1 +
        3 * inv * t * t * y2 +
        t * t * t * y2;
      ctx.fillStyle = isBrutalistPhase ? '#000000' : '#FFFFFF';
      ctx.beginPath();
      ctx.arc(bx, by, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  // Chapter-specific live stage rendering
  if (chapterIdx === 6 && localT >= 0.52) {
    // 3D Spatial WebGL Projection Preview
    const angle = (localT - 0.52) * Math.PI * 1.4;
    const cx = width * 0.5;
    const cy = height * 0.48;
    const cubes = [
      { label: 'SYSTEM', x: -190, y: -70, z: 30, c: '#34D399' },
      { label: 'CONTEXT', x: -165, y: 40, z: -20, c: '#FBBF24' },
      { label: 'PROMPT', x: -130, y: 120, z: 60, c: '#22D3EE' },
      { label: 'GEMINI 2.5', x: 110, y: 10, z: 40, c: '#A78BFA' },
      { label: 'DIFF FORK', x: 250, y: -45, z: -40, c: '#E879F9' },
    ];

    // Floor perspective grid
    ctx.strokeStyle = 'rgba(34,211,238,0.14)';
    ctx.lineWidth = 1;
    for (let i = -6; i <= 6; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + i * 70, cy + 165);
      ctx.lineTo(cx + i * 26, cy + 45);
      ctx.stroke();
    }

    const projected = cubes.map((node) => {
      const rx = node.x * Math.cos(angle * 0.35) - node.z * Math.sin(angle * 0.35);
      const rz = node.x * Math.sin(angle * 0.35) + node.z * Math.cos(angle * 0.35);
      const scale = 380 / (380 + rz + 120);
      return {
        ...node,
        px: cx + rx * scale,
        py: cy + node.y * scale,
        scale,
      };
    });

    // Draw 3D connections
    for (let i = 0; i < 3; i++) {
      drawEdge(projected[i].px, projected[i].py, projected[3].px, projected[3].py, projected[i].c, true, i * 0.25);
    }
    drawEdge(projected[3].px, projected[3].py, projected[4].px, projected[4].py, '#E879F9', true, 0.4);

    // Draw floating 3D planes
    for (const p of projected) {
      const w = 128 * p.scale;
      const h = 68 * p.scale;
      ctx.fillStyle = 'rgba(13,18,32,0.92)';
      roundRect(ctx, p.px - w / 2, p.py - h / 2, w, h, 10);
      ctx.fill();
      ctx.strokeStyle = p.c;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = p.c;
      ctx.font = `700 ${Math.round(11 * p.scale)}px "JetBrains Mono", monospace`;
      ctx.fillText(p.label, p.px - w / 2 + 12, p.py + 4);
    }
  } else {
    // 2D Spatial DAG + Drawers
    const isMutedNow = chapterIdx === 1 && localT > 0.32;
    const showHeatmap = chapterIdx === 2;
    const showDiff = chapterIdx === 3;
    const showTimeline = chapterIdx === 4;
    const showEvals = chapterIdx === 5;

    // Input nodes column
    drawCard(
      42,
      78,
      235,
      104,
      'SYSTEM',
      'Senior Systems Architect',
      ['Cite only grounded context.', 'Keep answers concise.'],
      '#34D399',
      { score: showHeatmap ? '0.84' : undefined }
    );

    drawCard(
      42,
      202,
      235,
      118,
      'CONTEXT CHUNK',
      'RAG Doc #04 · KV Prefix',
      ['RadixAttention prefix tree', 'shares KV blocks across runs.'],
      '#FBBF24',
      {
        muted: isMutedNow,
        score: showHeatmap ? '0.94' : undefined,
        heatmap: showHeatmap,
      }
    );

    drawCard(
      42,
      340,
      235,
      96,
      'PROMPT QUERY',
      'Explain prefix cache reuse',
      ['How does Loom measure', 'token influence & KV hits?'],
      '#22D3EE',
      { score: showHeatmap ? '0.78' : undefined }
    );

    // LLM Runner node
    const llmX = 355;
    const llmY = 148;
    drawCard(
      llmX,
      llmY,
      268,
      205,
      'LLM RUNNER · GEMINI 2.5 FLASH',
      showHeatmap ? 'Attribution & Logprobs' : 'Streaming Output',
      showHeatmap
        ? [
            'Leave-one-out ablation done:',
            '• Context #04: +94% impact',
            '• System Prompt: +84% impact',
            '• Low-prob token flagged:',
            '  [p=0.21] → Click to Prune',
          ]
        : [
            'Loom compiles upstream DAG',
            'nodes via Kahn’s sort, then',
            'streams live Gemini tokens',
            'with real-time attribution.',
            'Latency: 410ms · 0.96 conf',
          ],
      '#A78BFA'
    );

    // Connecting edges
    drawEdge(277, 130, llmX, llmY + 42, '#34D399', true, 0.0);
    drawEdge(277, 260, llmX, llmY + 102, '#FBBF24', !isMutedNow, 0.33);
    drawEdge(277, 388, llmX, llmY + 162, '#22D3EE', true, 0.66);

    // Right-side feature showcase panel depending on chapter
    if (showDiff) {
      drawEdge(llmX + 268, llmY + 102, 672, 232, '#E879F9', true, 0.2);
      drawCard(
        672,
        122,
        248,
        235,
        'DIFF FORK · A vs B',
        'Semantic Similarity: 87%',
        [
          '- [Branch A] generic summary',
          '+ [Branch B] cites KV-cache',
          '+ token delta: -340 tokens',
          '• Confidence gain: +14%',
          '• Winner: Branch B (Pinned)',
        ],
        '#E879F9'
      );
    } else if (showEvals) {
      // Automated Eval Suite & Radix KV Drawer
      ctx.fillStyle = 'rgba(10, 15, 28, 0.96)';
      roundRect(ctx, 654, 72, 276, 368, 16);
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#34D399';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.fillText('EVAL SUITE · CI GATE PASS', 672, 100);

      const rows = [
        { name: 'Groundedness', pct: 0.96, c: '#34D399' },
        { name: 'JSON Schema', pct: 1.0, c: '#22D3EE' },
        { name: 'Token Limit', pct: 0.92, c: '#A78BFA' },
        { name: 'KV Prefix Hit', pct: 0.88, c: '#FBBF24' },
      ];
      rows.forEach((r, idx) => {
        const ry = 128 + idx * 46;
        ctx.fillStyle = '#E2E8F0';
        ctx.font = '600 11px "JetBrains Mono", monospace';
        ctx.fillText(r.name, 672, ry);
        ctx.fillStyle = r.c;
        ctx.fillText(`${Math.round(r.pct * 100)}%`, 880, ry);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        roundRect(ctx, 672, ry + 8, 240, 10, 5);
        ctx.fill();
        ctx.fillStyle = r.c;
        roundRect(ctx, 672, ry + 8, 240 * r.pct * Math.min(1, localT * 1.6 + 0.2), 10, 5);
        ctx.fill();
      });

      ctx.fillStyle = '#94A3B8';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillText('RADIX KV TREE · 3 SHARED NODES', 672, 336);
      ctx.fillStyle = 'rgba(34,211,238,0.14)';
      roundRect(ctx, 672, 348, 240, 68, 10);
      ctx.fill();
      ctx.fillStyle = '#67E8F9';
      ctx.fillText('root (148t) ─┬─ main (890t)', 684, 374);
      ctx.fillText('             └─ exp-v2 (710t)', 684, 396);
    } else {
      // Inspector Drawer preview on right
      drawCard(
        670,
        96,
        250,
        290,
        isBrutalistPhase ? 'INSPECTOR // 50/50' : 'INSPECTOR DRAWER',
        'Compiled Context Preview',
        [
          'Order: SYS → CTX → PROMPT',
          `Budget: ${activeTokens} / 4096t`,
          'Status: Valid Acyclic DAG',
          '',
          'Live Backends:',
          '• Gemini 2.5 Flash [READY]',
          '• Groq Llama 3.3   [READY]',
          '• Local Ollama     [AUTO]',
        ],
        chapter.accent
      );
    }

    // Floating Time-Travel bar in Chapter 5
    if (showTimeline) {
      ctx.fillStyle = 'rgba(10, 14, 26, 0.96)';
      roundRect(ctx, 110, 412, width - 220, 64, 14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#38BDF8';
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillText('TIME-TRAVEL SCRUBBER · BRANCH: main', 132, 434);

      const lineY = 456;
      ctx.strokeStyle = 'rgba(148,163,184,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(132, lineY);
      ctx.lineTo(width - 132, lineY);
      ctx.stroke();

      const scrubX = 132 + (width - 264) * localT;
      ctx.strokeStyle = '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(132, lineY);
      ctx.lineTo(scrubX, lineY);
      ctx.stroke();

      for (let s = 0; s < 5; s++) {
        const sx = 132 + ((width - 264) * s) / 4;
        ctx.fillStyle = sx <= scrubX ? '#38BDF8' : '#334155';
        ctx.beginPath();
        ctx.arc(sx, lineY, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(scrubX, lineY, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Bottom caption / progress strip inside canvas
  ctx.fillStyle = isBrutalistPhase ? '#000000' : 'rgba(6, 8, 16, 0.9)';
  ctx.fillRect(0, height - 48, width, 48);
  ctx.fillStyle = isBrutalistPhase ? '#FFFFFF' : chapter.accent;
  ctx.font = '700 11px "JetBrains Mono", monospace';
  ctx.fillText(`${chapter.code} / 07 · ${chapter.title.toUpperCase()}`, 20, height - 20);

  ctx.fillStyle = isBrutalistPhase ? '#E5E7EB' : '#CBD5E1';
  ctx.font = '500 11.5px "Inter", sans-serif';
  ctx.fillText(chapter.subtitle, 285, height - 20);

  // Progress bar along top of footer
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(0, height - 48, width, 3);
  ctx.fillStyle = isBrutalistPhase ? '#FFFFFF' : chapter.accent;
  ctx.fillRect(0, height - 48, width * (clamped / TOTAL_DURATION_SEC), 3);
}

interface HomepageDemoOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onStartLiveTour: () => void;
}

export const HomepageDemoOverlay: React.FC<HomepageDemoOverlayProps> = ({
  isOpen,
  onClose,
  onStartLiveTour,
}) => {
  const theme = useGraphStore((s) => s.theme);
  const toggleTheme = useGraphStore((s) => s.toggleTheme);
  const isLight = theme === 'light';

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportDone, setExportDone] = useState(false);

  const elapsedRef = useRef(0);
  elapsedRef.current = elapsedSec;

  const activeChapterIdx = (() => {
    let acc = 0;
    for (let i = 0; i < DEMO_CHAPTERS.length; i++) {
      if (elapsedSec < acc + DEMO_CHAPTERS[i].durationSec) return i;
      acc += DEMO_CHAPTERS[i].durationSec;
    }
    return DEMO_CHAPTERS.length - 1;
  })();
  const activeChapter = DEMO_CHAPTERS[activeChapterIdx];

  useEffect(() => {
    if (!isOpen) return;
    let rafId = 0;
    let lastTs = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      if (isPlaying) {
        const next = (elapsedRef.current + dt) % TOTAL_DURATION_SEC;
        elapsedRef.current = next;
        setElapsedSec(next);
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawDemoFrame(ctx, canvas.width, canvas.height, elapsedRef.current);
        }
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, isPlaying]);

  const jumpToChapter = useCallback((idx: number) => {
    let start = 0;
    for (let i = 0; i < idx; i++) start += DEMO_CHAPTERS[i].durationSec;
    elapsedRef.current = start + 0.05;
    setElapsedSec(start + 0.05);
  }, []);

  const handleExportVideo = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof MediaRecorder === 'undefined' || !canvas.captureStream) return;
    setIsExporting(true);
    setExportDone(false);
    elapsedRef.current = 0;
    setElapsedSec(0);
    setIsPlaying(true);

    try {
      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'loom-context-canvas-demo.webm';
        a.click();
        URL.revokeObjectURL(url);
        setIsExporting(false);
        setExportDone(true);
        setTimeout(() => setExportDone(false), 3500);
      };
      recorder.start();
      setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, 14000);
    } catch {
      setIsExporting(false);
    }
  }, []);

  if (!isOpen) return null;

  const formatSec = (s: number) => {
    const whole = Math.floor(s);
    const mm = String(Math.floor(whole / 60)).padStart(2, '0');
    const ss = String(whole % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Loom Interactive Homepage Walkthrough"
      className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 overflow-y-auto ${
        isLight ? 'bg-white/95' : 'bg-[#05070E]/90 backdrop-blur-xl'
      }`}
    >
      <div
        className={`w-full max-w-5xl my-auto overflow-hidden transition-all ${
          isLight
            ? 'bg-white border-2 border-black shadow-[8px_8px_0px_#000000] font-mono text-black'
            : 'rounded-2xl bg-[#0B0F1C]/95 border border-white/[0.12] shadow-[0_32px_90px_rgba(0,0,0,0.75)] text-slate-100'
        }`}
      >
        {/* Top Intro Header */}
        <div
          className={`px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b ${
            isLight ? 'bg-black text-white border-black' : 'border-white/[0.08] bg-white/[0.02]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`px-2.5 py-1 text-xs font-mono font-bold tracking-wider ${
                isLight
                  ? 'bg-white text-black'
                  : 'rounded-lg bg-cyan-400/15 text-cyan-300 border border-cyan-400/30'
              }`}
            >
              {isLight ? '>_ LOOM_ // DEMO' : 'LOOM · PRODUCT WALKTHROUGH'}
            </span>
            <p className={`text-xs truncate ${isLight ? 'text-white/80' : 'text-slate-400'}`}>
              Figma meets an LLM interpretability engine — watch the walkthrough or jump straight into the live workbench.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              title="Toggle Dark / 50-50 White Theme"
              className={`p-1.5 transition-colors ${
                isLight
                  ? 'border border-white text-white hover:bg-white hover:text-black'
                  : 'rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-slate-300 border border-white/[0.08]'
              }`}
            >
              {isLight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5 text-amber-400" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close intro and launch workbench"
              className={`p-1.5 transition-colors ${
                isLight
                  ? 'border border-white text-white hover:bg-white hover:text-black'
                  : 'rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-slate-300 border border-white/[0.08]'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Content Grid: Video Player + Chapter Guide */}
        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Left: 16:9 Live Walkthrough Video Stage */}
          <div className="lg:col-span-8 p-4 sm:p-5 flex flex-col gap-3">
            <div
              className={`relative overflow-hidden aspect-video w-full ${
                isLight
                  ? 'border-2 border-black bg-black'
                  : 'rounded-xl border border-white/[0.1] bg-[#060811] shadow-[0_12px_40px_rgba(0,0,0,0.6)]'
              }`}
            >
              <canvas
                ref={canvasRef}
                width={960}
                height={540}
                className="w-full h-full block"
              />
            </div>

            {/* Playback & Export Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold transition-colors ${
                    isLight
                      ? 'border-2 border-black bg-black text-white hover:bg-white hover:text-black'
                      : 'rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-slate-100 border border-white/[0.1]'
                  }`}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => jumpToChapter(0)}
                  title="Restart Demo"
                  className={`p-1.5 transition-colors ${
                    isLight
                      ? 'border-2 border-black text-black hover:bg-black hover:text-white'
                      : 'rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 border border-white/[0.08]'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <span className={`text-[11px] font-mono tabular-nums ${isLight ? 'text-black' : 'text-slate-400'}`}>
                  {formatSec(elapsedSec)} / {formatSec(TOTAL_DURATION_SEC)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleExportVideo}
                disabled={isExporting}
                title="Record and download a 14-second .webm demo clip directly from your browser"
                className={`flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-mono transition-colors disabled:opacity-50 ${
                  isLight
                    ? 'border border-black text-black hover:bg-black hover:text-white'
                    : 'rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 border border-white/[0.08]'
                }`}
              >
                {exportDone ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {isExporting
                    ? 'Recording 14s clip...'
                    : exportDone
                    ? 'Downloaded .webm!'
                    : 'Export .webm Clip'}
                </span>
              </button>
            </div>

            {/* Active Chapter Narration */}
            <div
              className={`p-3.5 text-xs leading-relaxed ${
                isLight
                  ? 'border-2 border-black bg-white text-black'
                  : 'rounded-xl bg-white/[0.03] border border-white/[0.07] text-slate-300'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <span
                  className={`text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 ${
                    isLight ? 'bg-black text-white' : 'rounded bg-cyan-400/15 text-cyan-300'
                  }`}
                >
                  Chapter {activeChapter.code}
                </span>
                <span className="font-semibold">{activeChapter.title}</span>
              </div>
              <p>{activeChapter.caption}</p>
            </div>
          </div>

          {/* Right: 7-Chapter Index + Primary Workbench Launch CTAs */}
          <div
            className={`lg:col-span-4 p-4 sm:p-5 flex flex-col justify-between gap-4 border-t lg:border-t-0 lg:border-l ${
              isLight ? 'border-black bg-white' : 'border-white/[0.08] bg-white/[0.015]'
            }`}
          >
            <div>
              <div
                className={`text-[10px] font-mono uppercase tracking-[0.12em] mb-2.5 ${
                  isLight ? 'text-black font-bold' : 'text-slate-400'
                }`}
              >
                Everything Covered (7 Chapters)
              </div>
              <div className="space-y-1.5">
                {DEMO_CHAPTERS.map((chap, idx) => {
                  const isActive = idx === activeChapterIdx;
                  return (
                    <button
                      key={chap.id}
                      type="button"
                      onClick={() => jumpToChapter(idx)}
                      className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-all text-xs ${
                        isLight
                          ? isActive
                            ? 'bg-black text-white border-2 border-black font-bold'
                            : 'bg-white text-black border border-black/30 hover:border-black'
                          : isActive
                          ? 'rounded-xl bg-cyan-400/12 border border-cyan-400/40 text-white'
                          : 'rounded-xl bg-white/[0.02] border border-transparent hover:bg-white/[0.06] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-[10px] font-mono opacity-75 shrink-0">{chap.code}</span>
                        <span className="truncate font-medium">{chap.title}</span>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Action Buttons: Enter Live Workbench or Run Live Guided Tour */}
            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className={`w-full flex items-center justify-center gap-2 px-4 py-3 text-xs font-mono font-bold uppercase tracking-wider transition-all ${
                  isLight
                    ? 'bg-black text-white border-2 border-black shadow-[4px_4px_0px_#000] hover:translate-x-[1px] hover:translate-y-[1px]'
                    : 'rounded-xl bg-gradient-to-r from-cyan-400 to-sky-300 hover:from-cyan-300 hover:to-sky-200 text-slate-950 shadow-[0_0_24px_-4px_rgba(34,211,238,0.55)]'
                }`}
              >
                <span>Launch Live Workbench</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onStartLiveTour}
                className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-mono font-semibold transition-all ${
                  isLight
                    ? 'bg-white text-black border-2 border-black hover:bg-black hover:text-white'
                    : 'rounded-xl bg-white/[0.05] hover:bg-white/[0.11] text-cyan-200 border border-cyan-400/25'
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Run Live Interactive Tour</span>
              </button>

              <p
                className={`text-[10px] text-center font-mono ${
                  isLight ? 'text-black/70' : 'text-slate-500'
                }`}
              >
                Reopen anytime via <Sparkles className="w-3 h-3 inline mx-0.5" /> Demo in the top bar
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface LiveTourStep {
  title: string;
  description: string;
  action: () => void;
}

export const LiveInteractiveTourHud: React.FC<{
  active: boolean;
  onEnd: () => void;
}> = ({ active, onEnd }) => {
  const [stepIdx, setStepIdx] = useState(0);
  const theme = useGraphStore((s) => s.theme);
  const isLight = theme === 'light';

  const steps: LiveTourStep[] = React.useMemo(
    () => [
      {
        title: '1/6 · Attach a Real File to the DAG',
        description:
          'Just like a real user dropping a file into the bottom Ask Bar, we attached "project_spec.md" as a live Context node and auto-arranged the canvas.',
        action: () => {
          const s = useGraphStore.getState();
          s.setViewMode('2d');
          s.setLedgerOpen(false);
          s.setEvalOpen(false);
          s.setTimelineOpen(false);
          const already = s.nodes.some((n) => n.data?.title === '📄 project_spec.md');
          const llm = s.nodes.find((n) => n.type === 'llm_runner');
          if (!already && llm) {
            const id = s.addNode('context_chunk');
            s.updateNodeData(id, {
              title: '📄 project_spec.md',
              content:
                'Loom lets developers attach files, folders, or images as Context nodes, mute noisy chunks, stream Gemini/Groq/Ollama answers, and measure exact token attribution.',
              muted: false,
            });
            s.onConnect({ source: id, target: llm.id, sourceHandle: null, targetHandle: null });
          }
          window.dispatchEvent(new Event('loom:auto-arrange'));
        },
      },
      {
        title: '2/6 · Ask a Question & Stream Live AI',
        description:
          'We typed a real user question into the Prompt node, compiled the DAG, and started streaming a live answer into the LLM Runner card!',
        action: () => {
          const s = useGraphStore.getState();
          const prompt = s.nodes.find((n) => n.type === 'prompt_query');
          const llm = s.nodes.find((n) => n.type === 'llm_runner');
          if (prompt) {
            s.updateNodeData(prompt.id, {
              content: 'Based on project_spec.md, how does Loom help developers test files and prompts?',
            });
          }
          if (llm) {
            s.updateNodeData(llm.id, { model: 'gemini-2.5-flash' });
            s.setSelectedNodeId(llm.id);
            void s.compileGraph().then(() => s.runLLMStream(llm.id));
          }
        },
      },
      {
        title: '3/6 · Leave-One-Out Attribution & Heatmaps',
        description:
          'Running attribution scores every upstream node so glowing signal edges and D3 token heatmaps reveal which file or chunk actually drove the AI answer.',
        action: () => {
          const s = useGraphStore.getState();
          const llm = s.nodes.find((n) => n.type === 'llm_runner');
          if (llm) void s.runAttribution(llm.id);
        },
      },
      {
        title: '4/6 · Time-Travel Scrubber & Eval Suites',
        description:
          'Scrub across immutable SQLite branch snapshots or open Evals to run automated Case × Target regression checks.',
        action: () => {
          const s = useGraphStore.getState();
          s.setLedgerOpen(false);
          s.setEvalOpen(false);
          s.setTimelineOpen(true);
        },
      },
      {
        title: '5/6 · 50/50 Pure Black & White Brutalist Mode',
        description:
          'Flip effortlessly between Obsidian Atelier dark glass and pure #000000 / #FFFFFF harsh technical monochrome.',
        action: () => {
          const s = useGraphStore.getState();
          s.setTimelineOpen(false);
          s.setTheme('light');
        },
      },
      {
        title: '6/6 · 3D Spatial Canvas & Your Turn!',
        description:
          'Explore your DAG in interactive WebGL 3D space. Click Finish to drop into the live workbench and attach your own files, folders, or images in the bottom Ask Bar!',
        action: () => {
          const s = useGraphStore.getState();
          s.setTheme('dark');
          s.setViewMode('3d');
        },
      },
    ],
    []
  );

  useEffect(() => {
    if (!active) {
      setStepIdx(0);
      return;
    }
    steps[stepIdx]?.action();
  }, [active, stepIdx, steps]);

  if (!active) return null;
  const current = steps[stepIdx];
  const isLast = stepIdx === steps.length - 1;

  const finishTour = () => {
    const s = useGraphStore.getState();
    s.setViewMode('2d');
    s.setEvalOpen(false);
    s.setLedgerOpen(false);
    s.setTimelineOpen(false);
    onEnd();
  };

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[92vw] max-w-lg">
      <div
        className={`p-4 flex flex-col gap-2.5 ${
          isLight
            ? 'bg-white border-2 border-black shadow-[6px_6px_0px_#000000] text-black font-mono'
            : 'rounded-2xl bg-[#0B1020]/95 backdrop-blur-xl border border-cyan-400/40 shadow-[0_20px_50px_rgba(0,0,0,0.75)] text-slate-100'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className={`text-[11px] font-mono font-bold uppercase tracking-wider ${
              isLight ? 'bg-black text-white px-2 py-0.5' : 'text-cyan-300'
            }`}
          >
            {current.title}
          </span>
          <button
            type="button"
            onClick={finishTour}
            className="text-[11px] font-mono opacity-70 hover:opacity-100"
          >
            Skip Tour ✕
          </button>
        </div>

        <p className={`text-xs leading-relaxed ${isLight ? 'text-black' : 'text-slate-300'}`}>
          {current.description}
        </p>

        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1.5">
            {steps.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 transition-all ${
                  i === stepIdx
                    ? isLight
                      ? 'w-5 bg-black'
                      : 'w-5 rounded-full bg-cyan-400'
                    : isLight
                    ? 'w-2 bg-black/25'
                    : 'w-2 rounded-full bg-white/20'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => (isLast ? finishTour() : setStepIdx((i) => i + 1))}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-mono font-bold transition-all ${
              isLight
                ? 'bg-black text-white border border-black'
                : 'rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950'
            }`}
          >
            <span>{isLast ? 'Finish & Start Building' : 'Next Feature'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
