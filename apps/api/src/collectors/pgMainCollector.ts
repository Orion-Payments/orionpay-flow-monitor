import type { Pool } from 'pg';

export interface BatchJobInfo {
  jobName: string;
  status: string;
  exitCode: string | null;
  startTime: string | null;
  endTime: string | null;
  durationSec: number | null;
  ageSec: number | null;
}

export interface VisaFileControlInfo {
  fileName: string;
  statusName: string;
  totalRecordCount: number;
  totalAmount: number;
  transmissionDate: string | null;
}

export interface PgMainData {
  dbUp: boolean;
  dbError?: string;
  merchantTx15m: {
    total: number;
    approved: number;
    declined: number;
  };
  /** Vendas no último minuto: é o que o cartão mostra como "Vendas/min" (a média de 15 min atrasava o pico). */
  merchantTx1m: number;
  switchTx15m: {
    total: number;
    byResponseCode: Array<{ code: string; count: number }>;
    lastTxAt: string | null;
  };
  /** Transações do switch no último minuto ("Tx/min"). */
  switchTx1m: number;
  outbox: {
    pending: number;
    failed: number;
    processed: number;
    failedLast24h: number;
    processedLast1m: number;
    oldestPendingAgeSec: number | null;
  };
  settlementEntries: {
    byStatus: Array<{ status: string; count: number; netAmount: number }>;
    settledTodayCount: number;
  };
  coreBatchJobs: Record<string, BatchJobInfo>;
  interchangeBatchJobs: Record<string, BatchJobInfo>;
  latestVisaFileControl: VisaFileControlInfo | null;
  nextBase2Volume: {
    count: number;
    amount: number;
  };
  ledger1h: Array<{ type: string; count: number; amount: number }>;
  payoutsByStatus: Array<{ status: string; count: number }>;
  /** Obsoleto (ADR 0002): ops.payout_instruction não é mais escrita. Mantido por compatibilidade, sempre 0. */
  payoutInstructionErrors: number;
  /** Saques do merchant-service em WAITING_BANK_CONFIRMATION há mais de 30 min (o stuckWithdrawalJob não resolveu). */
  stuckWithdrawals?: number;
}

