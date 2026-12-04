import type { Pool } from 'pg';
import type { TransactionSummary, TransactionTrace, TransactionTraceStep } from './types.js';

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function maskPanFromParts(
  panMasked: string | null | undefined,
  cardBin: string | null | undefined,
  cardLastFour: string | null | undefined
): string | null {
  if (panMasked) return panMasked;
  if (cardBin && cardLastFour) return `${cardBin}******${cardLastFour}`;
  if (cardLastFour) return `****${cardLastFour}`;
  return null;
}

/**
 * Lists the last N transactions from core.transaction.
 * Security: NEVER selects full PAN, card_holder_name, or auth tables.
 */
export async function getRecentTransactions(
  pool: Pool | null,
  limit = 20
): Promise<TransactionSummary[]> {
  if (!pool) return [];
  const safeLimit = Math.min(Math.max(1, limit), 100);

  const res = await pool.query<{
    id: string;
    status: string;
    refusal_reason: string | null;
    nsu: string | null;
    authorization_code: string | null;
    amount: string | number | null;
    pan_masked: string | null;
    card_bin: string | null;
    card_last_four: string | null;
    created_at: Date | string;
  }>(
    // core.transaction não tem pan_masked (só o switch tem); a máscara sai de card_bin + card_last_four.
    `SELECT id, status, refusal_reason, nsu, authorization_code, amount, NULL::text AS pan_masked, card_bin, card_last_four, created_at
     FROM core.transaction
     ORDER BY created_at DESC
     LIMIT $1`,
    [safeLimit]
  );

  return res.rows.map((r) => ({
    id: r.id,
    status: r.status,
    refusalReason: r.refusal_reason ?? null,
    nsu: r.nsu ?? null,
    authorizationCode: r.authorization_code ?? null,
    amount: r.amount !== null && r.amount !== undefined ? Number(r.amount) : null,
    panMasked: maskPanFromParts(r.pan_masked, r.card_bin, r.card_last_four),
    createdAt: toIsoOrNull(r.created_at) ?? new Date(0).toISOString(),
  }));
}

/**
 * Traces a transaction across all 6 stages.
 * Missing stages return found: false, label: 'não encontrado' (never an error).
 * Security: NEVER selects core.outbox.payload, card_holder_name, or full PAN.
 */
