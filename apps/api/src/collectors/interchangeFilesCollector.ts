import fs from 'node:fs/promises';
import path from 'node:path';

export interface ClearingFileMeta {
  name: string;
  sizeBytes: number;
  modifiedAt: string; // ISO UTC
}

export interface InterchangeFilesData {
  latestOutboxFile: ClearingFileMeta | null;
  todayClearingFileExists: boolean;
  inboxCount: number;
}

function getSaoPauloYyyyMmDd(now: Date): { yyyymmdd: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const yyyymmdd = `${get('year')}${get('month')}${get('day')}`;
  const hour = Number.parseInt(get('hour'), 10) || 0;
  return { yyyymmdd, hour };
}

export function isPastSaoPauloCutoff22h(now: Date = new Date()): boolean {
  return getSaoPauloYyyyMmDd(now).hour >= 22;
}

/**
 * Lists file metadata (name, size, modified date) ONLY.
 * Never opens or reads file contents (Base II files contain card data).
 */
export async function collectInterchangeFiles(
  outboxDir: string,
  inboxDir: string,
  now: Date = new Date()
): Promise<InterchangeFilesData> {
  const { yyyymmdd } = getSaoPauloYyyyMmDd(now);
  const expectedTodayName = `visa_clearing_${yyyymmdd}.txt`;

  let latestOutboxFile: ClearingFileMeta | null = null;
  let todayClearingFileExists = false;

  if (outboxDir) {
    try {
      const entries = await fs.readdir(outboxDir, { withFileTypes: true });
      const clearingNames = entries
        .filter((e) => e.isFile() && /^visa_clearing_.*\.txt$/i.test(e.name))
        .map((e) => e.name);

      todayClearingFileExists = clearingNames.includes(expectedTodayName);

      if (clearingNames.length > 0) {
        const stats = await Promise.all(
          clearingNames.map(async (name) => {
            const st = await fs.stat(path.join(outboxDir, name));
            return {
              name,
              sizeBytes: st.size,
              mtimeMs: st.mtimeMs,
              modifiedAt: st.mtime.toISOString(),
            };
          })
        );
        stats.sort((a, b) => b.mtimeMs - a.mtimeMs);
        latestOutboxFile = {
          name: stats[0].name,
          sizeBytes: stats[0].sizeBytes,
          modifiedAt: stats[0].modifiedAt,
        };
      }
    } catch {
      // Directory missing or inaccessible; return empty safely
    }
  }

  let inboxCount = 0;
  if (inboxDir) {
    try {
      const entries = await fs.readdir(inboxDir, { withFileTypes: true });
      inboxCount = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.txt')).length;
    } catch {
      // Directory missing or inaccessible
    }
  }

  return {
    latestOutboxFile,
    todayClearingFileExists,
    inboxCount,
  };
}
