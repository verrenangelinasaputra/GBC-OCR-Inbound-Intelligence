type SpreadsheetMeta = {
  at: number;
  titles: string[];
  gridIdByTitle: Map<string, number>;
};

type TabValues = {
  at: number;
  rows: string[][];
};

const META_TTL_MS = 60_000;
const VALUES_TTL_MS = 20_000;

const metaCache = new Map<string, SpreadsheetMeta>();
const valuesCache = new Map<string, TabValues>();

function valuesKey(spreadsheetId: string, tab: string): string {
  return `${spreadsheetId}\0${tab}`;
}

export function getCachedSpreadsheetMeta(spreadsheetId: string): SpreadsheetMeta | null {
  const hit = metaCache.get(spreadsheetId);
  if (!hit) return null;
  if (Date.now() - hit.at > META_TTL_MS) {
    metaCache.delete(spreadsheetId);
    return null;
  }
  return hit;
}

export function setCachedSpreadsheetMeta(
  spreadsheetId: string,
  titles: string[],
  gridIdByTitle: Map<string, number>
): void {
  metaCache.set(spreadsheetId, { at: Date.now(), titles, gridIdByTitle });
}

export function getCachedTabValues(spreadsheetId: string, tab: string): string[][] | null {
  const key = valuesKey(spreadsheetId, tab);
  const hit = valuesCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > VALUES_TTL_MS) {
    valuesCache.delete(key);
    return null;
  }
  return hit.rows;
}

export function setCachedTabValues(spreadsheetId: string, tab: string, rows: string[][]): void {
  valuesCache.set(valuesKey(spreadsheetId, tab), { at: Date.now(), rows });
}

export function invalidateOcrSheetReadCache(spreadsheetId?: string): void {
  if (!spreadsheetId) {
    metaCache.clear();
    valuesCache.clear();
    return;
  }
  metaCache.delete(spreadsheetId);
  for (const key of [...valuesCache.keys()]) {
    if (key.startsWith(`${spreadsheetId}\0`)) valuesCache.delete(key);
  }
}