export async function getTransactionTrace(
  pgMain: Pool | null,
  pgVisanet: Pool | null,
  transactionId: string
): Promise<TransactionTrace> {
  const steps: TransactionTraceStep[] = [];

  // Step 1: core.transaction
  let txRow: {
    id: string;
    status: string;
    nsu: string | null;
    authorization_code: string | null;
    refusal_reason: string | null;
    terminal_id?: string | null;
    created_at: Date | string;
  } | null = null;

  if (pgMain) {
    try {
      // terminal_id em core.transaction é o UUID (FK, hoje vazio). O serial fica em source_terminal_sn
      // (terminal_serial_number também existe, mas chega vazio nas vendas atuais).
      const res = await pgMain.query(
        `SELECT id, status, nsu, authorization_code, refusal_reason, COALESCE(terminal_serial_number, source_terminal_sn) AS terminal_id, created_at
         FROM core.transaction
         WHERE id = $1
         LIMIT 1`,
        [transactionId]
      );
      txRow = res.rows[0] ?? null;
    } catch {
      // Fallback if terminal_id column is absent in some schema variant
      const res = await pgMain.query(
        `SELECT id, status, nsu, authorization_code, refusal_reason, created_at
         FROM core.transaction
         WHERE id = $1
         LIMIT 1`,
        [transactionId]
      );
      txRow = res.rows[0] ?? null;
    }
  }

  steps.push({
    step: 1,
    nodeId: 'merchant-service',
    title: 'Merchant Service (core.transaction)',
    found: Boolean(txRow),
    label: txRow ? txRow.status : 'não encontrado',
    timestamp: txRow ? toIsoOrNull(txRow.created_at) : null,
    details: txRow
      ? {
          id: txRow.id,
          status: txRow.status,
          nsu: txRow.nsu,
          authorization_code: txRow.authorization_code,
          refusal_reason: txRow.refusal_reason,
        }
      : {},
  });

  // Step 2: switch.transactions. Os ids NÃO são iguais (o switch gera um UUID próprio e o merchant não o guarda).
  // Liga por NSU (STAN) + serial do terminal + horário (±2 min). Venda negada não tem NSU no merchant:
  // nesse caso liga por terminal + valor + horário mais próximo.
  // core.transaction.created_at é horário de São Paulo sem fuso; switch.transactions.created_at é timestamptz.
  let switchRow: {
    id: string;
    response_code: string | null;
    terminal_id?: string | null;
    nsu_adquirer?: string | null;
    created_at: Date | string;
  } | null = null;

  if (pgMain) {
    try {
      const res = await pgMain.query(
        `SELECT s.id, s.response_code, s.terminal_id, s.nsu_adquirer, s.created_at
         FROM core.transaction t
         JOIN switch.transactions s
           ON s.terminal_id = COALESCE(t.terminal_serial_number, t.source_terminal_sn)
          AND s.created_at BETWEEN (t.created_at AT TIME ZONE 'America/Sao_Paulo') - interval '2 minutes'
                               AND (t.created_at AT TIME ZONE 'America/Sao_Paulo') + interval '2 minutes'
          AND (s.nsu_adquirer = t.nsu OR (t.nsu IS NULL AND s.amount = t.amount))
         WHERE t.id = $1
         ORDER BY abs(extract(epoch FROM s.created_at - (t.created_at AT TIME ZONE 'America/Sao_Paulo')))
         LIMIT 1`,
        [transactionId]
      );
      switchRow = res.rows[0] ?? null;
    } catch {
      switchRow = null;
    }
  }

  steps.push({
    step: 2,
    nodeId: 'switch-adq',
    title: 'Switch Adq (switch.transactions)',
    found: Boolean(switchRow),
    label: switchRow ? `RC ${switchRow.response_code ?? '-'}` : 'não encontrado',
    timestamp: switchRow ? toIsoOrNull(switchRow.created_at) : null,
    details: switchRow
      ? {
          id: switchRow.id,
          response_code: switchRow.response_code,
          terminal_id: switchRow.terminal_id ?? null,
        }
      : {},
  });

  // Step 3: visa.visanet_network_log by stan = nsu AND terminal_id within +/- 2 min
  let visanetRow: {
    stan: string | null;
    terminal_id: string | null;
    response_code: string | null;
    request_timestamp: Date | string;
  } | null = null;

  // Venda negada não tem NSU no merchant: usa o STAN que o switch gravou.
  const nsu = txRow?.nsu ?? switchRow?.nsu_adquirer ?? null;
  const terminalId = switchRow?.terminal_id ?? txRow?.terminal_id ?? null;
  const refTimestamp = toIsoOrNull(switchRow?.created_at ?? txRow?.created_at);

  if (pgVisanet && nsu && terminalId && refTimestamp) {
    try {
      const res = await pgVisanet.query(
        `SELECT stan, terminal_id, response_code, request_timestamp
         FROM visa.visanet_network_log
         WHERE stan = $1
           AND terminal_id = left($2, 8) -- DE 41 tem 8 posições: a VisaNet guarda o serial truncado
           -- request_timestamp é horário de São Paulo sem fuso; converte explicitamente (não depende do fuso da sessão)
           AND request_timestamp BETWEEN ($3::timestamptz AT TIME ZONE 'America/Sao_Paulo') - interval '2 minutes'
                                     AND ($3::timestamptz AT TIME ZONE 'America/Sao_Paulo') + interval '2 minutes'
         ORDER BY request_timestamp DESC
         LIMIT 1`,
        [nsu, terminalId, refTimestamp]
      );
      visanetRow = res.rows[0] ?? null;
    } catch {
      visanetRow = null;
    }
  }

  steps.push({
    step: 3,
    nodeId: 'visanet',
    title: 'VisaNet (visanet_network_log)',
    found: Boolean(visanetRow),
    label: visanetRow ? `RC ${visanetRow.response_code ?? '-'}` : 'não encontrado',
    timestamp: visanetRow ? toIsoOrNull(visanetRow.request_timestamp) : null,
    details: visanetRow
      ? {
          stan: visanetRow.stan,
          terminal_id: visanetRow.terminal_id,
          response_code: visanetRow.response_code,
        }
      : {},
  });

  // Step 4: core.outbox by aggregate_id (NEVER select payload!)
  let outboxRow: {
    id: string;
    status: string;
    created_at: Date | string;
  } | null = null;

  if (pgMain) {
    try {
      const res = await pgMain.query(
        `SELECT id, status, created_at
         FROM core.outbox
         WHERE aggregate_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [transactionId]
      );
      outboxRow = res.rows[0] ?? null;
    } catch {
      outboxRow = null;
    }
  }

  steps.push({
    step: 4,
    nodeId: 'outbox-relay',
    title: 'Outbox (core.outbox)',
    found: Boolean(outboxRow),
    label: outboxRow ? outboxRow.status : 'não encontrado',
    timestamp: outboxRow ? toIsoOrNull(outboxRow.created_at) : null,
    details: outboxRow
      ? {
          outbox_id: outboxRow.id,
          status: outboxRow.status,
        }
      : {},
  });

  // Step 5: ops.settlement_entry by transaction_id
  let settlementRows: Array<{
    id: string;
    status: string;
    net_amount: string | number | null;
    created_at?: Date | string;
  }> = [];

  if (pgMain) {
    try {
      const res = await pgMain.query(
        `SELECT id, status, net_amount
         FROM ops.settlement_entry
         WHERE transaction_id = $1
         ORDER BY id ASC
         LIMIT 24`,
        [transactionId]
      );
      settlementRows = res.rows;
    } catch {
      settlementRows = [];
    }
  }

  steps.push({
    step: 5,
    nodeId: 'settlement-listener',
    title: 'Agenda (ops.settlement_entry)',
    found: settlementRows.length > 0,
    label:
      settlementRows.length > 0
        ? `${settlementRows.length} parcela(s) (${settlementRows[0].status})`
        : 'não encontrado',
    timestamp: null,
    details:
      settlementRows.length > 0
        ? {
            parcelas: settlementRows.length,
            primeiro_id: settlementRows[0].id,
            status: settlementRows[0].status,
          }
        : {},
  });

  // Step 6: accounting.ledger_entry by reference_key LIKE '%:' || <settlement_entry.id>
  let ledgerRows: Array<{
    type: string;
    amount: string | number;
    reference_key: string;
    created_at: Date | string;
  }> = [];

  if (pgMain && settlementRows.length > 0) {
    try {
      const patterns = settlementRows.map((s) => `%:${s.id}`);
      const res = await pgMain.query(
        `SELECT type, amount, reference_key, created_at
         FROM accounting.ledger_entry
         WHERE reference_key LIKE ANY($1::text[])
         ORDER BY created_at DESC
         LIMIT 20`,
        [patterns]
      );
      ledgerRows = res.rows;
    } catch {
      ledgerRows = [];
    }
  }

  steps.push({
    step: 6,
    nodeId: 'payout-ledger',
    title: 'Ledger (accounting.ledger_entry)',
    found: ledgerRows.length > 0,
    label: ledgerRows.length > 0 ? `${ledgerRows.length} lançamento(s)` : 'não encontrado',
    timestamp: ledgerRows[0] ? toIsoOrNull(ledgerRows[0].created_at) : null,
    details:
      ledgerRows.length > 0
        ? {
            lancamentos: ledgerRows.length,
            tipos: [...new Set(ledgerRows.map((l) => l.type))].join(', '),
          }
        : {},
  });

  return { transactionId, steps };
}
