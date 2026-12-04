import pg from 'pg';
import { loadConfig } from './config.js';
import { PG_SESSION_OPTIONS } from './pgSession.js';
import { FlowPoller } from './poller.js';
import { createServer } from './server.js';

const { Pool } = pg;

function createPool(connectionString: string): pg.Pool | null {
  if (!connectionString || connectionString.includes('TROQUE_AQUI')) {
    // Still create pool if user hasn't changed password? Actually create it if non-empty
    // so connection errors are reported gracefully as DB DOWN rather than missing.
    if (!connectionString) return null;
  }

  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 1500,
    idleTimeoutMillis: 10000,
    statement_timeout: 2000,
    options: PG_SESSION_OPTIONS,
  });

  pool.on('error', () => {
    // Prevent unhandled pool errors when Postgres is stopped
  });

  return pool;
}

async function main() {
  const config = loadConfig();
  const pgMain = createPool(config.pgMainUrl);
  const pgVisanet = createPool(config.pgVisanetUrl);

  const poller = new FlowPoller(config, pgMain, pgVisanet);
  poller.start();

  const server = await createServer({ config, poller, pgMain, pgVisanet });

  const shutdown = async () => {
    poller.stop();
    await server.close();
    await Promise.allSettled([pgMain?.end(), pgVisanet?.end()]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await server.listen({ port: config.apiPort, host: config.apiBind });
  console.log(`OrionPay Flow Monitor API listening on http://${config.apiBind}:${config.apiPort}`);
}

main().catch((err) => {
  console.error('Failed to start API:', err);
  process.exit(1);
});
