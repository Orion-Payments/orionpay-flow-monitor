'use client';

import { BaseEdge, EdgeLabelRenderer, type EdgeProps } from '@xyflow/react';

/**
 * Custom orthogonal edge with rounded corners that routes Switch -> Interchange Visa
 * through the empty corridor between Phase 1/2 and the vertical gap between
 * RabbitMQ and Settlement Listener, avoiding overlapping any cards.
 */
export function CorridorEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  label,
  style,
  markerEnd,
}: EdgeProps) {
  const r = 10;
  const yMid1 = sourceY + 28;
  const xGap = targetX - 135; // Empty channel between RabbitMQ (right=1050) and Settlement Listener (left=1110)
  const yMid2 = targetY - 42;

  const path = [
    `M ${sourceX} ${sourceY}`,
    `L ${sourceX} ${yMid1 - r}`,
    `Q ${sourceX} ${yMid1} ${sourceX + r} ${yMid1}`,
    `L ${xGap - r} ${yMid1}`,
    `Q ${xGap} ${yMid1} ${xGap} ${yMid1 + r}`,
    `L ${xGap} ${yMid2 - r}`,
    `Q ${xGap} ${yMid2} ${xGap + r} ${yMid2}`,
    `L ${targetX - r} ${yMid2}`,
    `Q ${targetX} ${yMid2} ${targetX} ${yMid2 + r}`,
    `L ${targetX} ${targetY}`,
  ].join(' ');

  const labelX = (sourceX + xGap) / 2;
  const labelY = yMid1;

  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
      {label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
              zIndex: 20,
            }}
            className="px-2 py-0.5 rounded bg-white/95 border border-slate-200 text-[10px] font-semibold text-slate-700 whitespace-nowrap shadow-sm"
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
