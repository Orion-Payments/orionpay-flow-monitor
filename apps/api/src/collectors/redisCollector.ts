import { Redis } from 'ioredis';

export interface RedisData {
  up: boolean;
  idempotencyKeysCount: number;
  error?: string;
}

/**
 * Probes Redis with PING and counts `idempotency*` keys using SCAN (never KEYS).
 */
export async function collectRedis(redisUrl: string, timeoutMs = 1500): Promise<RedisData> {
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: timeoutMs,
    commandTimeout: timeoutMs,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
    enableOfflineQueue: false,
  });

  // Prevent unhandled error event crashes when Redis is down
  client.on('error', () => {});

  try {
    await client.connect();
    const pong = await client.ping();
    if (pong !== 'PONG') {
      return { up: false, idempotencyKeysCount: 0, error: `Unexpected PING reply: ${pong}` };
    }

    let cursor = '0';
    let count = 0;
    let iterations = 0;
    do {
      const [nextCursor, keys] = await client.scan(cursor, 'MATCH', 'idempotency*', 'COUNT', 100);
      cursor = nextCursor;
      count += keys.length;
      iterations += 1;
    } while (cursor !== '0' && iterations < 25);

    return { up: true, idempotencyKeysCount: count };
  } catch (err) {
    return {
      up: false,
      idempotencyKeysCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    client.disconnect();
  }
}
