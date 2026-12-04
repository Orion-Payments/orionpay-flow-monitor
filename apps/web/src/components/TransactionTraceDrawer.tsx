'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, CircleSlash, RefreshCw, X, XCircle } from 'lucide-react';
import type { TransactionSummary, TransactionTrace } from '../types';

interface Props {
  open: boolean;
  apiBaseUrl: string;
  onClose: () => void;
  onHighlightNodes: (nodeIds: string[]) => void;
}

function formatSaoPaulo(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

function formatCurrency(val: number | null): string {
  if (val === null || val === undefined) return '-';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

export function TransactionTraceDrawer({ open, apiBaseUrl, onClose, onHighlightNodes }: Props) {
  const [transactions, setTransactions] = useState<TransactionSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [trace, setTrace] = useState<TransactionTrace | null>(null);
  const [loadingTrace, setLoadingTrace] = useState(false);

  const loadTransactions = async () => {
    setLoadingList(true);
    try {
      const res = await fetch(`${apiBaseUrl}/api/transactions?limit=20`);
      const data = (await res.json()) as { transactions?: TransactionSummary[] };
      setTransactions(data.transactions ?? []);
    } catch {
      setTransactions([]);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadTransactions();
    } else {
      onHighlightNodes([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleSelectTx = async (id: string) => {
    setSelectedId(id);
    setLoadingTrace(true);
    try {
      const res = await fetch(`${apiBaseUrl}/api/transactions/${encodeURIComponent(id)}/trace`);
      const data = (await res.json()) as TransactionTrace;
      setTrace(data);
      const activeNodes = data.steps.filter((s) => s.found).map((s) => s.nodeId);
      onHighlightNodes(activeNodes);
    } catch {
      setTrace(null);
      onHighlightNodes([]);
    } finally {
      setLoadingTrace(false);
    }
  };

  if (!open) return null;

  return (
    <aside className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white border-l border-slate-200 shadow-2xl flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Rastreio de Vendas (Últimas 20)</h2>
          <p className="text-xs text-slate-500">Clique em uma venda para iluminar o caminho no diagrama</p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void loadTransactions()}
            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-200"
            title="Atualizar lista"
          >
            <RefreshCw className={`w-4 h-4 ${loadingList ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-200"
            title="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
        {/* Transactions List */}
        <div className="p-3 space-y-2 max-h-[45%] overflow-y-auto">
          {transactions.length === 0 && !loadingList && (
            <div className="text-xs text-slate-500 text-center py-6">
              Nenhuma venda encontrada ou banco indisponível.
            </div>
          )}
          {transactions.map((tx) => {
            const approved = tx.status === 'APPROVED';
            const selected = selectedId === tx.id;
            return (
              <button
                key={tx.id}
                type="button"
                onClick={() => void handleSelectTx(tx.id)}
                className={`w-full text-left rounded-lg border p-2.5 transition ${
                  selected
                    ? 'border-indigo-500 bg-indigo-50/70'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      approved ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {approved ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                    {tx.status}
                  </span>
                  <span className="text-xs font-bold text-slate-900">{formatCurrency(tx.amount)}</span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-600">
                  <span>{tx.panMasked || 'Cartão N/D'} · NSU {tx.nsu || '-'}</span>
                  <span>{formatSaoPaulo(tx.createdAt)}</span>
                </div>
                {tx.refusalReason && (
                  <div className="mt-1 text-[11px] text-rose-700 font-medium truncate">
                    Motivo: {tx.refusalReason}
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Trace Timeline */}
        <div className="p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
            Linha do Tempo
          </h3>
          {loadingTrace && <div className="text-xs text-slate-500">Carregando rastreio...</div>}
          {!loadingTrace && !trace && (
            <div className="text-xs text-slate-500">Selecione uma venda acima para ver a linha do tempo.</div>
          )}
          {!loadingTrace && trace && (
            <ol className="relative border-l-2 border-slate-200 ml-2 space-y-4">
              {trace.steps.map((step) => (
                <li key={step.step} className="ml-4">
                  <span
                    className={`absolute -left-[9px] flex items-center justify-center w-4 h-4 rounded-full ring-4 ring-white ${
                      step.found ? 'bg-indigo-600 text-white' : 'bg-slate-300 text-slate-600'
                    }`}
                  >
                    {step.found ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <CircleSlash className="w-3 h-3" />
                    )}
                  </span>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-semibold ${step.found ? 'text-slate-900' : 'text-slate-400'}`}>
                      {step.step}. {step.title}
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                        step.found ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                  {step.timestamp && (
                    <div className="text-[10px] text-slate-500 mt-0.5">{formatSaoPaulo(step.timestamp)}</div>
                  )}
                  {step.found && Object.keys(step.details).length > 0 && (
                    <div className="mt-1 text-[11px] text-slate-600 bg-slate-50 rounded p-1.5 border border-slate-100">
                      {Object.entries(step.details)
                        .filter(([, v]) => v !== null && v !== undefined)
                        .map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2">
                            <span className="text-slate-500">{k}:</span>
                            <span className="font-mono text-slate-800 truncate">{String(v)}</span>
                          </div>
                        ))}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </aside>
  );
}
