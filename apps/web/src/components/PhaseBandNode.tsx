'use client';

import type { Node, NodeProps } from '@xyflow/react';

export interface PhaseBandData extends Record<string, unknown> {
  title: string;
  width: number;
  height: number;
  showBottomDivider?: boolean;
}

export type PhaseBandFlowNode = Node<PhaseBandData, 'phaseBand'>;

export function PhaseBandNode({ data }: NodeProps<PhaseBandFlowNode>) {
  return (
    <div
      style={{ width: data.width, height: data.height }}
      className={`pointer-events-none relative rounded-2xl bg-white/40 ${
        data.showBottomDivider ? 'border-b-2 border-dashed border-slate-300' : ''
      }`}
    >
      <div className="inline-flex items-center gap-1.5 m-3 px-3 py-1 rounded-full bg-slate-800 text-white text-xs font-semibold tracking-wide shadow-sm">
        {data.title}
      </div>
    </div>
  );
}
