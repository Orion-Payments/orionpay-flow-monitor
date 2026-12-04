import { EventEmitter } from 'node:events';
import type { Pool } from 'pg';
import type { AppConfig } from './config.js';
import { collectInterchangeFiles } from './collectors/interchangeFilesCollector.js';
import { collectPgMain } from './collectors/pgMainCollector.js';
import { collectPgVisanet } from './collectors/pgVisanetCollector.js';
import { collectRabbit } from './collectors/rabbitCollector.js';
import { collectRedis } from './collectors/redisCollector.js';
import { httpProbe, tcpProbe } from './probes.js';
import { confirmDown } from './downConfirmation.js';
import { buildSnapshot, type TrafficCounters } from './snapshotBuilder.js';
import type { ProbeResult, Snapshot } from './types.js';

const PROBE_TIMEOUT_MS = 1500;

function unwrapProbe(res: PromiseSettledResult<ProbeResult>): ProbeResult {
  if (res.status === 'fulfilled') return res.value;
  return {
    ok: false,
    latencyMs: PROBE_TIMEOUT_MS,
    error: res.reason instanceof Error ? res.reason.message : String(res.reason),
  };
}

export class FlowPoller extends EventEmitter {
  private latestSnapshot: Snapshot | null = null;
  private prevCounters: TrafficCounters | null = null;
  /** Falhas seguidas por nó, para só mostrar DOWN depois de confirmado (ver downConfirmation.ts). */
  private downStreaks: Map<string, number> = new Map();
  private timer: NodeJS.Timeout | null = null;
  private isCollecting = false;

  constructor(
    private readonly config: AppConfig,
    private readonly pgMain: Pool | null,
    private readonly pgVisanet: Pool | null
  ) {
    super();
  }

  getSnapshot(): Snapshot | null {
    return this.latestSnapshot;
  }

