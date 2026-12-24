import React from 'react';
import { getBezierPath, type EdgeProps } from '@xyflow/react';
import { useGraphStore } from '../../store/useGraphStore';

export const GlowingEdge: React.FC<EdgeProps> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  style = {},
}) => {
  const theme = useGraphStore((s) => s.theme);
  const isLight = theme === 'light';

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.36,
  });

  const rawScore = data?.attribution_score;
  const attributionScore =
    rawScore !== undefined && rawScore !== null && !Number.isNaN(Number(rawScore))
      ? Number(rawScore)
      : null;
  const isMuted = Boolean(data?.muted);
  const isSubdued = isMuted || attributionScore === 0;
  const branchTag = data?.branch as string | undefined;

  /* LIGHT / WHITE MODE — CRISP 50/50 MONOCHROME WIRE */
  if (isLight) {
    let strokeColor = '#000000';
    let strokeWidth = 1.6;
    let strokeDasharray: string | undefined = undefined;
    let pulseDuration = '2.8s';

    if (isSubdued) {
      strokeColor = 'rgba(0,0,0,0.28)';
      strokeWidth = 1.25;
      strokeDasharray = '4 5';
    } else if (attributionScore !== null) {
      if (attributionScore > 0.75) {
        strokeColor = '#FF2A55';
        strokeWidth = 2.4;
        pulseDuration = '1.6s';
      } else if (attributionScore > 0.4) {
        strokeColor = '#D97706';
        strokeWidth = 2.0;
        pulseDuration = '2.1s';
      }
    }

    return (
      <g>
        <path
          id={id}
          className="react-flow__edge-path transition-all duration-200"
          d={edgePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeDasharray={strokeDasharray}
          strokeOpacity={isSubdued ? 0.65 : 0.92}
          style={style}
        />
        {!isSubdued && (
          <path
            d={edgePath}
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={Math.max(0.8, strokeWidth * 0.4)}
            strokeOpacity={0.5}
            className="loom-edge-flow pointer-events-none"
          />
        )}
        {!isSubdued && (
          <rect width={6} height={6} x={-3} y={-3} fill={strokeColor} className="pointer-events-none">
            <animateMotion dur={pulseDuration} repeatCount="indefinite" path={edgePath} />
          </rect>
        )}
        {attributionScore !== null && (
          <foreignObject
            width={52}
            height={22}
            x={labelX - 26}
            y={labelY - 11}
            className="overflow-visible pointer-events-none"
          >
            <div className="flex items-center justify-center">
              <span
                className="px-1.5 py-0.5 text-[9.5px] font-mono font-bold tabular-nums border"
                style={{
                  backgroundColor: '#FFFFFF',
                  borderColor: strokeColor,
                  color: isSubdued ? '#555555' : strokeColor,
                  boxShadow: isSubdued ? 'none' : '2px 2px 0px #000000',
                }}
              >
                {(attributionScore * 100).toFixed(0)}%
              </span>
            </div>
          </foreignObject>
        )}
      </g>
    );
  }

  /* DARK MODE — OBSIDIAN ATELIER LUMINOUS WIRE */
  let strokeColor = branchTag === 'b' ? '#A78BFA' : '#22D3EE';
  let glowColor = branchTag === 'b' ? 'rgba(167, 139, 250, 0.55)' : 'rgba(34, 211, 238, 0.45)';
  let strokeWidth = 1.75;
  let strokeDasharray: string | undefined = undefined;
  let pulseDuration = '3.2s';

  if (isSubdued) {
    strokeColor = '#334155';
    glowColor = 'transparent';
    strokeWidth = 1.3;
    strokeDasharray = '4 5';
  } else if (attributionScore !== null) {
    if (attributionScore > 0.75) {
      strokeColor = branchTag === 'b' ? '#C084FC' : '#FB7185';
      glowColor =
        branchTag === 'b' ? 'rgba(192, 132, 252, 0.75)' : 'rgba(251, 113, 133, 0.75)';
      strokeWidth = 2.4;
      pulseDuration = '1.8s';
    } else if (attributionScore > 0.4) {
      strokeColor = '#FBBF24';
      glowColor = 'rgba(251, 191, 36, 0.62)';
      strokeWidth = 2.1;
      pulseDuration = '2.4s';
    }
  }

  return (
    <g className="group">
      {!isSubdued && (
        <path
          id={`${id}-glow`}
          d={edgePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth * 4.2}
          strokeOpacity={0.14}
          strokeLinecap="round"
          style={{ filter: 'blur(5px)' }}
        />
      )}

      <path
        id={id}
        className="react-flow__edge-path transition-all duration-300"
        d={edgePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeOpacity={isSubdued ? 0.48 : 0.86}
        strokeLinecap="round"
        style={{
          ...style,
          filter: isSubdued ? 'none' : `drop-shadow(0 0 6px ${glowColor})`,
        }}
      />

      {!isSubdued && (
        <path
          d={edgePath}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth={Math.max(0.9, strokeWidth * 0.45)}
          strokeOpacity={attributionScore !== null && attributionScore > 0.7 ? 0.52 : 0.28}
          strokeLinecap="round"
          className="loom-edge-flow pointer-events-none"
        />
      )}

      {!isSubdued && (
        <circle
          r={attributionScore !== null && attributionScore > 0.75 ? 3.2 : 2.5}
          fill="#FFFFFF"
          opacity={0.92}
          className="pointer-events-none"
          style={{ filter: `drop-shadow(0 0 6px ${strokeColor})` }}
        >
          <animateMotion dur={pulseDuration} repeatCount="indefinite" path={edgePath} />
        </circle>
      )}

      {attributionScore !== null && (
        <foreignObject
          width={52}
          height={24}
          x={labelX - 26}
          y={labelY - 12}
          className="overflow-visible pointer-events-none"
        >
          <div className="flex items-center justify-center">
            <span
              className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold tabular-nums border backdrop-blur-xl transition-transform duration-200"
              style={{
                backgroundColor: 'rgba(8, 10, 18, 0.92)',
                borderColor: isSubdued ? 'rgba(71, 85, 105, 0.6)' : `${strokeColor}80`,
                color: isSubdued ? '#64748B' : strokeColor,
                boxShadow: isSubdued
                  ? 'none'
                  : `0 4px 14px -2px rgba(0,0,0,0.7), 0 0 12px -3px ${strokeColor}66`,
              }}
            >
              {(attributionScore * 100).toFixed(0)}%
            </span>
          </div>
        </foreignObject>
      )}
    </g>
  );
};
