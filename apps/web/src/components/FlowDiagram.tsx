'use client';

import { useMemo } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { FlowEdgeData, FlowNodeData } from '../types';
import { PhaseBandNode } from './PhaseBandNode';
import { ServiceNode } from './ServiceNode';

interface Props {
  nodesData: FlowNodeData[];
  edgesData: FlowEdgeData[];
  highlightedNodeIds: string[];
  onNodeClick: (nodeId: string) => void;
}

const NODE_POSITIONS: Record<string, { x: number; y: number }> = {
  // Phase 1 (SoftHSM above Switch)
  softhsm: { x: 520, y: 24 },
  softpos: { x: 30, y: 190 },
  'merchant-service': { x: 275, y: 190 },
  'switch-adq': { x: 520, y: 190 },
  'gateway-visa': { x: 765, y: 190 },
  visanet: { x: 1010, y: 190 },

  // Phase 2
  'db-outbox': { x: 275, y: 425 },
  'outbox-relay': { x: 520, y: 425 },
  rabbitmq: { x: 765, y: 425 },
  'settlement-listener': { x: 1010, y: 425 },

  // Phase 3
  'spring-batch': { x: 275, y: 665 },
  'payout-ledger': { x: 620, y: 665 },
  'interchange-visa': { x: 1010, y: 665 },
};

const EDGE_HANDLES: Record<string, { sourceHandle: string; targetHandle: string }> = {
  'e-softpos-merchant': { sourceHandle: 'right-s', targetHandle: 'left-t' },
  'e-merchant-switch': { sourceHandle: 'right-s', targetHandle: 'left-t' },
  'e-switch-softhsm': { sourceHandle: 'top-s', targetHandle: 'bottom-t' },
  'e-switch-gateway': { sourceHandle: 'right-s', targetHandle: 'left-t' },
  'e-gateway-visanet': { sourceHandle: 'right-s', targetHandle: 'left-t' },

  'e-merchant-db': { sourceHandle: 'bottom-s', targetHandle: 'top-t' },
  'e-db-relay': { sourceHandle: 'right-s', targetHandle: 'left-t' },
  'e-relay-rabbit': { sourceHandle: 'right-s', targetHandle: 'left-t' },
  'e-rabbit-listener': { sourceHandle: 'right-s', targetHandle: 'left-t' },
  'e-listener-db': { sourceHandle: 'bottom-s', targetHandle: 'bottom-t' },

  'e-db-batch': { sourceHandle: 'bottom-s', targetHandle: 'top-t' },
  'e-batch-payout': { sourceHandle: 'right-s', targetHandle: 'left-t' },
  'e-switch-interchange': { sourceHandle: 'bottom-s', targetHandle: 'top-t' },
  'e-interchange-visanet': { sourceHandle: 'top-s', targetHandle: 'bottom-t' },
};

const nodeTypes = {
  serviceNode: ServiceNode,
  phaseBand: PhaseBandNode,
};

export function FlowDiagram({ nodesData, edgesData, highlightedNodeIds, onNodeClick }: Props) {
  const nodes: Node[] = useMemo(() => {
    const bands: Node[] = [
      {
        id: 'band-1',
        type: 'phaseBand',
        position: { x: 0, y: 0 },
        zIndex: -1,
        selectable: false,
        draggable: false,
        data: {
          title: 'Fase 1 · Autorização (síncrona)',
          width: 1255,
          height: 365,
          showBottomDivider: true,
        },
      },
      {
        id: 'band-2',
        type: 'phaseBand',
        position: { x: 0, y: 375 },
        zIndex: -1,
        selectable: false,
        draggable: false,
        data: {
          title: 'Fase 2 · Mensageria (assíncrona)',
          width: 1255,
          height: 235,
          showBottomDivider: true,
        },
      },
      {
        id: 'band-3',
        type: 'phaseBand',
        position: { x: 0, y: 620 },
        zIndex: -1,
        selectable: false,
        draggable: false,
        data: {
          title: 'Fase 3 · Liquidação (cold path)',
          width: 1255,
          height: 235,
          showBottomDivider: false,
        },
      },
    ];

    const serviceNodes: Node[] = nodesData.map((n) => ({
      id: n.id,
      type: 'serviceNode',
      position: NODE_POSITIONS[n.id] ?? { x: 0, y: 0 },
      draggable: false,
      data: {
        ...n,
        highlighted: highlightedNodeIds.includes(n.id),
      },
    }));

    return [...bands, ...serviceNodes];
  }, [nodesData, highlightedNodeIds]);

  const edges: Edge[] = useMemo(() => {
    return edgesData.map((e) => {
      const handles = EDGE_HANDLES[e.id];
      const stroke = e.isDown ? '#e11d48' : e.animated ? '#4f46e5' : '#64748b';

      return {
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: handles?.sourceHandle,
        targetHandle: handles?.targetHandle,
        type: e.id === 'e-listener-db' ? 'smoothstep' : 'default',
        animated: e.animated && !e.isDown,
        label: e.label,
        labelStyle: { fontSize: 10, fontWeight: 600, fill: '#334155' },
        labelBgStyle: { fill: '#f8fafc', fillOpacity: 0.9 },
        style: {
          stroke,
          strokeWidth: e.isDown || e.animated ? 2.5 : 1.75,
          ...(e.dashed && !e.animated ? { strokeDasharray: '6 4' } : {}),
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
        },
        ...(e.bidirectional
          ? {
              markerStart: {
                type: MarkerType.ArrowClosed,
                color: stroke,
              },
            }
          : {}),
      };
    });
  }, [edgesData]);

  return (
    <div className="w-full h-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.08 }}
        minZoom={0.4}
        maxZoom={1.5}
        nodesDraggable={false}
        nodesConnectable={false}
        onNodeClick={(_evt, node) => {
          if (node.type === 'serviceNode') {
            onNodeClick(node.id);
          }
        }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="#cbd5e1" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
