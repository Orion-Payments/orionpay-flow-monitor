import type { NodeStatus } from './types.js';

export interface StatusEvaluation {
  status: NodeStatus;
  detail?: string;
}

export function evaluateSoftposStatus(salesLast15m: number, dbUp: boolean): StatusEvaluation {
  if (!dbUp || salesLast15m <= 0) {
    return {
      status: 'UNKNOWN',
      detail: dbUp ? 'Nenhuma venda nos últimos 15 min' : 'Banco indisponível',
    };
  }
  return { status: 'UP' };
}

export function evaluateMerchantStatus(httpOk: boolean, statusCode?: number, error?: string): StatusEvaluation {
  if (httpOk) {
    return { status: 'UP', detail: statusCode ? `HTTP ${statusCode}` : undefined };
  }
  return { status: 'DOWN', detail: error || 'Sem resposta HTTP' };
}

export function evaluateTcpServiceStatus(tcpOk: boolean, error?: string): StatusEvaluation {
  if (tcpOk) return { status: 'UP' };
  return { status: 'DOWN', detail: error || 'Porta inacessível' };
}

// port15001Ok = null: porta não sondada (o hsm_simulator.py atende uma conexão por vez; sondar disputa a vaga com o switch).
export function evaluateSoftHsmStatus(port8000Ok: boolean, port15001Ok: boolean | null): StatusEvaluation {
  if (port15001Ok === null) {
    return port8000Ok ? { status: 'UP' } : { status: 'DOWN', detail: 'Porta 8000 fora' };
  }
  if (port8000Ok && port15001Ok) {
    return { status: 'UP' };
  }
  if (port8000Ok && !port15001Ok) {
    return { status: 'DEGRADED', detail: 'Porta 15001 fora (sem tradução de PIN)' };
  }
  if (!port8000Ok && port15001Ok) {
    return { status: 'DEGRADED', detail: 'Porta 8000 fora (sem MAC/PIN no simulador)' };
  }
  return { status: 'DOWN', detail: 'Portas 8000 e 15001 fora' };
}

export function evaluateGatewayVisaStatus(switchStatus: NodeStatus, visanetStatus: NodeStatus): StatusEvaluation {
  if (switchStatus === 'UP' && visanetStatus === 'UP') {
    return { status: 'UP' };
  }
  const downParts: string[] = [];
  if (switchStatus !== 'UP') downParts.push('Switch');
  if (visanetStatus !== 'UP') downParts.push('VisaNet');
  return { status: 'DOWN', detail: `Indisponível (${downParts.join(' e ')} fora)` };
}

export function evaluateOutboxRelayStatus(params: {
  dbUp: boolean;
  merchantUp: boolean;
  failedLast24h: number;
  oldestPendingAgeSec: number | null;
}): StatusEvaluation {
  if (!params.dbUp || !params.merchantUp) {
    const missing = [!params.dbUp && 'DB', !params.merchantUp && 'Merchant'].filter(Boolean).join(' e ');
    return { status: 'DOWN', detail: `${missing} fora` };
  }
  if (params.failedLast24h > 0) {
    return { status: 'DOWN', detail: `${params.failedLast24h} FAILED nas últimas 24h` };
  }
  if (params.oldestPendingAgeSec !== null && params.oldestPendingAgeSec > 300) {
    return { status: 'DOWN', detail: `PENDING há ${Math.round(params.oldestPendingAgeSec)}s (> 5 min)` };
  }
  if (params.oldestPendingAgeSec !== null && params.oldestPendingAgeSec > 30) {
    return { status: 'DEGRADED', detail: `PENDING há ${Math.round(params.oldestPendingAgeSec)}s (> 30 s)` };
  }
  return { status: 'UP' };
}

/** Mensagens entregues e ainda não confirmadas a partir das quais o consumidor é considerado atrasado.
 * Na Black Friday de teste (04/12) o pico chegou a 201 com a latência saltando para ~800 ms. */
export const LISTENER_UNACKED_LAG_THRESHOLD = 100;

