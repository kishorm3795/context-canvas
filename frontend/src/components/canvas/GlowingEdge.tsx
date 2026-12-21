import React from 'react';
import { getBezierPath, type EdgeProps } from '@xyflow/react';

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
  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const rawScore = data?.attribution_score;
  const attributionScore =
    rawScore !== undefined && rawScore !== null && !Number.isNaN(Number(rawScore))
      ? Number(rawScore)
      : null;
  const isMuted = Boolean(data?.muted);
  const isSubdued = isMuted || attributionScore === 0;
  const branchTag = data?.branch as string | undefined;

  let strokeColor = branchTag === 'b' ? '#A855F7' : '#38BDF8';
  let filterGlow =
    branchTag === 'b'
      ? 'drop-shadow(0 0 4px rgba(168, 85, 247, 0.55))'
      : 'drop-shadow(0 0 3px rgba(56, 189, 248, 0.4))';
  let strokeWidth = 1.8;
  let strokeDasharray: string | undefined = undefined;

  if (isSubdued) {
    strokeColor = '#475569';
    filterGlow = 'none';
    strokeWidth = 1.4;
    strokeDasharray = '4 4';
  } else if (attributionScore !== null) {
    if (attributionScore > 0.75) {
      strokeColor = branchTag === 'b' ? '#A855F7' : '#FF3366';
      filterGlow =
        branchTag === 'b'
          ? 'drop-shadow(0 0 8px rgba(168, 85, 247, 0.8))'
          : 'drop-shadow(0 0 8px rgba(255, 51, 102, 0.8))';
      strokeWidth = 2.5;
    } else if (attributionScore > 0.4) {
      strokeColor = '#FFB800';
      filterGlow = 'drop-shadow(0 0 6px rgba(255, 184, 0, 0.6))';
      strokeWidth = 2.2;
    }
  }

  return (
    <>
      {/* Outer blurred glow path (suppressed for muted or 0-attribution edges) */}
      {!isSubdued && (
        <path
          id={`${id}-glow`}
          d={edgePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth * 3}
          strokeOpacity={0.25}
          style={{ filter: 'blur(3px)' }}
        />
      )}

      {/* Main vector edge path */}
      <path
        id={id}
        className="react-flow__edge-path transition-all duration-300"
        d={edgePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeOpacity={isSubdued ? 0.65 : 1}
        style={{
          ...style,
          filter: filterGlow,
        }}
      />

      {/* Attribution score badge overlay */}
      {attributionScore !== null && (
        <foreignObject
          width={44}
          height={20}
          x={(sourceX + targetX) / 2 - 22}
          y={(sourceY + targetY) / 2 - 10}
          className="overflow-visible pointer-events-none"
        >
          <div className="flex items-center justify-center">
            <span
              className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border shadow-sm backdrop-blur-md"
              style={{
                backgroundColor: 'rgba(8, 9, 13, 0.85)',
                borderColor: isSubdued ? '#475569' : strokeColor,
                color: isSubdued ? '#94A3B8' : strokeColor,
              }}
            >
              {(attributionScore * 100).toFixed(0)}%
            </span>
          </div>
        </foreignObject>
      )}
    </>
  );
};
