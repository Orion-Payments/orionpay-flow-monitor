import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { Pool } from 'pg';
import type { AppConfig } from './config.js';
import type { FlowPoller } from './poller.js';
import { getRecentTransactions, getTransactionTrace } from './transactionsService.js';
import type { Snapshot } from './types.js';

export interface ServerDeps {
  config: AppConfig;
  poller: FlowPoller;
  pgMain: Pool | null;
  pgVisanet: Pool | null;
}

export async function createServer(deps: ServerDeps): Promise<FastifyInstance> {
  const { config, poller, pgMain, pgVisanet } = deps;

  const app = Fastify({
    logger: {
      level: 'warn',
    },
  });

  const allowedOrigins = [
    `http://localhost:${config.webPort}`,
    `http://127.0.0.1:${config.webPort}`,
  ];

  await app.register(cors, {
    origin: allowedOrigins,
    methods: ['GET'],
  });

  app.get('/api/health', async () => {
    return {
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/api/snapshot', async () => {
    const current = poller.getSnapshot();
    if (current) return current;
    return poller.collectOnce();
  });

  app.get('/api/stream', async (request, reply) => {
    // reply.raw.writeHead pula os hooks do Fastify, inclusive o @fastify/cors.
    // Sem este cabeçalho o navegador bloqueia o EventSource (web :3002 → api :4000) e a tela fica "Desconectado".
    const origin = request.headers.origin;
    const corsHeaders: Record<string, string> =
      origin && allowedOrigins.includes(origin)
        ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
        : {};
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...corsHeaders,
    });

    const writeEvent = (event: string, data: unknown) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const initial = poller.getSnapshot();
    if (initial) {
      writeEvent('snapshot', initial);
    }

    const onSnapshot = (snap: Snapshot) => {
      writeEvent('snapshot', snap);
    };

    poller.on('snapshot', onSnapshot);

    const pingTimer = setInterval(() => {
      writeEvent('ping', { ts: new Date().toISOString() });
    }, 15000);

    request.raw.on('close', () => {
      clearInterval(pingTimer);
      poller.off('snapshot', onSnapshot);
    });

    return reply;
  });

  app.get<{ Querystring: { limit?: string } }>('/api/transactions', async (request, reply) => {
    const limit = request.query.limit ? Number.parseInt(request.query.limit, 10) : 20;
    try {
      const items = await getRecentTransactions(pgMain, Number.isFinite(limit) ? limit : 20);
      return { transactions: items };
    } catch {
      return reply.status(200).send({ transactions: [], unavailable: true });
    }
  });

  app.get<{ Params: { id: string } }>('/api/transactions/:id/trace', async (request) => {
    const { id } = request.params;
    return getTransactionTrace(pgMain, pgVisanet, id);
  });

  return app;
}