  async collectOnce(): Promise<Snapshot> {
    const checkedAt = new Date().toISOString();

    const [
      merchantRes,
      switchRes,
      softhsm8000Res,
      softhsm15001Res,
      visanetRes,
      settlementRes,
      interchangeRes,
      reconciliationRes,
      telemetryHubRes,
      analyticsBatchRes,
      visanetAdminRes,
      merchantManagerRes,
      pgMainRes,
      pgVisanetRes,
      rabbitRes,
      redisRes,
      interchangeFilesRes,
    ] = await Promise.allSettled([
      httpProbe(`${this.config.merchantUrl}/api/auth/login`, PROBE_TIMEOUT_MS),
      tcpProbe(this.config.wslHost, this.config.switchGrpcPort, PROBE_TIMEOUT_MS),
      tcpProbe(this.config.wslHost, this.config.softhsmPort, PROBE_TIMEOUT_MS),
      // 15001 NÃO é sondada: o hsm_simulator.py atende uma conexão por vez e a sonda tomava a vaga do switch.
      Promise.resolve<ProbeResult>({ ok: false, latencyMs: 0, skipped: true }),
      tcpProbe(this.config.wslHost, this.config.visanetPort, PROBE_TIMEOUT_MS),
      tcpProbe(this.config.settlementHost, this.config.settlementPort, PROBE_TIMEOUT_MS),
      tcpProbe('127.0.0.1', this.config.interchangePort, PROBE_TIMEOUT_MS),
      tcpProbe('127.0.0.1', this.config.reconciliationPort, PROBE_TIMEOUT_MS),
      tcpProbe('127.0.0.1', this.config.telemetryHubPort, PROBE_TIMEOUT_MS),
      tcpProbe('127.0.0.1', this.config.analyticsBatchPort, PROBE_TIMEOUT_MS),
      tcpProbe('127.0.0.1', this.config.visanetAdminPort, PROBE_TIMEOUT_MS),
      httpProbe(this.config.merchantManagerUrl, PROBE_TIMEOUT_MS),
      collectPgMain(this.pgMain),
      collectPgVisanet(this.pgVisanet),
      collectRabbit({
        mgmtUrl: this.config.rabbitMgmtUrl,
        user: this.config.rabbitUser,
        pass: this.config.rabbitPass,
        vhost: this.config.rabbitVhost,
        timeoutMs: PROBE_TIMEOUT_MS,
      }),
      collectRedis(this.config.redisUrl, PROBE_TIMEOUT_MS),
      collectInterchangeFiles(
        this.config.interchangeOutboxDir,
        this.config.interchangeInboxDir,
        new Date(checkedAt)
      ),
    ]);

    const { snapshot: raw, counters } = buildSnapshot(
      {
        checkedAt,
        merchantProbe: unwrapProbe(merchantRes),
        switchProbe: unwrapProbe(switchRes),
        softhsm8000Probe: unwrapProbe(softhsm8000Res),
        softhsm15001Probe: unwrapProbe(softhsm15001Res),
        visanetProbe: unwrapProbe(visanetRes),
        settlementProbe: unwrapProbe(settlementRes),
        interchangeProbe: unwrapProbe(interchangeRes),
        reconciliationProbe: unwrapProbe(reconciliationRes),
        telemetryHubProbe: unwrapProbe(telemetryHubRes),
        analyticsBatchProbe: unwrapProbe(analyticsBatchRes),
        visanetAdminProbe: unwrapProbe(visanetAdminRes),
        merchantManagerProbe: unwrapProbe(merchantManagerRes),
        pgMain:
          pgMainRes.status === 'fulfilled'
            ? pgMainRes.value
            : {
                dbUp: false,
                dbError: 'Coleta PG falhou',
                merchantTx15m: { total: 0, approved: 0, declined: 0 },
                merchantTx1m: 0,
                switchTx15m: { total: 0, byResponseCode: [], lastTxAt: null },
                switchTx1m: 0,
                outbox: {
                  pending: 0,
                  failed: 0,
                  processed: 0,
                  failedLast24h: 0,
                  processedLast1m: 0,
                  oldestPendingAgeSec: null,
                },
                settlementEntries: { byStatus: [], settledTodayCount: 0 },
                coreBatchJobs: {},
                interchangeBatchJobs: {},
                latestVisaFileControl: null,
                nextBase2Volume: { count: 0, amount: 0 },
                ledger1h: [],
                payoutsByStatus: [],
                payoutInstructionErrors: 0,
              },
        pgVisanet:
          pgVisanetRes.status === 'fulfilled'
            ? pgVisanetRes.value
            : { dbUp: false, totalMessages15m: 0, totalMessages1m: 0, byResponseCode: [] },
        rabbit:
          rabbitRes.status === 'fulfilled'
            ? rabbitRes.value
            : {
                up: false,
                settlementQueue: null,
                settlementDlq: null,
                liquidationQueue: null,
                telemetryHubQueue: null,
              },
        redis:
          redisRes.status === 'fulfilled'
            ? redisRes.value
            : { up: false, idempotencyKeysCount: 0 },
        interchangeFiles:
          interchangeFilesRes.status === 'fulfilled'
            ? interchangeFilesRes.value
            : { latestOutboxFile: null, todayClearingFileExists: false, inboxCount: 0 },
      },
      this.prevCounters
    );

    const { snapshot, streaks } = confirmDown(raw, this.downStreaks);
    this.downStreaks = streaks;
    this.prevCounters = counters;
    this.latestSnapshot = snapshot;
    this.emit('snapshot', snapshot);
    return snapshot;
  }

  start(): void {
    if (this.timer) return;
    const run = async () => {
      if (this.isCollecting) return;
      this.isCollecting = true;
      try {
        await this.collectOnce();
      } catch {
        // Never crash the polling loop
      } finally {
        this.isCollecting = false;
      }
    };
    void run();
    this.timer = setInterval(() => void run(), this.config.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