export function evaluateSettlementListenerStatus(params: {
  rabbitUp: boolean;
  consumers: number;
  dlqMessages: number;
  queueGrowing: boolean;
  unacked: number;
}): StatusEvaluation {
  if (!params.rabbitUp) {
    return { status: 'DOWN', detail: 'RabbitMQ fora' };
  }
  if (params.consumers < 1) {
    return { status: 'DOWN', detail: 'Nenhum consumidor na fila' };
  }
  if (params.dlqMessages > 0) {
    return { status: 'DEGRADED', detail: `DLQ com ${params.dlqMessages} mensagem(ns)` };
  }
  if (params.queueGrowing) {
    return { status: 'DEGRADED', detail: 'Fila crescendo' };
  }
  if (params.unacked >= LISTENER_UNACKED_LAG_THRESHOLD) {
    return { status: 'DEGRADED', detail: `Consumidor atrasado: ${params.unacked} não confirmadas` };
  }
  return { status: 'UP' };
}

// O settlement-service não sobe servidor web (só scheduler), então não há porta para sondar.
// O status vem das execuções do settlementJob (cron a cada minuto).
export function evaluateSpringBatchStatus(params: {
  dbUp: boolean;
  lastJobStatus: string | null;
  lastJobAgeSec: number | null;
}): StatusEvaluation {
  if (!params.dbUp) {
    return { status: 'DOWN', detail: 'Banco fora' };
  }
  if (params.lastJobStatus === 'FAILED') {
    return { status: 'DOWN', detail: 'settlementJob FAILED' };
  }
  if (params.lastJobAgeSec === null || params.lastJobAgeSec > 300) {
    return {
      status: 'DEGRADED',
      detail:
        params.lastJobAgeSec === null
          ? 'Sem execução registrada'
          : `Última execução há ${Math.round(params.lastJobAgeSec / 60)} min`,
    };
  }
  return { status: 'UP' };
}

/**
 * Payout & Ledger (ADR 0002 do merchant-service): o payout não paga pela agenda; o stuckWithdrawalJob resolve
 * saques do merchant-service presos por timeout do banco. Saque ainda preso há 30+ min = o job não está resolvendo.
 */
export function evaluatePayoutLedgerStatus(params: {
  dbUp: boolean;
  lastJobStatus: string | null;
  lastJobAgeSec: number | null;
  stuckWithdrawals: number;
}): StatusEvaluation {
  if (!params.dbUp) {
    return { status: 'DOWN', detail: 'Banco fora' };
  }
  if (params.lastJobStatus === 'FAILED') {
    return { status: 'DOWN', detail: 'stuckWithdrawalJob FAILED' };
  }
  if (params.stuckWithdrawals > 0) {
    return {
      status: 'DEGRADED',
      detail: `${params.stuckWithdrawals} saque(s) preso(s) há mais de 30 min`,
    };
  }
  if (params.lastJobAgeSec === null || params.lastJobAgeSec > 300) {
    return {
      status: 'DEGRADED',
      detail:
        params.lastJobAgeSec === null
          ? 'Sem execução registrada'
          : `Última execução há ${Math.round(params.lastJobAgeSec / 60)} min`,
    };
  }
  return { status: 'UP' };
}

export function evaluateInterchangeVisaStatus(params: {
  tcpOk: boolean;
  lastOutgoingJobStatus: string | null;
  isPastCutoff22h: boolean;
  todayClearingFileExists: boolean;
}): StatusEvaluation {
  if (!params.tcpOk) {
    return { status: 'DOWN', detail: 'Porta 8097 fora' };
  }
  if (params.lastOutgoingJobStatus === 'FAILED') {
    return { status: 'DOWN', detail: 'visaOutgoingClearingJob FAILED' };
  }
  if (params.isPastCutoff22h && !params.todayClearingFileExists) {
    return { status: 'DEGRADED', detail: 'Após 22h sem arquivo Base II de hoje' };
  }
  return { status: 'UP' };
}

export function evaluateTelemetryHubStatus(params: {
  tcpOk: boolean;
  rabbitUp: boolean;
  consumers: number;
}): StatusEvaluation {
  if (!params.tcpOk) {
    return { status: 'DOWN', detail: 'Porta 8081 fora' };
  }
  if (params.rabbitUp && params.consumers < 1) {
    return {
      status: 'DEGRADED',
      detail: 'Porta 8081 ativa, mas telemetry.hub.queue sem consumidor (pode ser evolution-api)',
    };
  }
  if (!params.rabbitUp) {
    return { status: 'DEGRADED', detail: 'Porta 8081 ativa (RabbitMQ indisponível)' };
  }
  return { status: 'UP', detail: `${params.consumers} consumidor(es)` };
}
