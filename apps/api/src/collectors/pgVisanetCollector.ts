import type { Pool } from 'pg';

export interface PgVisanetData {
  dbUp: boolean;
  dbError?: string;
  totalMessages15m: number;
  /** Mensagens no último minuto ("Msgs/min"). */
  totalMessages1m: number;
  byResponseCode: Array<{ code: string; count: number }>;
}

export async function collectPgVisanet(pool: Pool | null): Promise<PgVisanetData> {
  if (!pool) {
    return {
      dbUp: false,
      dbError: 'PG_VISANET_URL não configurada',
      totalMessages15m: 0,
      totalMessages1m: 0,
      byResponseCode: [],
    };
  }

  try {
    const res = await pool.query<{ response_code: string | null; cnt: string; cnt1m: string }>(
      `SELECT response_code, count(*)::text AS cnt,
              count(*) FILTER (WHERE request_timestamp > now() - interval '1 minute')::text AS cnt1m
       FROM visa.visanet_network_log
       WHERE request_timestamp > now() - interval '15 minutes'
       GROUP BY response_code`
    );

    const items = res.rows.map((r) => ({
      code: r.response_code || '??',
      count: Number.parseInt(r.cnt, 10) || 0,
    }));
    items.sort((a, b) => b.count - a.count);

    return {
      dbUp: true,
      totalMessages15m: items.reduce((acc, item) => acc + item.count, 0),
      totalMessages1m: res.rows.reduce((acc, r) => acc + (Number.parseInt(r.cnt1m, 10) || 0), 0),
      byResponseCode: items,
    };
  } catch (err) {
    return {
      dbUp: false,
      dbError: err instanceof Error ? err.message : String(err),
      totalMessages15m: 0,
      totalMessages1m: 0,
      byResponseCode: [],
    };
  }
}
