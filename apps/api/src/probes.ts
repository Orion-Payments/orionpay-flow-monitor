import net from 'node:net';
import type { ProbeResult } from './types.js';

/**
 * Opens a TCP connection and immediately closes it without sending any bytes.
 * Safe for SoftHSM (port 8000 accepts unauthenticated SHUTDOWN if bytes are sent).
 */
export function tcpProbe(host: string, port: number, timeoutMs = 1500): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve({
        ok,
        latencyMs: Date.now() - start,
        ...(error ? { error } : {}),
      });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, 'TCP timeout'));
    socket.once('error', (err) => finish(false, err.message));

    try {
      socket.connect(port, host);
    } catch (err) {
      finish(false, err instanceof Error ? err.message : String(err));
    }
  });
}

/**
 * Probes an HTTP endpoint. Any HTTP response status (e.g. 200, 401, 405)
 * indicates the service is alive (ok = true).
 */
export async function httpProbe(url: string, timeoutMs = 1500): Promise<ProbeResult> {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return {
      ok: true,
      statusCode: res.status,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
