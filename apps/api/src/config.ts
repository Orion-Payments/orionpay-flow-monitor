import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load single .env at monorepo root
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export interface AppConfig {
  wslHost: string;
  pgMainUrl: string;
  pgVisanetUrl: string;
  rabbitMgmtUrl: string;
  rabbitUser: string;
  rabbitPass: string;
  rabbitVhost: string;
  redisUrl: string;
  merchantUrl: string;
  settlementHost: string;
  settlementPort: number;
  switchGrpcPort: number;
  softhsmPort: number;
  hsmPinPort: number;
  visanetPort: number;
  interchangePort: number;
  reconciliationPort: number;
  telemetryHubPort: number;
  analyticsBatchPort: number;
  visanetAdminPort: number;
  merchantManagerUrl: string;
  interchangeOutboxDir: string;
  interchangeInboxDir: string;
  apiPort: number;
  apiBind: string;
  webPort: number;
  pollIntervalMs: number;
}

function intEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadConfig(): AppConfig {
  return {
    wslHost: process.env.WSL_HOST || '127.0.0.1',
    pgMainUrl: process.env.PG_MAIN_URL || '',
    pgVisanetUrl: process.env.PG_VISANET_URL || '',
    rabbitMgmtUrl: (process.env.RABBIT_MGMT_URL || 'http://localhost:15672').replace(/\/+$/, ''),
    rabbitUser: process.env.RABBIT_USER || 'admin',
    rabbitPass: process.env.RABBIT_PASS || 'admin',
    rabbitVhost: process.env.RABBIT_VHOST || '%2F',
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
    merchantUrl: (process.env.MERCHANT_URL || 'http://localhost:8085').replace(/\/+$/, ''),
    settlementHost: process.env.SETTLEMENT_HOST || 'localhost',
    settlementPort: intEnv('SETTLEMENT_PORT', 8088),
    switchGrpcPort: intEnv('SWITCH_GRPC_PORT', 50051),
    softhsmPort: intEnv('SOFTHSM_PORT', 8000),
    hsmPinPort: intEnv('HSM_PIN_PORT', 15001),
    visanetPort: intEnv('VISANET_PORT', 8889),
    interchangePort: intEnv('INTERCHANGE_PORT', 8097),
    reconciliationPort: intEnv('RECONCILIATION_PORT', 8086),
    telemetryHubPort: intEnv('TELEMETRY_HUB_PORT', 8081),
    analyticsBatchPort: intEnv('ANALYTICS_BATCH_PORT', 8099),
    visanetAdminPort: intEnv('VISANET_ADMIN_PORT', 8883),
    merchantManagerUrl: (process.env.MERCHANT_MANAGER_URL || 'http://localhost:3000').replace(/\/+$/, ''),
    interchangeOutboxDir: process.env.INTERCHANGE_OUTBOX_DIR || '',
    interchangeInboxDir: process.env.INTERCHANGE_INBOX_DIR || '',
    apiPort: intEnv('API_PORT', 4000),
    apiBind: process.env.API_BIND || '127.0.0.1',
    webPort: intEnv('WEB_PORT', 3001),
    pollIntervalMs: intEnv('POLL_INTERVAL_MS', 3000),
  };
}
