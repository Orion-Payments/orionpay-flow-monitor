import { describe, expect, it } from 'vitest';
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
} from '../src/statusRules.js';

describe('statusRules', () => {
  it('SoftPOS: UNKNOWN when no sales in 15m or DB down, UP when >= 1 sale', () => {
    expect(evaluateSoftposStatus(0, true).status).toBe('UNKNOWN');
    expect(evaluateSoftposStatus(3, false).status).toBe('UNKNOWN');
    expect(evaluateSoftposStatus(1, true).status).toBe('UP');
  });

  it('Merchant Service: UP on any HTTP response, DOWN on timeout/refused', () => {
    expect(evaluateMerchantStatus(true, 401).status).toBe('UP');
    expect(evaluateMerchantStatus(true, 405).status).toBe('UP');
    expect(evaluateMerchantStatus(false, undefined, 'ECONNREFUSED').status).toBe('DOWN');
  });

  it('TCP Service: UP when reachable, DOWN when unreachable', () => {
    expect(evaluateTcpServiceStatus(true).status).toBe('UP');
    expect(evaluateTcpServiceStatus(false, 'TCP timeout').status).toBe('DOWN');
  });

  // O hsm_simulator.py (15001) atende uma conexão por vez: sondar disputa a vaga com o switch.
  // Por isso a 15001 não é sondada (null) e o status vem só da 8000.
  it('SoftHSM: 15001 not probed (null) → status depends only on 8000', () => {
    expect(evaluateSoftHsmStatus(true, null).status).toBe('UP');
    const down = evaluateSoftHsmStatus(false, null);
    expect(down.status).toBe('DOWN');
    expect(down.detail).toContain('8000');
  });

  it('SoftHSM: UP if both 8000 and 15001 up; DEGRADED if one down; DOWN if both down', () => {
    expect(evaluateSoftHsmStatus(true, true).status).toBe('UP');

    const only15001Down = evaluateSoftHsmStatus(true, false);
    expect(only15001Down.status).toBe('DEGRADED');
    expect(only15001Down.detail).toContain('15001');

    const only8000Down = evaluateSoftHsmStatus(false, true);
    expect(only8000Down.status).toBe('DEGRADED');
    expect(only8000Down.detail).toContain('8000');

    expect(evaluateSoftHsmStatus(false, false).status).toBe('DOWN');
  });

  it('Gateway Visa: derived UP only if Switch and VisaNet are UP', () => {
    expect(evaluateGatewayVisaStatus('UP', 'UP').status).toBe('UP');
    expect(evaluateGatewayVisaStatus('DOWN', 'UP').status).toBe('DOWN');
    expect(evaluateGatewayVisaStatus('UP', 'DOWN').status).toBe('DOWN');
  });

  it('Outbox Relay: UP, DEGRADED (>30s pending), DOWN (failed24h > 0 or >5m pending or dep down)', () => {
    expect(
      evaluateOutboxRelayStatus({
        dbUp: true,
        merchantUp: true,
        failedLast24h: 0,
        oldestPendingAgeSec: 5,
      }).status
    ).toBe('UP');

    expect(
      evaluateOutboxRelayStatus({
        dbUp: true,
        merchantUp: true,
        failedLast24h: 0,
        oldestPendingAgeSec: 45,
      }).status
    ).toBe('DEGRADED');

    expect(
      evaluateOutboxRelayStatus({
        dbUp: true,
        merchantUp: true,
        failedLast24h: 0,
        oldestPendingAgeSec: 320,
      }).status
    ).toBe('DOWN');

    expect(
      evaluateOutboxRelayStatus({
        dbUp: true,
        merchantUp: true,
        failedLast24h: 2,
        oldestPendingAgeSec: null,
      }).status
    ).toBe('DOWN');

    expect(
      evaluateOutboxRelayStatus({
        dbUp: false,
        merchantUp: true,
        failedLast24h: 0,
        oldestPendingAgeSec: null,
      }).status
    ).toBe('DOWN');
  });

  it('Settlement Listener: DOWN if rabbit down or 0 consumers; DEGRADED if DLQ > 0 or growing', () => {
    expect(
      evaluateSettlementListenerStatus({
        rabbitUp: false,
        consumers: 1,
        dlqMessages: 0,
        queueGrowing: false,
      }).status
    ).toBe('DOWN');

    expect(
      evaluateSettlementListenerStatus({
        rabbitUp: true,
        consumers: 0,
        dlqMessages: 0,
        queueGrowing: false,
      }).status
    ).toBe('DOWN');

    expect(
      evaluateSettlementListenerStatus({
        rabbitUp: true,
        consumers: 2,
        dlqMessages: 1,
        queueGrowing: false,
      }).status
    ).toBe('DEGRADED');

    expect(
      evaluateSettlementListenerStatus({
        rabbitUp: true,
        consumers: 2,
        dlqMessages: 0,
        queueGrowing: true,
      }).status
    ).toBe('DEGRADED');

    expect(
      evaluateSettlementListenerStatus({
        rabbitUp: true,
        consumers: 2,
        dlqMessages: 0,
        queueGrowing: false,
      }).status
    ).toBe('UP');
  });

  // Black Friday (04/12): no pico o consumidor ficou com 201 mensagens não confirmadas e o cartão seguiu verde.
  it('Settlement Listener: DEGRADED when consumer lags (unacked >= 100)', () => {
    const base = { rabbitUp: true, consumers: 1, dlqMessages: 0, queueGrowing: false };
    expect(evaluateSettlementListenerStatus({ ...base, unacked: 99 }).status).toBe('UP');
    const lag = evaluateSettlementListenerStatus({ ...base, unacked: 201 });
    expect(lag.status).toBe('DEGRADED');
    expect(lag.detail).toContain('201');
  });

  // O settlement-service não tem servidor web (só scheduler): a porta 8088 nunca abre.
  // O status vem só das execuções do settlementJob.
  it('Spring Batch: status from settlementJob runs only (no port probe)', () => {
    expect(
      evaluateSpringBatchStatus({
        dbUp: true,
        lastJobStatus: 'COMPLETED',
        lastJobAgeSec: 40,
      }).status
    ).toBe('UP');

    expect(
      evaluateSpringBatchStatus({
        dbUp: true,
        lastJobStatus: 'FAILED',
        lastJobAgeSec: 40,
      }).status
    ).toBe('DOWN');

    expect(
      evaluateSpringBatchStatus({
        dbUp: true,
        lastJobStatus: 'COMPLETED',
        lastJobAgeSec: 420,
      }).status
    ).toBe('DEGRADED');

    expect(
      evaluateSpringBatchStatus({
        dbUp: false,
        lastJobStatus: 'COMPLETED',
        lastJobAgeSec: 10,
      }).status
    ).toBe('DOWN');
  });

  // ADR 0002 (04/12/2026): o payout não paga mais pela agenda; o job é o stuckWithdrawalJob, que resolve
  // saques do merchant-service presos por timeout do banco. Saque ainda preso há 30+ min = job não resolveu.
  it('Payout & Ledger: status from stuckWithdrawalJob and stuck withdrawals', () => {
    const base = { dbUp: true, lastJobStatus: 'COMPLETED', lastJobAgeSec: 30, stuckWithdrawals: 0 };
    expect(evaluatePayoutLedgerStatus(base).status).toBe('UP');

    const stuck = evaluatePayoutLedgerStatus({ ...base, stuckWithdrawals: 2 });
    expect(stuck.status).toBe('DEGRADED');
    expect(stuck.detail).toContain('2 saque(s) preso(s)');

    const failed = evaluatePayoutLedgerStatus({ ...base, lastJobStatus: 'FAILED' });
    expect(failed.status).toBe('DOWN');
    expect(failed.detail).toContain('stuckWithdrawalJob');

    expect(evaluatePayoutLedgerStatus({ ...base, lastJobAgeSec: 600 }).status).toBe('DEGRADED');
  });

  it('Interchange Visa: DEGRADED after 22h cutoff if today file missing', () => {
    expect(
      evaluateInterchangeVisaStatus({
        tcpOk: true,
        lastOutgoingJobStatus: 'COMPLETED',
        isPastCutoff22h: true,
        todayClearingFileExists: false,
      }).status
    ).toBe('DEGRADED');

    expect(
      evaluateInterchangeVisaStatus({
        tcpOk: true,
        lastOutgoingJobStatus: 'COMPLETED',
        isPastCutoff22h: true,
        todayClearingFileExists: true,
      }).status
    ).toBe('UP');

    expect(
      evaluateInterchangeVisaStatus({
        tcpOk: false,
        lastOutgoingJobStatus: 'COMPLETED',
        isPastCutoff22h: false,
        todayClearingFileExists: false,
      }).status
    ).toBe('DOWN');
  });

  it('Telemetry Hub: confirms via RabbitMQ consumers to avoid evolution-api port 8081 false positive', () => {
    expect(evaluateTelemetryHubStatus({ tcpOk: true, rabbitUp: true, consumers: 1 }).status).toBe('UP');
    expect(evaluateTelemetryHubStatus({ tcpOk: true, rabbitUp: true, consumers: 0 }).status).toBe('DEGRADED');
    expect(evaluateTelemetryHubStatus({ tcpOk: false, rabbitUp: true, consumers: 0 }).status).toBe('DOWN');
  });
});
