import React from 'react';
import type { HeatmapPalette, TokenAttentionItem, TokenLogprobItem } from '../../types/graph';
import { useGraphStore } from '../../store/useGraphStore';
import {
  getLogprobTokenStyle,
  getPaletteTokenHeatStyle,
} from '../../utils/colorScales';

export interface TokenHeatmapProps {
  tokens?: TokenAttentionItem[];
  logprobs?: TokenLogprobItem[];
  palette?: HeatmapPalette;
  fallbackText?: string;
  compact?: boolean;
  className?: string;
}

export const TokenHeatmap: React.FC<TokenHeatmapProps> = ({
  tokens = [],
  logprobs,
  palette,
  fallbackText = '',
  compact = false,
  className = '',
}) => {
  const storePalette = useGraphStore((s) => s.heatmapPalette);
  const activePalette = palette ?? storePalette;
  const containerPadding = compact
    ? 'p-2 text-[11px] leading-relaxed'
    : 'p-2.5 text-xs leading-relaxed';

  // Logprob / Hallucination Risk view mode
  if (logprobs && logprobs.length > 0) {
    return (
      <div
        className={`nodrag nowheel select-text rounded-md bg-slate-950/80 border border-white/10 font-sans whitespace-pre-wrap break-words overflow-y-auto ${containerPadding} ${className}`}
      >
        {logprobs.map((item, idx) => {
          const isWhitespace = /^\s+$/.test(item.token);
          if (isWhitespace) {
            return <React.Fragment key={`lp-${item.index}-${idx}`}>{item.token}</React.Fragment>;
          }

          const style = getLogprobTokenStyle(item.prob, activePalette);
          const altsSummary =
            item.top_alternatives && item.top_alternatives.length > 0
              ? ` | alts: ${item.top_alternatives
                  .map((a) => `"${a.token.trim()}" ${(a.prob * 100).toFixed(0)}%`)
                  .join(', ')}`
              : '';
          const riskTag = item.is_hallucination_risk ? ' [HALLUCINATION RISK]' : '';

          return (
            <span
              key={`lp-${item.index}-${idx}`}
              title={`p=${(item.prob * 100).toFixed(1)}% (logprob ${item.logprob.toFixed(3)})${riskTag}${altsSummary}`}
              style={style}
              className="inline rounded-[3px] border px-[2px] py-[0.5px] transition-colors duration-150 cursor-help"
            >
              {item.token}
            </span>
          );
        })}
      </div>
    );
  }

  if (!tokens || tokens.length === 0) {
    return (
      <div
        className={`nodrag nowheel select-text rounded-md bg-slate-950/60 border border-white/5 font-sans text-slate-300 whitespace-pre-wrap break-words ${containerPadding} ${className}`}
      >
        {fallbackText ? (
          fallbackText
        ) : (
          <span className="text-slate-500 italic">No token attention data available.</span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`nodrag nowheel select-text rounded-md bg-slate-950/75 border border-white/10 font-sans whitespace-pre-wrap break-words overflow-y-auto ${containerPadding} ${className}`}
    >
      {tokens.map((item, idx) => {
        const isWhitespace = /^\s+$/.test(item.token);
        if (isWhitespace) {
          return <React.Fragment key={`${item.start}-${idx}`}>{item.token}</React.Fragment>;
        }

        const heatStyle = getPaletteTokenHeatStyle(item.score, activePalette);
        const hasHeat = item.score >= 0.12;

        return (
          <span
            key={`${item.start}-${idx}`}
            title={`score: ${item.score.toFixed(2)} (${activePalette})`}
            style={heatStyle}
            className={
              hasHeat
                ? 'inline rounded-[3px] border px-[2px] py-[0.5px] transition-colors duration-150'
                : 'inline transition-colors duration-150'
            }
          >
            {item.token}
          </span>
        );
      })}
    </div>
  );
};
