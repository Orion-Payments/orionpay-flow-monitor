export interface RabbitQueueStats {
  name: string;
  messagesReady: number;
  messagesUnacked: number;
  messagesTotal: number;
  consumers: number;
  deliverRatePerSec: number;
}

export interface RabbitData {
  up: boolean;
  error?: string;
  settlementQueue: RabbitQueueStats | null;
  settlementDlq: RabbitQueueStats | null;
  liquidationQueue: RabbitQueueStats | null;
  telemetryHubQueue: RabbitQueueStats | null;
}

interface RawQueueResponse {
  name?: string;
  messages_ready?: number;
  messages_unacknowledged?: number;
  messages?: number;
  consumers?: number;
  message_stats?: {
    deliver_get_details?: { rate?: number };
    deliver_details?: { rate?: number };
  };
}

function mapQueue(raw: RawQueueResponse, fallbackName: string): RabbitQueueStats {
  return {
    name: raw.name || fallbackName,
    messagesReady: raw.messages_ready ?? 0,
    messagesUnacked: raw.messages_unacknowledged ?? 0,
    messagesTotal: raw.messages ?? 0,
    consumers: raw.consumers ?? 0,
    deliverRatePerSec:
      raw.message_stats?.deliver_get_details?.rate ??
      raw.message_stats?.deliver_details?.rate ??
      0,
  };
}

export async function collectRabbit(params: {
  mgmtUrl: string;
  user: string;
  pass: string;
  vhost: string;
  timeoutMs?: number;
}): Promise<RabbitData> {
  const timeoutMs = params.timeoutMs ?? 1500;
  const authHeader = 'Basic ' + Buffer.from(`${params.user}:${params.pass}`).toString('base64');
  const headers = { Authorization: authHeader };

  try {
    const overviewRes = await fetch(`${params.mgmtUrl}/api/overview`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!overviewRes.ok) {
      return {
        up: false,
        error: `HTTP ${overviewRes.status}`,
        settlementQueue: null,
        settlementDlq: null,
        liquidationQueue: null,
        telemetryHubQueue: null,
      };
    }

    const queueNames = [
      'settlement.process-queue',
      'settlement.process-queue.dlq',
      'liquidation.queue',
      'telemetry.hub.queue',
    ] as const;

    const results = await Promise.allSettled(
      queueNames.map(async (q) => {
        const res = await fetch(
          `${params.mgmtUrl}/api/queues/${params.vhost}/${encodeURIComponent(q)}`,
          { headers, signal: AbortSignal.timeout(timeoutMs) }
        );
        if (!res.ok) return null;
        const json = (await res.json()) as RawQueueResponse;
        return mapQueue(json, q);
      })
    );

    return {
      up: true,
      settlementQueue: results[0].status === 'fulfilled' ? results[0].value : null,
      settlementDlq: results[1].status === 'fulfilled' ? results[1].value : null,
      liquidationQueue: results[2].status === 'fulfilled' ? results[2].value : null,
      telemetryHubQueue: results[3].status === 'fulfilled' ? results[3].value : null,
    };
  } catch (err) {
    return {
      up: false,
      error: err instanceof Error ? err.message : String(err),
      settlementQueue: null,
      settlementDlq: null,
      liquidationQueue: null,
      telemetryHubQueue: null,
    };
  }
}
