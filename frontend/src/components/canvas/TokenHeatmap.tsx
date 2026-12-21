import React from 'react';
import type { TokenAttentionItem } from '../../types/graph';
import { getTokenHeatStyle } from '../../utils/streamClient';

export interface TokenHeatmapProps {
  tokens: TokenAttentionItem[];
  fallbackText?: string;
  compact?: boolean;
  className?: string;
}

export const TokenHeatmap: React.FC<TokenHeatmapProps> = ({
  tokens,
  fallbackText = '',
  compact = false,
  className = '',
}) => {
  const containerPadding = compact ? 'p-2 text-[11px] leading-relaxed' : 'p-2.5 text-xs leading-relaxed';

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

        const heatStyle = getTokenHeatStyle(item.score);
        const hasHeat = item.score >= 0.15;

        return (
          <span
            key={`${item.start}-${idx}`}
            title={`score: ${item.score.toFixed(2)}`}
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
