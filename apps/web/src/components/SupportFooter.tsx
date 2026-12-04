'use client';

import type { NodeStatus, SupportNode } from '../types';

const DOT_COLOR: Record<NodeStatus, string> = {
  UP: 'bg-emerald-500',
  DEGRADED: 'bg-amber-500',
  DOWN: 'bg-rose-500',
  UNKNOWN: 'bg-slate-400',
};

const BORDER_COLOR: Record<NodeStatus, string> = {
  UP: 'border-emerald-300 bg-emerald-50/60',
  DEGRADED: 'border-amber-300 bg-amber-50/70',
  DOWN: 'border-rose-300 bg-rose-50/70',
  UNKNOWN: 'border-slate-300 bg-slate-100',
};

export function SupportFooter({ nodes }: { nodes: SupportNode[] }) {
  return (
    <footer className="border-t border-slate-200 bg-white px-4 py-2.5">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Serviços de Apoio
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {nodes.map((node) => (
          <div
            key={node.id}
            className={`rounded-lg border px-2.5 py-1.5 flex flex-col justify-between ${BORDER_COLOR[node.status]}`}
            title={node.detail || node.subtitle}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-semibold text-slate-800 truncate">{node.label}</span>
              <span className={`w-2 h-2 rounded-full shrink-0 ${DOT_COLOR[node.status]}`} />
            </div>
            <div className="text-[10px] text-slate-500 truncate">{node.subtitle}</div>
            {node.detail && (
              <div className="text-[10px] text-slate-700 truncate mt-0.5">{node.detail}</div>
            )}
          </div>
        ))}
      </div>
    </footer>
  );
}
