import type { PgMainData } from './collectors/pgMainCollector.js';
import type { PgVisanetData } from './collectors/pgVisanetCollector.js';
import type { RabbitData } from './collectors/rabbitCollector.js';
import type { RedisData } from './collectors/redisCollector.js';
import type { InterchangeFilesData } from './collectors/interchangeFilesCollector.js';
import { isPastSaoPauloCutoff22h } from './collectors/interchangeFilesCollector.js';
import {
  evaluateGatewayVisaStatus,
  evaluateInterchangeVisaStatus,
  evaluateMerchantStatus,
  evaluateOutboxRelayStatus,
  evaluatePayoutLedgerStatus,
  evaluateSettlementListenerStatus,
  evaluateSoftHsmStatus,
  evaluateSoftposStatus,
  evaluateSpringBatchStatus,
  evaluateTcpServiceStatus,
  evaluateTelemetryHubStatus,
} from './statusRules.js';
import type { FlowEdge, FlowNode, NodeStatus, ProbeResult, Snapshot, SupportNode } from './types.js';

export interface TrafficCounters {
  merchantTx15m: number;
  switchTx15m: number;
  visanetMsgs15m: number;
  outboxProcessed: number;
  settlementEntriesTotal: number;
  settlementReadyPrev: number;
  settledTodayCount: number;
  ledgerCount1h: number;
  latestOutboxFileName: string | null;
  latestOutboxFileTime: string | null;
}

export interface CollectedInputs {
  checkedAt: string;
  merchantProbe: ProbeResult;
  switchProbe: ProbeResult;
  softhsm8000Probe: ProbeResult;
  softhsm15001Probe: ProbeResult;
  visanetProbe: ProbeResult;
  settlementProbe: ProbeResult;
  interchangeProbe: ProbeResult;
  reconciliationProbe: ProbeResult;
  telemetryHubProbe: ProbeResult;
  analyticsBatchProbe: ProbeResult;
  visanetAdminProbe: ProbeResult;
  merchantManagerProbe: ProbeResult;
  pgMain: PgMainData;
  pgVisanet: PgVisanetData;
  rabbit: RabbitData;
  redis: RedisData;
  interchangeFiles: InterchangeFilesData;
}


function fmtAge(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '-';
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  return `${(sec / 3600).toFixed(1)}h`;
}