function emptyPgMainData(dbUp: boolean, dbError?: string): PgMainData {
  return {
    dbUp,
    ...(dbError ? { dbError } : {}),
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
  };
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function collectPgMain(pool: Pool | null): Promise<PgMainData> {
  if (!pool) {
    return emptyPgMainData(false, 'PG_MAIN_URL não configurada');
  }

  try {
    await pool.query('SELECT 1');
  } catch (err) {
    return emptyPgMainData(false, err instanceof Error ? err.message : String(err));
  }

  const data = emptyPgMainData(true);

  const queries = await Promise.allSettled([
    // 0: Merchant 15m
    pool.query<{ status: string; cnt: string; cnt1m: string }>(
      `SELECT status, count(*)::text AS cnt,
              count(*) FILTER (WHERE created_at > now() - interval '1 minute')::text AS cnt1m
       FROM core.transaction
       WHERE created_at > now() - interval '15 minutes'
       GROUP BY status`
    ),
    // 1: Switch 15m response_code
    pool.query<{ response_code: string | null; cnt: string; cnt1m: string }>(
      `SELECT response_code, count(*)::text AS cnt,
              count(*) FILTER (WHERE created_at > now() - interval '1 minute')::text AS cnt1m
       FROM switch.transactions
       WHERE created_at > now() - interval '15 minutes'
       GROUP BY response_code`
    ),
    // 2: Switch max(created_at) last 1 day
    pool.query<{ max_ts: Date | null }>(
      `SELECT max(created_at) AS max_ts
       FROM switch.transactions
       WHERE created_at > now() - interval '1 day'`
    ),
    // 3: Outbox summary
    pool.query<{
      status: string;
      cnt: string;
      oldest_age_sec: number | null;
    }>(
      `SELECT status,
              count(*)::text AS cnt,
              EXTRACT(EPOCH FROM (now() - min(created_at) FILTER (WHERE status = 'PENDING')))::float8 AS oldest_age_sec
       FROM core.outbox
       GROUP BY status`
    ),
    // 4: Outbox failed 24h & processed 1m
    pool.query<{ failed_24h: string; processed_1m: string }>(
      `SELECT
         count(*) FILTER (WHERE status = 'FAILED' AND created_at > now() - interval '24 hours')::text AS failed_24h,
         count(*) FILTER (WHERE status = 'PROCESSED' AND created_at > now() - interval '1 minute')::text AS processed_1m
       FROM core.outbox
       WHERE created_at > now() - interval '24 hours'`
    ),
    // 5: Settlement entry summary
    pool.query<{ status: string; cnt: string; net_sum: string | null }>(
      `SELECT status, count(*)::text AS cnt, COALESCE(sum(net_amount), 0)::text AS net_sum
       FROM ops.settlement_entry
       GROUP BY status`
    ),
    // 6: Core Spring Batch jobs
    pool.query<{
      job_name: string;
      status: string;
      exit_code: string | null;
      start_time: Date | null;
      end_time: Date | null;
      duration_sec: number | null;
      age_sec: number | null;
    }>(
      `SELECT DISTINCT ON (i.job_name)
         i.job_name,
         e.status,
         e.exit_code,
         e.start_time,
         e.end_time,
         EXTRACT(EPOCH FROM (COALESCE(e.end_time, now()) - e.start_time))::float8 AS duration_sec,
         EXTRACT(EPOCH FROM (now() - e.start_time))::float8 AS age_sec
       FROM core.batch_job_execution e
       JOIN core.batch_job_instance i USING (job_instance_id)
       WHERE i.job_name IN ('settlementJob', 'stuckWithdrawalJob', 'settlementReconcilerJob')
       ORDER BY i.job_name, e.job_execution_id DESC`
    ),
    // 7: Interchange Visa Batch jobs
    pool.query<{
      job_name: string;
      status: string;
      exit_code: string | null;
      start_time: Date | null;
      end_time: Date | null;
      duration_sec: number | null;
      age_sec: number | null;
    }>(
      `SELECT DISTINCT ON (i.job_name)
         i.job_name,
         e.status,
         e.exit_code,
         e.start_time,
         e.end_time,
         EXTRACT(EPOCH FROM (COALESCE(e.end_time, now()) - e.start_time))::float8 AS duration_sec,
         EXTRACT(EPOCH FROM (now() - e.start_time))::float8 AS age_sec
       FROM visa_interchange.batch_job_execution e
       JOIN visa_interchange.batch_job_instance i USING (job_instance_id)
       ORDER BY i.job_name, e.job_execution_id DESC`
    ),
    // 8: Visa file control
    pool.query<{
      file_name: string;
      status_name: string;
      total_record_count: number;
      total_amount: string | number;
      transmission_date: Date | null;
    }>(
      `SELECT file_name, status_name, total_record_count, total_amount, transmission_date
       FROM visa_interchange.visa_file_control
       ORDER BY id DESC
       LIMIT 10`
    ),
    // 9: Next Base II volume since 22:00 Sao Paulo cutoff
    pool.query<{ cnt: string; total_amt: string | null }>(
      `SELECT count(*)::text AS cnt, COALESCE(sum(amount), 0)::text AS total_amt
       FROM switch.transactions
       WHERE response_code = '00'
         AND created_at >= (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo' - interval '22 hours') + interval '22 hours') AT TIME ZONE 'America/Sao_Paulo'`
    ),
    // 10: Ledger 1h
    pool.query<{ type: string; cnt: string; total_amt: string | null }>(
      `SELECT type, count(*)::text AS cnt, COALESCE(sum(amount), 0)::text AS total_amt
       FROM accounting.ledger_entry
       WHERE created_at > now() - interval '1 hour'
       GROUP BY type`
    ),
    // 11: Payouts by status
    pool.query<{ status: string; cnt: string }>(
      `SELECT status, count(*)::text AS cnt
       FROM accounting.payout
       GROUP BY status`
    ),
    // 12: Saques presos há mais de 30 min (ADR 0002: dono é o stuckWithdrawalJob do payout).
    //     O merchant-service não preenche updated_at, por isso COALESCE com created_at.
    pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM accounting.payout
       WHERE status = 'WAITING_BANK_CONFIRMATION'
         AND COALESCE(updated_at, created_at) < now() - interval '30 minutes'`
    ),
  ]);

  // 0: Merchant 15m
  if (queries[0].status === 'fulfilled') {
    for (const row of queries[0].value.rows) {
      const count = Number.parseInt(row.cnt, 10) || 0;
      data.merchantTx15m.total += count;
      data.merchantTx1m += Number.parseInt(row.cnt1m, 10) || 0;
      if (row.status === 'APPROVED') data.merchantTx15m.approved += count;
      if (row.status === 'DECLINED') data.merchantTx15m.declined += count;
    }
  }

  // 1: Switch 15m
  if (queries[1].status === 'fulfilled') {
    const items = queries[1].value.rows.map((r) => ({
      code: r.response_code || '??',
      count: Number.parseInt(r.cnt, 10) || 0,
    }));
    items.sort((a, b) => b.count - a.count);
    data.switchTx15m.byResponseCode = items;
    data.switchTx15m.total = items.reduce((acc, item) => acc + item.count, 0);
    data.switchTx1m = queries[1].value.rows.reduce((acc, r) => acc + (Number.parseInt(r.cnt1m, 10) || 0), 0);
  }

  // 2: Switch max_ts
  if (queries[2].status === 'fulfilled' && queries[2].value.rows[0]?.max_ts) {
    data.switchTx15m.lastTxAt = toIsoOrNull(queries[2].value.rows[0].max_ts);
  }

  // 3: Outbox
  if (queries[3].status === 'fulfilled') {
    for (const row of queries[3].value.rows) {
      const count = Number.parseInt(row.cnt, 10) || 0;
      if (row.status === 'PENDING') {
        data.outbox.pending = count;
        data.outbox.oldestPendingAgeSec = row.oldest_age_sec ?? null;
      } else if (row.status === 'FAILED') {
        data.outbox.failed = count;
      } else if (row.status === 'PROCESSED') {
        data.outbox.processed = count;
      }
    }
  }

  // 4: Outbox 24h/1m
  if (queries[4].status === 'fulfilled' && queries[4].value.rows[0]) {
    data.outbox.failedLast24h = Number.parseInt(queries[4].value.rows[0].failed_24h, 10) || 0;
    data.outbox.processedLast1m = Number.parseInt(queries[4].value.rows[0].processed_1m, 10) || 0;
  }

  // 5: Settlement entries
  if (queries[5].status === 'fulfilled') {
    data.settlementEntries.byStatus = queries[5].value.rows.map((r) => ({
      status: r.status,
      count: Number.parseInt(r.cnt, 10) || 0,
      netAmount: Number.parseFloat(r.net_sum || '0') || 0,
    }));
    const settled = data.settlementEntries.byStatus.find((s) => s.status === 'SETTLED' || s.status === 'PAID');
    data.settlementEntries.settledTodayCount = settled ? settled.count : 0;
  }

  // 6: Core batch jobs
  if (queries[6].status === 'fulfilled') {
    for (const r of queries[6].value.rows) {
      data.coreBatchJobs[r.job_name] = {
        jobName: r.job_name,
        status: r.status,
        exitCode: r.exit_code,
        startTime: toIsoOrNull(r.start_time),
        endTime: toIsoOrNull(r.end_time),
        durationSec: r.duration_sec,
        ageSec: r.age_sec,
      };
    }
  }

  // 7: Interchange batch jobs
  if (queries[7].status === 'fulfilled') {
    for (const r of queries[7].value.rows) {
      data.interchangeBatchJobs[r.job_name] = {
        jobName: r.job_name,
        status: r.status,
        exitCode: r.exit_code,
        startTime: toIsoOrNull(r.start_time),
        endTime: toIsoOrNull(r.end_time),
        durationSec: r.duration_sec,
        ageSec: r.age_sec,
      };
    }
  }

  // 8: Visa file control
  if (queries[8].status === 'fulfilled' && queries[8].value.rows[0]) {
    const r = queries[8].value.rows[0];
    data.latestVisaFileControl = {
      fileName: r.file_name,
      statusName: r.status_name,
      totalRecordCount: Number(r.total_record_count) || 0,
      totalAmount: Number(r.total_amount) || 0,
      transmissionDate: toIsoOrNull(r.transmission_date),
    };
  }

  // 9: Next Base II
  if (queries[9].status === 'fulfilled' && queries[9].value.rows[0]) {
    data.nextBase2Volume = {
      count: Number.parseInt(queries[9].value.rows[0].cnt, 10) || 0,
      amount: Number.parseFloat(queries[9].value.rows[0].total_amt || '0') || 0,
    };
  }

  // 10: Ledger 1h
  if (queries[10].status === 'fulfilled') {
    data.ledger1h = queries[10].value.rows.map((r) => ({
      type: r.type,
      count: Number.parseInt(r.cnt, 10) || 0,
      amount: Number.parseFloat(r.total_amt || '0') || 0,
    }));
  }

  // 11: Payouts by status
  if (queries[11].status === 'fulfilled') {
    data.payoutsByStatus = queries[11].value.rows.map((r) => ({
      status: r.status,
      count: Number.parseInt(r.cnt, 10) || 0,
    }));
  }

  // 12: Saques presos
  if (queries[12].status === 'fulfilled' && queries[12].value.rows[0]) {
    data.stuckWithdrawals = Number.parseInt(queries[12].value.rows[0].cnt, 10) || 0;
  }

  return data;
}
