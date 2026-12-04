import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectInterchangeFiles } from '../src/collectors/interchangeFilesCollector.js';
import { collectPgMain } from '../src/collectors/pgMainCollector.js';
import { collectPgVisanet } from '../src/collectors/pgVisanetCollector.js';
import { httpProbe, tcpProbe } from '../src/probes.js';
import { getRecentTransactions, getTransactionTrace } from '../src/transactionsService.js';

import { PG_SESSION_OPTIONS } from '../src/pgSession.js';
const { Pool } = pg;

describe('Collectors & Probes Integration Tests', () => {
  let container: StartedPostgreSqlContainer;
  let pool: pg.Pool;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    pool = new Pool({ connectionString: container.getConnectionUri(), options: PG_SESSION_OPTIONS });

    await pool.query(`
      CREATE SCHEMA IF NOT EXISTS core;
      CREATE SCHEMA IF NOT EXISTS ops;
      CREATE SCHEMA IF NOT EXISTS accounting;
      CREATE SCHEMA IF NOT EXISTS switch;
      CREATE SCHEMA IF NOT EXISTS visa_interchange;
      CREATE SCHEMA IF NOT EXISTS visa;

      -- Espelha o schema real (conferido em 04/12/2026): core.transaction NÃO tem pan_masked;
      -- terminal_id é o UUID (FK, vazio hoje); o serial chega em source_terminal_sn (terminal_serial_number vem vazio).
      -- created_at é horário de São Paulo sem fuso (LocalDateTime do Java).
      CREATE TABLE core.transaction (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        refusal_reason TEXT,
        nsu TEXT,
        authorization_code TEXT,
        amount NUMERIC(12,2),
        card_bin TEXT,
        card_last_four TEXT,
        terminal_id UUID,
        terminal_serial_number TEXT,
        source_terminal_sn TEXT,
        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')
      );

      CREATE TABLE core.outbox (
        id TEXT PRIMARY KEY,
        aggregate_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT,
        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT now()
      );

      -- O switch gera um id PRÓPRIO (diferente do merchant). nsu_adquirer = STAN.
      CREATE TABLE switch.transactions (
        id TEXT PRIMARY KEY,
        response_code TEXT,
        amount NUMERIC(12,2),
        terminal_id TEXT,
        nsu_adquirer TEXT,
        nsu_bandeira TEXT,
        pan_masked TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE ops.settlement_entry (
        id TEXT PRIMARY KEY,
        transaction_id TEXT NOT NULL,
        status TEXT NOT NULL,
        net_amount NUMERIC(12,2) NOT NULL
      );

      CREATE TABLE ops.payout_instruction (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL
      );

      CREATE TABLE accounting.ledger_entry (
        id SERIAL PRIMARY KEY,
        type TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL,
        reference_key TEXT NOT NULL,
        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT now()
      );

      -- Saques do merchant-service. updated_at fica nulo (o merchant-service não preenche).
      CREATE TABLE accounting.payout (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo'),
        updated_at TIMESTAMP WITHOUT TIME ZONE
      );

      CREATE TABLE core.batch_job_instance (
        job_instance_id BIGINT PRIMARY KEY,
        job_name TEXT NOT NULL
      );

      CREATE TABLE core.batch_job_execution (
        job_execution_id BIGINT PRIMARY KEY,
        job_instance_id BIGINT NOT NULL REFERENCES core.batch_job_instance(job_instance_id),
        status TEXT NOT NULL,
        exit_code TEXT,
        start_time TIMESTAMP WITHOUT TIME ZONE NOT NULL,
        end_time TIMESTAMP WITHOUT TIME ZONE
      );

      CREATE TABLE visa_interchange.batch_job_instance (
        job_instance_id BIGINT PRIMARY KEY,
        job_name TEXT NOT NULL
      );

      CREATE TABLE visa_interchange.batch_job_execution (
        job_execution_id BIGINT PRIMARY KEY,
        job_instance_id BIGINT NOT NULL REFERENCES visa_interchange.batch_job_instance(job_instance_id),
        status TEXT NOT NULL,
        exit_code TEXT,
        start_time TIMESTAMP WITHOUT TIME ZONE NOT NULL,
        end_time TIMESTAMP WITHOUT TIME ZONE
      );

      CREATE TABLE visa_interchange.visa_file_control (
        id SERIAL PRIMARY KEY,
        file_name TEXT NOT NULL,
        status_name TEXT NOT NULL,
        total_record_count INT NOT NULL,
        total_amount NUMERIC(12,2) NOT NULL,
        transmission_date TIMESTAMP WITHOUT TIME ZONE
      );

      CREATE TABLE visa.visanet_network_log (
        id SERIAL PRIMARY KEY,
        stan TEXT NOT NULL,
        terminal_id TEXT NOT NULL,
        response_code TEXT NOT NULL,
        request_timestamp TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')
      );

      -- Seed data
      -- Venda negada: o merchant NÃO grava NSU (como no banco real).
      INSERT INTO core.transaction (id, status, refusal_reason, nsu, authorization_code, amount, card_bin, card_last_four, source_terminal_sn)
      VALUES
        ('tx-approved-1', 'APPROVED', NULL, '123456', 'AUTH01', 150.00, '411111', '1111', 'POS-ORION-992'),
        ('tx-declined-2', 'DECLINED', 'Transação negada pelo autorizador. Código: 61', NULL, NULL, 990.00, '411111', '2222', 'POS-ORION-992');

      INSERT INTO switch.transactions (id, response_code, amount, terminal_id, nsu_adquirer, nsu_bandeira, pan_masked)
      VALUES
        ('sw-uuid-a', '00', 150.00, 'POS-ORION-992', '123456', 'AUTH01', '411111******1111'),
        ('sw-uuid-b', '61', 990.00, 'POS-ORION-992', '123457', NULL, '411111******2222');

      -- DE 41 tem 8 posições: a VisaNet guarda o serial truncado.
      INSERT INTO visa.visanet_network_log (stan, terminal_id, response_code)
      VALUES
        ('123456', 'POS-ORIO', '00'),
        ('123457', 'POS-ORIO', '61');

      INSERT INTO core.outbox (id, aggregate_id, status, payload)
      VALUES
        ('ob-1', 'tx-approved-1', 'PROCESSED', '{"secret":"never-select"}');

      INSERT INTO ops.settlement_entry (id, transaction_id, status, net_amount)
      VALUES
        ('se-1', 'tx-approved-1', 'SETTLED', 145.50);

      INSERT INTO accounting.ledger_entry (type, amount, reference_key)
      VALUES
        ('CREDIT', 145.50, 'SETTLEMENT:se-1'),
        ('DEBIT', 4.50, 'FEE:se-1');

      INSERT INTO accounting.payout (id, status) VALUES ('pay-1', 'COMPLETED');
      -- Saque preso há 1 hora (o stuckWithdrawalJob do payout não resolveu) e outro preso há 2 min (ainda na janela).
      INSERT INTO accounting.payout (id, status, created_at) VALUES
        ('pay-stuck', 'WAITING_BANK_CONFIRMATION', (now() AT TIME ZONE 'America/Sao_Paulo') - interval '1 hour'),
        ('pay-recent', 'WAITING_BANK_CONFIRMATION', (now() AT TIME ZONE 'America/Sao_Paulo') - interval '2 minutes');
      INSERT INTO ops.payout_instruction (id, status) VALUES ('pi-1', 'PROCESSED');

      INSERT INTO core.batch_job_instance VALUES (1, 'settlementJob'), (2, 'stuckWithdrawalJob');
      INSERT INTO core.batch_job_execution VALUES
        (10, 1, 'COMPLETED', 'COMPLETED', now() - interval '20 seconds', now() - interval '15 seconds'),
        (11, 2, 'COMPLETED', 'COMPLETED', now() - interval '30 seconds', now() - interval '25 seconds');

      INSERT INTO visa_interchange.batch_job_instance VALUES (1, 'visaOutgoingClearingJob');
      INSERT INTO visa_interchange.batch_job_execution VALUES
        (20, 1, 'COMPLETED', 'COMPLETED', now() - interval '1 minute', now() - interval '50 seconds');

      INSERT INTO visa_interchange.visa_file_control (file_name, status_name, total_record_count, total_amount, transmission_date)
      VALUES ('tc50_20261204.txt', 'PROCESSED', 12, 1500.00, now());
    `);
  }, 120000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  it('collectPgMain collects metrics from Postgres schemas', async () => {
    const data = await collectPgMain(pool);
    expect(data.dbUp).toBe(true);
    expect(data.merchantTx15m.total).toBe(2);
    // Vendas/min real: janela de 1 minuto (as duas vendas do seed acabaram de ser inseridas)
    expect(data.merchantTx1m).toBe(2);
    expect(data.switchTx1m).toBe(2);
    expect(data.merchantTx15m.approved).toBe(1);
    expect(data.merchantTx15m.declined).toBe(1);
    expect(data.switchTx15m.total).toBe(2);
    expect(data.outbox.processed).toBe(1);
    expect(data.coreBatchJobs['settlementJob']?.status).toBe('COMPLETED');
    expect(data.interchangeBatchJobs['visaOutgoingClearingJob']?.status).toBe('COMPLETED');
    expect(data.latestVisaFileControl?.fileName).toBe('tc50_20261204.txt');
    expect(data.ledger1h.length).toBe(2);
    expect(data.payoutsByStatus.map((p) => p.status)).toContain('COMPLETED');
    // ADR 0002: só o saque preso há mais de 30 min conta
    expect(data.stuckWithdrawals).toBe(1);
    expect(data.coreBatchJobs['stuckWithdrawalJob']?.status).toBe('COMPLETED');
  });

  it('collectPgVisanet collects response codes from visa.visanet_network_log', async () => {
    const data = await collectPgVisanet(pool);
    expect(data.dbUp).toBe(true);
    expect(data.totalMessages15m).toBe(2);
    expect(data.totalMessages1m).toBe(2);
    expect(data.byResponseCode.map((c) => c.code)).toContain('00');
  });

  it('getRecentTransactions & getTransactionTrace trace approved and declined flows', async () => {
    const list = await getRecentTransactions(pool, 20);
    expect(list.length).toBe(2);

    const approvedTrace = await getTransactionTrace(pool, pool, 'tx-approved-1');
    expect(approvedTrace.steps).toHaveLength(6);
    expect(approvedTrace.steps.every((s) => s.found)).toBe(true);

    const declinedTrace = await getTransactionTrace(pool, pool, 'tx-declined-2');
    expect(declinedTrace.steps[0].found).toBe(true);
    expect(declinedTrace.steps[1].found).toBe(true);
    expect(declinedTrace.steps[2].found).toBe(true);
    expect(declinedTrace.steps[3].found).toBe(false);
    expect(declinedTrace.steps[3].label).toBe('não encontrado');
    expect(declinedTrace.steps[4].found).toBe(false);
    expect(declinedTrace.steps[5].found).toBe(false);
  });

  it('collectInterchangeFiles lists metadata without reading file contents', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orion-interchange-'));
    const outboxDir = path.join(tmpDir, 'outbox');
    const inboxDir = path.join(tmpDir, 'inbox');
    await fs.mkdir(outboxDir);
    await fs.mkdir(inboxDir);
    await fs.writeFile(path.join(outboxDir, 'visa_clearing_20261204.txt'), 'LINE1\nLINE2\n');
    await fs.writeFile(path.join(inboxDir, 'tc50_in.txt'), 'INBOX');

    const res = await collectInterchangeFiles(outboxDir, inboxDir);
    expect(res.latestOutboxFile?.name).toBe('visa_clearing_20261204.txt');
    expect(res.latestOutboxFile?.sizeBytes).toBeGreaterThan(0);
    expect(res.inboxCount).toBe(1);

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('tcpProbe connects and closes cleanly without sending bytes, and httpProbe handles 401', async () => {
    let receivedBytes = 0;
    const tcpServer = net.createServer((socket) => {
      socket.on('data', (chunk) => {
        receivedBytes += chunk.length;
      });
    });
    await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));
    const tcpPort = (tcpServer.address() as net.AddressInfo).port;

    const tcpRes = await tcpProbe('127.0.0.1', tcpPort, 1000);
    expect(tcpRes.ok).toBe(true);
    expect(receivedBytes).toBe(0);

    const closedTcpRes = await tcpProbe('127.0.0.1', 1, 300);
    expect(closedTcpRes.ok).toBe(false);
    tcpServer.close();

    const httpServer = http.createServer((_req, res) => {
      res.writeHead(401);
      res.end('Unauthorized');
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const httpPort = (httpServer.address() as net.AddressInfo).port;

    const httpRes = await httpProbe(`http://127.0.0.1:${httpPort}/api/auth/login`, 1000);
    expect(httpRes.ok).toBe(true);
    expect(httpRes.statusCode).toBe(401);
    httpServer.close();
  });
});
