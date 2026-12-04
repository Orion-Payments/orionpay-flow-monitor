'use client';

import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  CalendarClock,
  Clock,
  Cog,
  Cpu,
  Database,
  FileSpreadsheet,
  Globe,
  Inbox,
  Layers,
  Network,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Wallet,
} from 'lucide-react';
import type { FlowNodeData, NodeStatus } from '../types';

export interface ServiceFlowNodeData extends FlowNodeData, Record<string, unknown> {
  highlighted?: boolean;
}

export type ServiceFlowNode = Node<ServiceFlowNodeData, 'serviceNode'>;

const STATUS_STYLES: Record<
  NodeStatus,
  { border: string; bg: string; dot: string; badgeBg: string; badgeText: string }
> = {
  UP: {
    border: 'border-emerald-400',
    bg: 'bg-emerald-50/90',
    dot: 'bg-emerald-500',
    badgeBg: 'bg-emerald-100',
    badgeText: 'text-emerald-800',
  },
  DEGRADED: {
    border: 'border-amber-400',
    bg: 'bg-amber-50/95',
    dot: 'bg-amber-500',
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-800',
  },
  DOWN: {
    border: 'border-rose-400',
    bg: 'bg-rose-50/95',
    dot: 'bg-rose-500',
    badgeBg: 'bg-rose-100',
    badgeText: 'text-rose-800',
  },
  UNKNOWN: {
    border: 'border-slate-300',
    bg: 'bg-slate-100/95',
    dot: 'bg-slate-400',
    badgeBg: 'bg-slate-200',
    badgeText: 'text-slate-700',
  },
};

function getNodeIcon(id: string) {
  switch (id) {
    case 'softpos':
      return Smartphone;
    case 'merchant-service':
      return Server;
    case 'switch-adq':
      return Cpu;
    case 'softhsm':
      return ShieldCheck;
    case 'gateway-visa':
      return Network;
    case 'visanet':
      return Globe;
    case 'db-outbox':
      return Database;
    case 'outbox-relay':
      return Send;
    case 'rabbitmq':
      return Layers;
    case 'settlement-listener':
      return Inbox;
    case 'spring-batch':
      return CalendarClock;
    case 'payout-ledger':
      return Wallet;
    case 'interchange-visa':
      return FileSpreadsheet;
    default:
      return Server;
  }
}

export function ServiceNode({ data }: NodeProps<ServiceFlowNode>) {
  const style = STATUS_STYLES[data.status] || STATUS_STYLES.UNKNOWN;
  const Icon = getNodeIcon(data.id);

  return (
    <div
      className={`relative w-[210px] rounded-xl border-2 px-3 py-2.5 shadow-sm transition-all ${style.border} ${style.bg} ${
        data.highlighted ? 'ring-4 ring-indigo-500 shadow-lg shadow-indigo-200 scale-[1.03]' : ''
      } ${data.id === 'merchant-service' ? 'cursor-pointer hover:shadow-md' : ''}`}
    >
      {/* Connection handles on all 4 sides */}
      <Handle id="top-t" type="target" position={Position.Top} className="!bg-slate-400 !w-2 !h-2" />
      <Handle id="top-s" type="source" position={Position.Top} className="!bg-slate-400 !w-2 !h-2" />
      <Handle id="left-t" type="target" position={Position.Left} className="!bg-slate-400 !w-2 !h-2" />
      <Handle id="right-s" type="source" position={Position.Right} className="!bg-slate-400 !w-2 !h-2" />
      <Handle id="right-t" type="target" position={Position.Right} className="!bg-slate-400 !w-2 !h-2" />
      <Handle id="bottom-s" type="source" position={Position.Bottom} className="!bg-slate-400 !w-2 !h-2" />
      <Handle id="bottom-t" type="target" position={Position.Bottom} className="!bg-slate-400 !w-2 !h-2" />

      {/* Top row: Icon + Status Pill + Optional Badge */}
      <div className="flex items-center justify-between mb-1.5">
        <div className="p-1.5 rounded-lg bg-white/80 border border-slate-200/80 text-slate-700">
          <Icon className="w-4 h-4" />
        </div>
        <div className="flex items-center gap-1.5">
          {data.badge === 'clock' && (
            <span title="Agendado (Cron)" className="p-1 rounded-full bg-white/80 border border-slate-200 text-slate-600">
              <Clock className="w-3 h-3" />
            </span>
          )}
          {data.badge === 'gear' && (
            <span title="Consumidor" className="p-1 rounded-full bg-white/80 border border-slate-200 text-slate-600">
              <Cog className="w-3 h-3" />
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${style.badgeBg} ${style.badgeText}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
            {data.status}
          </span>
        </div>
      </div>

      {/* Title & Subtitle */}
      <div className="font-bold text-sm text-slate-900 leading-tight truncate">{data.label}</div>
      <div className="text-[11px] text-slate-500 truncate mb-2">{data.subtitle}</div>

      {/* Metrics */}
      <div className="space-y-1 border-t border-slate-200/70 pt-1.5">
        {data.metrics.map((m) => (
          <div key={m.label} className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-600 truncate">{m.label}</span>
            <span className="font-semibold text-slate-900 truncate max-w-[110px]" title={String(m.value)}>
              {m.value}
            </span>
          </div>
        ))}
      </div>

      {data.detail && (
        <div
          className="mt-1.5 text-[10px] font-medium text-slate-700 bg-white/70 rounded px-1.5 py-0.5 truncate"
          title={data.detail}
        >
          {data.detail}
        </div>
      )}
    </div>
  );
}