function fmtSaoPauloTime(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtBrl(amount: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function buildSnapshot(
  inputs: CollectedInputs,
  prevCounters: TrafficCounters | null
): { snapshot: Snapshot; counters: TrafficCounters } {
  const { checkedAt, pgMain, pgVisanet, rabbit, redis, interchangeFiles } = inputs;

  // --- Evaluate Phase 1 ---
  const softposEval = evaluateSoftposStatus(pgMain.merchantTx15m.total, pgMain.dbUp);
  const merchantEval = evaluateMerchantStatus(
    inputs.merchantProbe.ok,
    inputs.merchantProbe.statusCode,
    inputs.merchantProbe.error
  );
  const switchEval = evaluateTcpServiceStatus(inputs.switchProbe.ok, inputs.switchProbe.error);
  const softhsmEval = evaluateSoftHsmStatus(
    inputs.softhsm8000Probe.ok,
    inputs.softhsm15001Probe.skipped ? null : inputs.softhsm15001Probe.ok
  );
  const visanetEval = evaluateTcpServiceStatus(inputs.visanetProbe.ok, inputs.visanetProbe.error);
  const gatewayVisaEval = evaluateGatewayVisaStatus(switchEval.status, visanetEval.status);

  // --- Evaluate Phase 2 ---
  const dbEval = evaluateTcpServiceStatus(pgMain.dbUp, pgMain.dbError);
  const outboxRelayEval = evaluateOutboxRelayStatus({
    dbUp: pgMain.dbUp,
    merchantUp: merchantEval.status === 'UP',
    failedLast24h: pgMain.outbox.failedLast24h,
    oldestPendingAgeSec: pgMain.outbox.oldestPendingAgeSec,
  });
  const rabbitEval = evaluateTcpServiceStatus(rabbit.up, rabbit.error);

  const settlementReady = rabbit.settlementQueue?.messagesReady ?? 0;
  const settlementUnacked = rabbit.settlementQueue?.messagesUnacked ?? 0;
  const settlementConsumers = rabbit.settlementQueue?.consumers ?? 0;
  const settlementDeliverRate = rabbit.settlementQueue?.deliverRatePerSec ?? 0;
  const dlqMessages = rabbit.settlementDlq?.messagesTotal ?? 0;
  const queueGrowing =
    prevCounters !== null && settlementReady > prevCounters.settlementReadyPrev && settlementReady > 0;

  const settlementListenerEval = evaluateSettlementListenerStatus({
    rabbitUp: rabbit.up,
    consumers: settlementConsumers,
    dlqMessages,
    queueGrowing,
    unacked: settlementUnacked,
  });

  // --- Evaluate Phase 3 ---
  const settlementJob = pgMain.coreBatchJobs['settlementJob'];
  const springBatchEval = evaluateSpringBatchStatus({
    dbUp: pgMain.dbUp,
    lastJobStatus: settlementJob?.status ?? null,
    lastJobAgeSec: settlementJob?.ageSec ?? null,
  });

  const payoutJob = pgMain.coreBatchJobs['stuckWithdrawalJob'];
  const payoutLedgerEval = evaluatePayoutLedgerStatus({
    dbUp: pgMain.dbUp,
    lastJobStatus: payoutJob?.status ?? null,
    lastJobAgeSec: payoutJob?.ageSec ?? null,
    stuckWithdrawals: pgMain.stuckWithdrawals ?? 0,
  });

  const outgoingClearingJob = pgMain.interchangeBatchJobs['visaOutgoingClearingJob'];
  const interchangeEval = evaluateInterchangeVisaStatus({
    tcpOk: inputs.interchangeProbe.ok,
    lastOutgoingJobStatus: outgoingClearingJob?.status ?? null,
    isPastCutoff22h: isPastSaoPauloCutoff22h(new Date(checkedAt)),
    todayClearingFileExists: interchangeFiles.todayClearingFileExists,
  });

  // --- Metrics formatting ---
  const approvalPct =
    pgMain.merchantTx15m.total > 0
      ? `${Math.round((pgMain.merchantTx15m.approved / pgMain.merchantTx15m.total) * 100)}%`
      : '-';

  const top4Codes = pgMain.switchTx15m.byResponseCode
    .slice(0, 4)
    .map((c) => `${c.code}:${c.count}`)
    .join(' ');

  const totalSettlementEntries = pgMain.settlementEntries.byStatus.reduce(
    (acc, s) => acc + s.count,
    0
  );

  const ledgerCount1h = pgMain.ledger1h.reduce((acc, l) => acc + l.count, 0);
  const payoutsSummary =
    pgMain.payoutsByStatus.length > 0
      ? pgMain.payoutsByStatus.map((p) => `${p.status}:${p.count}`).join(' ')
      : '-';

  const lastClearingText = interchangeFiles.latestOutboxFile
    ? `${interchangeFiles.latestOutboxFile.name} (${fmtBytes(interchangeFiles.latestOutboxFile.sizeBytes)}, ${fmtSaoPauloTime(interchangeFiles.latestOutboxFile.modifiedAt)})`
    : 'nenhum';

  const nodes: FlowNode[] = [
    // Phase 1
    {
      id: 'softpos',
      label: 'SoftPOS',
      subtitle: 'orionpay-merchant-softpos',
      phase: 1,
      status: softposEval.status,
      detail: softposEval.detail,
      metrics: [
        { label: 'Vendas (15m)', value: pgMain.merchantTx15m.total },
        { label: 'Aprovadas (15m)', value: pgMain.merchantTx15m.approved },
      ],
      checkedAt,
    },
    {
      id: 'merchant-service',
      label: 'Merchant Service',
      subtitle: 'API REST lojista (:8085)',
      phase: 1,
      status: merchantEval.status,
      detail: merchantEval.detail,
      metrics: [
        { label: 'Vendas/min', value: pgMain.merchantTx1m },
        { label: 'Aprovação (15m)', value: approvalPct },
      ],
      checkedAt,
    },
    {
      id: 'switch-adq',
      label: 'Switch Adq (C++)',
      subtitle: 'orionpay-switch-adq (:50051)',
      phase: 1,
      status: switchEval.status,
      detail: switchEval.detail,
      metrics: [
        { label: 'Tx/min', value: pgMain.switchTx1m },
        { label: 'Última tx', value: fmtSaoPauloTime(pgMain.switchTx15m.lastTxAt) },
      ],
      checkedAt,
    },
    {
      id: 'softhsm',
      label: 'SoftHSM',
      subtitle: 'orionpay_softhsm & hsm_sim',
      phase: 1,
      status: softhsmEval.status,
      detail: softhsmEval.detail,
      metrics: [
        { label: 'Porta 8000 (HSM)', value: inputs.softhsm8000Probe.ok ? 'UP' : 'DOWN' },
        {
          label: 'Porta 15001 (PIN)',
          value: inputs.softhsm15001Probe.skipped ? 'não sondada' : inputs.softhsm15001Probe.ok ? 'UP' : 'DOWN',
        },
      ],
      checkedAt,
    },
    {
      id: 'gateway-visa',
      label: 'Gateway Visa',
      subtitle: 'visanet_client (ISO 8583)',
      phase: 1,
      status: gatewayVisaEval.status,
      detail: gatewayVisaEval.detail,
      metrics: [
        { label: 'Códigos (15m)', value: top4Codes || '-' },
      ],
      checkedAt,
    },
    {
      id: 'visanet',
      label: 'VisaNet',
      subtitle: 'gateway-visa (:8889)',
      phase: 1,
      status: visanetEval.status,
      detail: visanetEval.detail,
      metrics: [
        { label: 'Msgs/min', value: pgVisanet.totalMessages1m },
        { label: 'Msgs (15m)', value: pgVisanet.totalMessages15m },
      ],
      checkedAt,
    },

    // Phase 2
    {
      id: 'db-outbox',
      label: 'DB & Outbox',
      subtitle: 'Postgres orion_payments (:5432)',
      phase: 2,
      status: dbEval.status,
      detail: dbEval.detail,
      metrics: [
        { label: 'PENDING', value: pgMain.outbox.pending },
        { label: 'FAILED', value: pgMain.outbox.failed },
        { label: 'Mais antigo', value: fmtAge(pgMain.outbox.oldestPendingAgeSec) },
      ],
      checkedAt,
    },
    {
      id: 'outbox-relay',
      label: 'Outbox Relay',
      subtitle: '@Scheduled(500ms) · merchant',
      phase: 2,
      status: outboxRelayEval.status,
      detail: outboxRelayEval.detail,
      metrics: [
        { label: 'PROCESSED/min', value: pgMain.outbox.processedLast1m },
        { label: 'Total PROCESSED', value: pgMain.outbox.processed },
      ],
      checkedAt,
    },
    {
      id: 'rabbitmq',
      label: 'RabbitMQ',
      subtitle: 'Management API (:15672)',
      phase: 2,
      status: rabbitEval.status,
      detail: rabbitEval.detail,
      metrics: [
        { label: 'Prontas', value: settlementReady },
        { label: 'Unacked', value: settlementUnacked },
        { label: 'DLQ', value: dlqMessages },
      ],
      checkedAt,
    },
    {
      id: 'settlement-listener',
      label: 'Settlement Listener',
      subtitle: '@RabbitListener · merchant',
      phase: 2,
      status: settlementListenerEval.status,
      detail: settlementListenerEval.detail,
      badge: 'gear',
      metrics: [
        { label: 'Consumidores', value: settlementConsumers },
        { label: 'Entrega/s', value: settlementDeliverRate.toFixed(1) },
        { label: 'Parcelas agenda', value: totalSettlementEntries },
      ],
      checkedAt,
    },

    // Phase 3
    {
      id: 'spring-batch',
      label: 'Spring Batch',
      subtitle: 'settlementJob · scheduler (sem HTTP)',
      phase: 3,
      status: springBatchEval.status,
      detail: springBatchEval.detail,
      badge: 'clock',
      metrics: [
        { label: 'Última exec.', value: fmtSaoPauloTime(settlementJob?.startTime ?? null) },
        { label: 'Status / Dur.', value: settlementJob ? `${settlementJob.status} (${fmtAge(settlementJob.durationSec)})` : '-' },
        { label: 'Pagas', value: pgMain.settlementEntries.settledTodayCount },
      ],
      checkedAt,
    },
    {
      id: 'payout-ledger',
      label: 'Payout & Ledger',
      subtitle: 'stuckWithdrawalJob · saques presos',
      phase: 3,
      status: payoutLedgerEval.status,
      detail: payoutLedgerEval.detail,
      badge: 'clock',
      metrics: [
        { label: 'Lançamentos/h', value: ledgerCount1h },
        { label: 'Payouts', value: payoutsSummary },
      ],
      checkedAt,
    },
    {
      id: 'interchange-visa',
      label: 'Interchange Visa (TC50)',
      subtitle: 'orionpay-incoming-visa (:8097)',
      phase: 3,
      status: interchangeEval.status,
      detail: interchangeEval.detail,
      badge: 'clock',
      metrics: [
        { label: 'Último Base II', value: lastClearingText },
        { label: 'Inbox / TC50', value: `${interchangeFiles.inboxCount} arq. / ${pgMain.latestVisaFileControl?.statusName ?? '-'}` },
        { label: 'Próx. Base II', value: `${pgMain.nextBase2Volume.count} (${fmtBrl(pgMain.nextBase2Volume.amount)})` },
      ],
      checkedAt,
    },
  ];

  const statusById = new Map<string, NodeStatus>(nodes.map((n) => [n.id, n.status]));

  // --- Traffic delta calculations for edge animations ---
  const currentCounters: TrafficCounters = {
    merchantTx15m: pgMain.merchantTx15m.total,
    switchTx15m: pgMain.switchTx15m.total,
    visanetMsgs15m: pgVisanet.totalMessages15m,
    outboxProcessed: pgMain.outbox.processed,
    settlementEntriesTotal: totalSettlementEntries,
    settlementReadyPrev: settlementReady,
    settledTodayCount: pgMain.settlementEntries.settledTodayCount,
    ledgerCount1h,
    latestOutboxFileName: interchangeFiles.latestOutboxFile?.name ?? null,
    latestOutboxFileTime: interchangeFiles.latestOutboxFile?.modifiedAt ?? null,
  };

  const inc = (curr: number, prev: number | undefined) => prev !== undefined && curr > prev;
  const merchantFlowUp = inc(currentCounters.merchantTx15m, prevCounters?.merchantTx15m);
  const switchFlowUp = inc(currentCounters.switchTx15m, prevCounters?.switchTx15m);
  const visanetFlowUp = inc(currentCounters.visanetMsgs15m, prevCounters?.visanetMsgs15m);
  const outboxFlowUp = inc(currentCounters.outboxProcessed, prevCounters?.outboxProcessed);
  const settlementFlowUp = inc(
    currentCounters.settlementEntriesTotal,
    prevCounters?.settlementEntriesTotal
  );
  const batchFlowUp = inc(currentCounters.settledTodayCount, prevCounters?.settledTodayCount);
  const ledgerFlowUp = inc(currentCounters.ledgerCount1h, prevCounters?.ledgerCount1h);
  const base2FlowUp =
    prevCounters !== null &&
    (currentCounters.latestOutboxFileName !== prevCounters.latestOutboxFileName ||
      currentCounters.latestOutboxFileTime !== prevCounters.latestOutboxFileTime);

  const edge = (
    id: string,
    source: string,
    target: string,
    animated: boolean,
    opts?: { label?: string; dashed?: boolean; bidirectional?: boolean }
  ): FlowEdge => ({
    id,
    source,
    target,
    animated,
    isDown: statusById.get(target) === 'DOWN',
    ...(opts?.label ? { label: opts.label } : {}),
    ...(opts?.dashed ? { dashed: true } : {}),
    ...(opts?.bidirectional ? { bidirectional: true } : {}),
  });

  const edges: FlowEdge[] = [
    // Phase 1
    edge('e-softpos-merchant', 'softpos', 'merchant-service', merchantFlowUp),
    edge('e-merchant-switch', 'merchant-service', 'switch-adq', merchantFlowUp || switchFlowUp),
    edge('e-switch-softhsm', 'switch-adq', 'softhsm', switchFlowUp, { bidirectional: true }),
    edge('e-switch-gateway', 'switch-adq', 'gateway-visa', switchFlowUp),
    edge('e-gateway-visanet', 'gateway-visa', 'visanet', visanetFlowUp),

    // Phase 2
    edge('e-merchant-db', 'merchant-service', 'db-outbox', merchantFlowUp),
    edge('e-db-relay', 'db-outbox', 'outbox-relay', outboxFlowUp),
    edge('e-relay-rabbit', 'outbox-relay', 'rabbitmq', outboxFlowUp),
    edge('e-rabbit-listener', 'rabbitmq', 'settlement-listener', settlementFlowUp),
    edge('e-listener-db', 'settlement-listener', 'db-outbox', settlementFlowUp, { dashed: true }),

    // Phase 3
    edge('e-db-batch', 'db-outbox', 'spring-batch', batchFlowUp, {
      dashed: true,
      label: 'Leitura Paginada / Partition Pruning',
    }),
    edge('e-batch-payout', 'spring-batch', 'payout-ledger', ledgerFlowUp || batchFlowUp, {
      label: 'Crédito / Débito (Double-Entry)',
    }),
    edge('e-switch-interchange', 'switch-adq', 'interchange-visa', switchFlowUp, {
      dashed: true,
      label: 'Aprovadas (00) até o corte 22h',
    }),
    edge('e-interchange-visanet', 'interchange-visa', 'visanet', base2FlowUp, {
      label: 'Envio TC50 (Base II)',
    }),
  ];

  // --- Support footer nodes ---
  const telemetryEval = evaluateTelemetryHubStatus({
    tcpOk: inputs.telemetryHubProbe.ok,
    rabbitUp: rabbit.up,
    consumers: rabbit.telemetryHubQueue?.consumers ?? 0,
  });

  const supportNodes: SupportNode[] = [
    {
      id: 'reconciliation',
      label: 'orionpay-merchant-reconciliation',
      subtitle: 'TCP :8086 · liquidation.queue',
      status: inputs.reconciliationProbe.ok ? 'UP' : 'DOWN',
      detail: inputs.reconciliationProbe.ok
        ? `Fila: ${rabbit.liquidationQueue?.consumers ?? 0} cons.`
        : inputs.reconciliationProbe.error,
      checkedAt,
    },
    {
      id: 'telemetry-hub',
      label: 'orionpay-telemetry-hub',
      subtitle: 'TCP :8081 · telemetry.hub.queue',
      status: telemetryEval.status,
      detail: telemetryEval.detail,
      checkedAt,
    },
    {
      id: 'analytics-batch',
      label: 'orionpay-analytics-batch',
      subtitle: 'TCP :8099',
      status: inputs.analyticsBatchProbe.ok ? 'UP' : 'DOWN',
      detail: inputs.analyticsBatchProbe.ok ? 'Online' : inputs.analyticsBatchProbe.error,
      checkedAt,
    },
    {
      id: 'visanet-admin',
      label: 'visanet-admin-backend',
      subtitle: 'TCP :8883',
      status: inputs.visanetAdminProbe.ok ? 'UP' : 'DOWN',
      detail: inputs.visanetAdminProbe.ok ? 'Online' : inputs.visanetAdminProbe.error,
      checkedAt,
    },
    {
      id: 'redis',
      label: 'Redis',
      subtitle: 'PING · idempotência',
      status: redis.up ? 'UP' : 'DOWN',
      detail: redis.up ? `${redis.idempotencyKeysCount} chave(s) idempotency*` : redis.error,
      checkedAt,
    },
    {
      id: 'merchant-manager',
      label: 'orionpay-merchant-manager',
      subtitle: 'HTTP :3000',
      status: inputs.merchantManagerProbe.ok ? 'UP' : 'DOWN',
      detail: inputs.merchantManagerProbe.ok
        ? `HTTP ${inputs.merchantManagerProbe.statusCode}`
        : inputs.merchantManagerProbe.error,
      checkedAt,
    },
  ];

  return {
    snapshot: {
      nodes,
      edges,
      supportNodes,
      collectedAt: checkedAt,
    },
    counters: currentCounters,
  };
}
