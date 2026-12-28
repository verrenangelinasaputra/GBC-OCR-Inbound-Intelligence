import "server-only";

import { google } from "googleapis";
import type { GoogleExportConfig } from "@/lib/providers/google-workspace/config";
import {
  DATA_COMPILATION_TAB_NAME,
  OCR_CUSTOMER_TAB_NAME,
  getOcrExportSheetTab,
} from "@/lib/config/ocr-export-target";
import { SUPPLIER_CUSTOMER_DESTINATION } from "@/lib/config/supplier-gudang";
import { createGoogleAuthClient } from "@/lib/providers/google-workspace/client";
import { ocrSheetFullColumnsRange } from "@/lib/providers/google-workspace/ocr-sheet-columns";
import {
  getCachedSpreadsheetMeta,
  getCachedTabValues,
  setCachedSpreadsheetMeta,
  setCachedTabValues,
} from "@/lib/google-sheets/ocr-sheet-read-cache";
import { withSheetRetry } from "@/lib/google-sheets/sheet-values";
import {
  decodeOcrSheetDocKey,
  firstRowIsOcrHeader,
  sheetRowMatchesDocKey,
} from "@/lib/services/ocr-sheet-keys";

export { invalidateOcrSheetReadCache } from "@/lib/google-sheets/ocr-sheet-read-cache";

export type OcrSheetMatrix = {
  config: GoogleExportConfig;
  sheets: ReturnType<typeof google.sheets>;
  sheetTab: string;
  sheetGridId: number;
  rows: string[][];
};

type SpreadsheetMeta = {
  titles: string[];
  gridIdByTitle: Map<string, number>;
};

/** Tab mana saja yang dibaca untuk filter gudang profil pengguna. */
export function ocrReadTabTitlesForGudangFilter(gudangFilter?: string[]): string[] {
  const main = getOcrExportSheetTab();
  if (!gudangFilter?.length) return [main, OCR_CUSTOMER_TAB_NAME];
  const set = new Set(gudangFilter);
  const onlyCustomer =
    set.size === 1 && set.has(SUPPLIER_CUSTOMER_DESTINATION);
  if (onlyCustomer) return [OCR_CUSTOMER_TAB_NAME];
  if (!set.has(SUPPLIER_CUSTOMER_DESTINATION)) return [main];
  return [main, OCR_CUSTOMER_TAB_NAME];
}

function sheetsClient(config: GoogleExportConfig) {
  const auth = createGoogleAuthClient(config);
  return google.sheets({ version: "v4", auth });
}

function resolveTabFromTitles(titles: string[], requested: string): string {
  if (titles.includes(requested)) return requested;
  if (requested === OCR_CUSTOMER_TAB_NAME) return requested;
  if (titles.includes(DATA_COMPILATION_TAB_NAME)) return DATA_COMPILATION_TAB_NAME;
  if (titles.includes("Sheet1")) return "Sheet1";
  return titles[0] || requested;
}

async function loadSpreadsheetMeta(
  config: GoogleExportConfig,
  sheets: ReturnType<typeof google.sheets>
): Promise<SpreadsheetMeta> {
  const cached = getCachedSpreadsheetMeta(config.sheetId);
  if (cached) {
    return { titles: cached.titles, gridIdByTitle: cached.gridIdByTitle };
  }

  const meta = await withSheetRetry(() =>
    sheets.spreadsheets.get({
      spreadsheetId: config.sheetId,
      fields: "sheets.properties(sheetId,title)",
    })
  );
  const titles: string[] = [];
  const gridIdByTitle = new Map<string, number>();
  for (const sheet of meta.data.sheets ?? []) {
    const title = sheet.properties?.title;
    const sheetId = sheet.properties?.sheetId;
    if (!title) continue;
    titles.push(title);
    if (sheetId != null) gridIdByTitle.set(title, sheetId);
  }
  setCachedSpreadsheetMeta(config.sheetId, titles, gridIdByTitle);
  return { titles, gridIdByTitle };
}

async function loadTabValues(
  config: GoogleExportConfig,
  sheets: ReturnType<typeof google.sheets>,
  sheetTab: string
): Promise<string[][]> {
  const cached = getCachedTabValues(config.sheetId, sheetTab);
  if (cached) return cached;

  const res = await withSheetRetry(() =>
    sheets.spreadsheets.values.get({
      spreadsheetId: config.sheetId,
      range: ocrSheetFullColumnsRange(sheetTab),
    })
  );
  const rows = res.data.values ?? [];
  setCachedTabValues(config.sheetId, sheetTab, rows);
  return rows;
}

export async function listSpreadsheetTabTitles(config: GoogleExportConfig): Promise<string[]> {
  const sheets = sheetsClient(config);
  const meta = await loadSpreadsheetMeta(config, sheets);
  return meta.titles;
}

/** Tab OCR yang benar-benar ada di workbook (urutan: utama dulu, lalu Customer). */
export async function listExistingOcrDataTabs(config: GoogleExportConfig): Promise<string[]> {
  const titles = await listSpreadsheetTabTitles(config);
  const main = resolveTabFromTitles(titles, config.sheetTab || getOcrExportSheetTab());
  const tabs: string[] = [];
  if (titles.includes(main)) tabs.push(main);
  if (titles.includes(OCR_CUSTOMER_TAB_NAME) && main !== OCR_CUSTOMER_TAB_NAME) {
    tabs.push(OCR_CUSTOMER_TAB_NAME);
  }
  return tabs.length ? tabs : [main];
}

export async function readOcrSheetTabs(
  config: GoogleExportConfig,
  tabTitles: string[]
): Promise<{ sheets: ReturnType<typeof google.sheets>; rowsByTab: Map<string, string[][]> }> {
  const sheets = sheetsClient(config);
  const meta = await loadSpreadsheetMeta(config, sheets);
  const rowsByTab = new Map<string, string[][]>();

  for (const title of tabTitles) {
    const sheetTab = resolveTabFromTitles(meta.titles, title);
    if (!meta.titles.includes(sheetTab)) continue;
    const rows = await loadTabValues(config, sheets, sheetTab);
    rowsByTab.set(sheetTab, rows);
  }

  return { sheets, rowsByTab };
}

export async function readOcrSheetMatrixForDocKey(docKey: string): Promise<OcrSheetMatrix> {
  const { getGoogleExportConfigOptional } = await import("@/lib/providers/google-workspace");
  const config = getGoogleExportConfigOptional();
  if (!config) throw new Error("Google export tidak dikonfigurasi");

  const rawKey = decodeOcrSheetDocKey(docKey);
  const sheets = sheetsClient(config);
  const meta = await loadSpreadsheetMeta(config, sheets);
  const tabs = await listExistingOcrDataTabs(config);

  for (const title of tabs) {
    const sheetTab = resolveTabFromTitles(meta.titles, title);
    if (!meta.titles.includes(sheetTab)) continue;
    const rows = await loadTabValues(config, sheets, sheetTab);
    let found = false;
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (i === 0 && firstRowIsOcrHeader(row)) continue;
      if (sheetRowMatchesDocKey(row ?? [], rawKey)) {
        found = true;
        break;
      }
    }
    if (!found) continue;

    const sheetGridId = meta.gridIdByTitle.get(sheetTab);
    if (sheetGridId == null) throw new Error("Tab spreadsheet tidak ditemukan");
    return {
      config: { ...config, sheetTab: sheetTab },
      sheets,
      sheetTab,
      sheetGridId,
      rows,
    };
  }

  throw new Error("Dokumen tidak ditemukan di spreadsheet");
}
