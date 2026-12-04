'use client';

import { useEffect, useState } from 'react';
import { Activity, ListOrdered, Wifi, WifiOff } from 'lucide-react';
import { FlowDiagram } from '../components/FlowDiagram';
import { SupportFooter } from '../components/SupportFooter';
import { TransactionTraceDrawer } from '../components/TransactionTraceDrawer';
import type { Snapshot } from '../types';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

function formatSaoPauloTimestamp(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

export default function HomePage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [highlightedNodeIds, setHighlightedNodeIds] = useState<string[]>([]);

  useEffect(() => {
    let active = true;

    // Initial fetch for immediate render
    fetch(`${API_BASE_URL}/api/snapshot`)
      .then((res) => res.json())
      .then((data: Snapshot) => {
        if (active && data?.nodes) setSnapshot(data);
      })
      .catch(() => {});

    // Live SSE stream
    const es = new EventSource(`${API_BASE_URL}/api/stream`);
    es.onopen = () => {
      if (active) setConnected(true);
    };
    es.onerror = () => {
      if (active) setConnected(false);
    };
    es.addEventListener('snapshot', (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data) as Snapshot;
        if (active) {
          setSnapshot(parsed);
          setConnected(true);
        }
      } catch {
        // Ignore malformed frame
      }
    });

    return () => {
      active = false;
      es.close();
    };
  }, []);

  const handleNodeClick = (nodeId: string) => {
    if (nodeId === 'merchant-service') {
      setDrawerOpen(true);
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-50">
      {/* Top Bar */}
      <header className="flex items-center justify-between px-4 py-2.5 bg-white border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-indigo-600 text-white">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900 leading-tight">
              OrionPay Flow Monitor
            </h1>
            <p className="text-[11px] text-slate-500">
              Arquitetura ao vivo · Somente leitura · Horário de São Paulo
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
          >
            <ListOrdered className="w-4 h-4 text-indigo-600" />
            Rastrear Vendas
          </button>

          <div className="text-right hidden sm:block">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Última coleta
            </div>
            <div className="text-xs font-mono text-slate-700">
              {formatSaoPauloTimestamp(snapshot?.collectedAt)}
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
              connected
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-rose-100 text-rose-800'
            }`}
          >
            {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {connected ? 'SSE Ao Vivo' : 'Desconectado'}
          </span>
        </div>
      </header>

      {/* Main Diagram */}
      <main className="flex-1 min-h-0 relative">
        {snapshot ? (
          <FlowDiagram
            nodesData={snapshot.nodes}
            edgesData={snapshot.edges}
            highlightedNodeIds={highlightedNodeIds}
            onNodeClick={handleNodeClick}
          />
        ) : (
          <div className="flex items-center justify-center h-full text-sm text-slate-500">
            Conectando ao backend ({API_BASE_URL})...
          </div>
        )}
      </main>

      {/* Support Services Footer */}
      {snapshot && <SupportFooter nodes={snapshot.supportNodes} />}

      {/* Transaction Trace Drawer */}
      <TransactionTraceDrawer
        open={drawerOpen}
        apiBaseUrl={API_BASE_URL}
        onClose={() => setDrawerOpen(false)}
        onHighlightNodes={setHighlightedNodeIds}
      />
    </div>
  );
}
