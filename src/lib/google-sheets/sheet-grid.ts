import type { sheets_v4 } from "googleapis";
import { SUPPLIER_GUDANG_WAREHOUSE_OPTIONS } from "@/lib/config/supplier-gudang";

export const OCR_SHEET_MIN_ROW_COUNT = 5000;
export const OCR_SHEET_ROW_GROWTH = 1000;
export const OCR_MONITORING_ROW_TABS = [
  "_DataCalc",
  "Sample Only",
  ...SUPPLIER_GUDANG_WAREHOUSE_OPTIONS,
] as const;

export function extraGridUnits(current: number, needed: number, growth: number): number {
  if (needed <= current) return 0;
  return Math.max(needed - current, growth);
}

export function sheetGridLimitError(message: string): boolean {
  return /exceeds grid limits/i.test(message);
}

export const SHEET_GRID_LIMIT_USER_MESSAGE =
  "Sheet OCR sudah penuh, jadi baris baru tidak bisa ditulis. Tambah baris di tab tersebut atau unggah ulang setelah kapasitas sheet ditambah.";

type SheetGridMeta = {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
};

async function readSpreadsheetGridMeta(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string
): Promise<SheetGridMeta[]> {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties(sheetId,title,gridProperties)",
  });
  const out: SheetGridMeta[] = [];
  for (const sheet of meta.data.sheets ?? []) {
    const sheetId = sheet.properties?.sheetId;
    const title = sheet.properties?.title;
    if (sheetId == null || !title) continue;
    out.push({
      sheetId,
      title,
      rowCount: sheet.properties?.gridProperties?.rowCount ?? 0,
      columnCount: sheet.properties?.gridProperties?.columnCount ?? 0,
    });
  }
  return out;
}

export async function ensureSheetGridCapacity(params: {
  sheets: sheets_v4.Sheets;
  spreadsheetId: string;
  sheetTab: string;
  minRows: number;
  minColumns: number;
}): Promise<{ rowCount: number; columnCount: number; expanded: boolean }> {
  const tabs = await readSpreadsheetGridMeta(params.sheets, params.spreadsheetId);
  const match = tabs.find((tab) => tab.title === params.sheetTab);
  if (!match) throw new Error(`Tab sheet tidak ditemukan: ${params.sheetTab}`);

  const extraRows = extraGridUnits(match.rowCount, params.minRows, OCR_SHEET_ROW_GROWTH);
  const extraColumns = extraGridUnits(match.columnCount, params.minColumns, 2);
  if (extraRows === 0 && extraColumns === 0) {
    return { rowCount: match.rowCount, columnCount: match.columnCount, expanded: false };
  }

  const requests: sheets_v4.Schema$Request[] = [];
  if (extraRows > 0) {
    requests.push({
      appendDimension: { sheetId: match.sheetId, dimension: "ROWS", length: extraRows },
    });
  }
  if (extraColumns > 0) {
    requests.push({
      appendDimension: { sheetId: match.sheetId, dimension: "COLUMNS", length: extraColumns },
    });
  }

  await params.sheets.spreadsheets.batchUpdate({
    spreadsheetId: params.spreadsheetId,
    requestBody: { requests },
  });

  return {
    rowCount: match.rowCount + extraRows,
    columnCount: match.columnCount + extraColumns,
    expanded: true,
  };
}

/** Jaga tab rumus/monitoring tetap cukup tinggi saat Sheet1/Customer bertambah baris. */
export async function ensureNamedTabsMinRows(params: {
  sheets: sheets_v4.Sheets;
  spreadsheetId: string;
  tabTitles: readonly string[];
  minRows: number;
}): Promise<void> {
  const tabs = await readSpreadsheetGridMeta(params.sheets, params.spreadsheetId);
  const requests: sheets_v4.Schema$Request[] = [];
  for (const title of params.tabTitles) {
    const match = tabs.find((tab) => tab.title === title);
    if (!match) continue;
    const extraRows = extraGridUnits(match.rowCount, params.minRows, OCR_SHEET_ROW_GROWTH);
    if (extraRows === 0) continue;
    requests.push({
      appendDimension: { sheetId: match.sheetId, dimension: "ROWS", length: extraRows },
    });
  }
  if (!requests.length) return;
  await params.sheets.spreadsheets.batchUpdate({
    spreadsheetId: params.spreadsheetId,
    requestBody: { requests },
  });
}
