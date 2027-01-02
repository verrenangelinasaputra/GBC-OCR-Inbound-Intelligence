import { Readable } from "node:stream";
import { google } from "googleapis";
import type { GoogleExportConfig } from "./config";
import {
  createDriveOAuthClient,
  driveOAuthWriteRequiredMessage,
  isDriveOAuthConfigured,
  mapDriveWriteError,
} from "./drive-oauth";

function isInvalidGrantError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /invalid_grant/i.test(msg);
}

function isStorageQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("storage quota") || msg.includes("Service Accounts");
}

async function oauthClientIfRefreshWorks(): Promise<{
  client: NonNullable<ReturnType<typeof createDriveOAuthClient>> | null;
  error: string | null;
}> {
  const oauth = createDriveOAuthClient();
  if (!oauth) return { client: null, error: "oauth_env_missing" };
  try {
    const token = await oauth.getAccessToken();
    if (!token.token) return { client: null, error: "no_access_token" };
    return { client: oauth, error: null };
  } catch (e) {
    return { client: null, error: e instanceof Error ? e.message : String(e) };
  }
}

function throwMappedDriveWriteError(err: unknown): never {
  const raw = err instanceof Error ? err.message : String(err);
  throw new Error(mapDriveWriteError(raw));
}
import {
  nextOcrDataRowNumber,
  OCR_SHEET_HEADERS,
  OCR_SHEET_LEGACY_HEADER,
} from "./google-sj-export-rows";
import {
  OCR_SHEET_COLUMN_COUNT,
  OCR_SHEET_RANGE_COL,
  ocrSheetFullColumnsRange,
  ocrSheetRowRange,
} from "./ocr-sheet-columns";
import { isTabSetupCached, markTabSetupCached, tabSetupCacheKey } from "@/lib/google-sheets/tab-setup-cache";
import { SHEET_QUOTA_USER_MESSAGE, sheetQuotaError } from "@/lib/google-sheets/sheet-values";
import {
  ensureNamedTabsMinRows,
  ensureSheetGridCapacity,
  OCR_MONITORING_ROW_TABS,
  OCR_SHEET_MIN_ROW_COUNT,
  OCR_SHEET_ROW_GROWTH,
  SHEET_GRID_LIMIT_USER_MESSAGE,
  sheetGridLimitError,
} from "@/lib/google-sheets/sheet-grid";
import { invalidateOcrSheetReadCache } from "@/lib/google-sheets/ocr-sheet-read-cache";
import { applyOcrSheetFormatting } from "./ocr-sheet-format";
import { ensureInboundMonitoringWorkbook } from "./inbound-monitoring-layout";
import {
  DATA_COMPILATION_TAB_NAME,
  getOcrExportCustomerDriveFolderId,
  OCR_CUSTOMER_TAB_NAME,
} from "@/lib/config/ocr-export-target";

const resolvedOcrTabBySpreadsheet = new Map<string, string>();

function resolvedTabCacheKey(config: GoogleExportConfig): string {
  return `${config.sheetId}\0${config.sheetTab}`;
}

export async function ensureSpreadsheetTabExists(
  sheets: ReturnType<typeof google.sheets>,
  spreadsheetId: string,
  title: string
): Promise<number> {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties(sheetId,title)",
  });
  const existing = meta.data.sheets?.find((s) => s.properties?.title === title);
  if (existing?.properties?.sheetId != null) return existing.properties.sheetId;

  const res = await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{ addSheet: { properties: { title } } }],
    },
  });
  const sheetId = res.data.replies?.[0]?.addSheet?.properties?.sheetId;
  if (sheetId == null) throw new Error(`Gagal membuat tab sheet: ${title}`);
  resolvedOcrTabBySpreadsheet.delete(`${spreadsheetId}\0${title}`);
  return sheetId;
}

function driveScopes(config: GoogleExportConfig): string[] {
  return [
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/spreadsheets",
  ];
}

export function createGoogleAuthClient(config: GoogleExportConfig) {
  return new google.auth.JWT({
    email: config.credentials.client_email,
    key: config.credentials.private_key,
    scopes: driveScopes(config),
    subject: config.impersonateUserEmail,
  });
}

/**
 * Google Sheets — pakai service account langsung (sheet dishare Editor ke client_email).
 * Jangan pakai `subject` / GOOGLE_WORKSPACE_DELEGATED_USER (delegation hanya Workspace, bukan @gmail.com).
 */
export function createGoogleSheetsAuthClient(config: GoogleExportConfig) {
  return new google.auth.JWT({
    email: config.credentials.client_email,
    key: config.credentials.private_key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
}

function preferOAuthDriveUpload(): boolean {
  const mode = process.env.GOOGLE_DRIVE_UPLOAD_AUTH?.trim().toLowerCase();
  if (mode === "service_account") return false;
  // oauth eksplisit: jangan diam-diam jatuh ke service account (My Drive menolak SA).
  if (mode === "oauth") return true;
  // Default: pakai OAuth jika env lengkap (hindari quota error service account di Vercel)
  return isDriveOAuthConfigured();
}

async function driveUploadWithAuth(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  auth: any,
  params: { folderId: string; buffer: Buffer; fileName: string; mimeType: string }
): Promise<{ fileId: string; fileUrl: string }> {
  const drive = google.drive({ version: "v3", auth });

  const res = await drive.files.create({
    requestBody: {
      name: params.fileName,
      parents: [params.folderId],
    },
    media: {
      mimeType: params.mimeType,
      body: bufferToStream(params.buffer),
    },
    fields: "id",
    supportsAllDrives: true,
    enforceSingleParent: true,
  });

  const fileId = res.data.id;
  if (!fileId) throw new Error("Drive upload tidak mengembalikan file ID");

  return {
    fileId,
    fileUrl: `https://drive.google.com/file/d/${fileId}/view?usp=drivesdk`,
  };
}

export async function uploadFileToDrive(params: {
  config: GoogleExportConfig;
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  folderId?: string;
}): Promise<{ fileId: string; fileUrl: string }> {
  const payload = {
    folderId: params.folderId?.trim() || params.config.driveFolderId,
    buffer: params.buffer,
    fileName: params.fileName,
    mimeType: params.mimeType,
  };

  if (preferOAuthDriveUpload()) {
    const oauth = await oauthClientIfRefreshWorks();
    if (!oauth.client) {
      throw new Error(driveOAuthWriteRequiredMessage(oauth.error));
    }
    try {
      return await driveUploadWithAuth(oauth.client, payload);
    } catch (err) {
      throwMappedDriveWriteError(err);
    }
  }

  const jwt = createGoogleAuthClient(params.config);
  try {
    return await driveUploadWithAuth(jwt, payload);
  } catch (err) {
    const oauth = await oauthClientIfRefreshWorks();
    if (oauth.client && (isStorageQuotaError(err) || isInvalidGrantError(err))) {
      try {
        return await driveUploadWithAuth(oauth.client, payload);
      } catch (oauthErr) {
        throwMappedDriveWriteError(oauthErr);
      }
    }
    throwMappedDriveWriteError(err);
  }
}

function firstRowIsCurrentOcrHeader(row: string[] | undefined): boolean {
  if (!row?.length) return false;
  if (row.length < OCR_SHEET_HEADERS.length) return false;
  for (let i = 0; i < OCR_SHEET_HEADERS.length; i += 1) {
    if (String(row[i] ?? "").trim() !== OCR_SHEET_HEADERS[i]) return false;
  }
  return true;
}

function firstRowLooksLikeOcrData(row: string[] | undefined): boolean {
  if (!row?.length) return false;
  const exported = String(row[1] ?? row[0] ?? "").trim();
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(exported)) return true;
  const status = String(row[18] ?? row[17] ?? row[14] ?? "").trim().toUpperCase();
  return status === "OK" || status === "CEK";
}

async function resolveSheetGridId(
  sheets: ReturnType<typeof google.sheets>,
  spreadsheetId: string,
  sheetTab: string
): Promise<number> {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties(sheetId,title)",
  });
  const match = meta.data.sheets?.find((s) => s.properties?.title === sheetTab);
  const sheetId = match?.properties?.sheetId;
  if (sheetId == null) throw new Error(`Tab sheet tidak ditemukan: ${sheetTab}`);
  return sheetId;
}

/**
 * Pastikan baris header OCR ada. Sengaja ringan untuk upload — tidak rebuild tab Summary/monitoring
 * (itu `npm run sheet:monitoring` saja; rebuild tiap foto memicu kuota 60 writes/menit).
 */
export async function ensureOcrSheetHeaders(config: GoogleExportConfig): Promise<void> {
  const headerCacheKey = tabSetupCacheKey(config.sheetId, config.sheetTab, "ocr-header-ok");
  if (isTabSetupCached(headerCacheKey)) return;

  const auth = createGoogleAuthClient(config);
  const sheets = google.sheets({ version: "v4", auth });
  if (config.sheetTab === OCR_CUSTOMER_TAB_NAME) {
    await ensureSpreadsheetTabExists(sheets, config.sheetId, OCR_CUSTOMER_TAB_NAME);
  }
  const sheetTab = await resolveSheetTabName(config);
  const sheetId = await resolveSheetGridId(sheets, config.sheetId, sheetTab);

  const head = await sheets.spreadsheets.values.get({
    spreadsheetId: config.sheetId,
    range: `${sheetTab}!A1:${OCR_SHEET_RANGE_COL}1`,
  });
  const first = head.data.values?.[0];
  const headerOk = firstRowIsCurrentOcrHeader(first);

  if (headerOk) {
    markTabSetupCached(headerCacheKey);
    return;
  }

  const hasContent = (first ?? []).some((c) => String(c ?? "").trim() !== "");
  if (
    hasContent &&
    (firstRowLooksLikeOcrData(first) || String(first?.[0] ?? "").trim() === OCR_SHEET_LEGACY_HEADER)
  ) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: config.sheetId,
      requestBody: {
        requests: [
          {
            insertDimension: {
              range: { sheetId, dimension: "ROWS", startIndex: 0, endIndex: 1 },
              inheritFromBefore: false,
            },
          },
        ],
      },
    });
  }

  await sheets.spreadsheets.values.update({
    spreadsheetId: config.sheetId,
    range: `${sheetTab}!A1:${OCR_SHEET_RANGE_COL}1`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [Array.from(OCR_SHEET_HEADERS)] },
  });

  const formatKey = tabSetupCacheKey(config.sheetId, sheetTab, "ocr-format");
  if (!isTabSetupCached(formatKey)) {
    await applyOcrSheetFormatting(sheets, config.sheetId, sheetId);
    markTabSetupCached(formatKey);
  }

  markTabSetupCached(headerCacheKey);

  if (process.env.GOOGLE_SHEET_MONITORING_ON_UPLOAD === "true") {
    try {
      await ensureInboundMonitoringWorkbook(config, sheets);
    } catch (err) {
      console.warn("ensureInboundMonitoringWorkbook:", err);
    }
  }
}

export async function resolveSheetTabName(config: GoogleExportConfig): Promise<string> {
  const cacheKey = resolvedTabCacheKey(config);
  const cached = resolvedOcrTabBySpreadsheet.get(cacheKey);
  if (cached) return cached;

  const auth = createGoogleAuthClient(config);
  const sheets = google.sheets({ version: "v4", auth });
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: config.sheetId,
    fields: "sheets.properties.title",
  });
  const titles = meta.data.sheets?.map((s) => s.properties?.title).filter(Boolean) as string[];
  let tab = config.sheetTab;
  if (titles.includes(config.sheetTab)) tab = config.sheetTab;
  else if (config.sheetTab === OCR_CUSTOMER_TAB_NAME) {
    await ensureSpreadsheetTabExists(sheets, config.sheetId, OCR_CUSTOMER_TAB_NAME);
    tab = OCR_CUSTOMER_TAB_NAME;
  } else if (titles.includes(DATA_COMPILATION_TAB_NAME)) tab = DATA_COMPILATION_TAB_NAME;
  else if (titles.includes("Sheet1")) tab = "Sheet1";
  else if (titles[0]) tab = titles[0];
  resolvedOcrTabBySpreadsheet.set(cacheKey, tab);
  return tab;
}

export async function appendRowsToSheet(params: {
  config: GoogleExportConfig;
  rows: string[][];
}): Promise<{ updatedRange?: string; sheetTab: string }> {
  if (params.rows.length === 0) return { sheetTab: params.config.sheetTab };

  const auth = createGoogleAuthClient(params.config);
  const sheets = google.sheets({ version: "v4", auth });
  const sheetTab = await resolveSheetTabName(params.config);

  await ensureOcrSheetHeaders(params.config);

  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId: params.config.sheetId,
    range: ocrSheetFullColumnsRange(sheetTab),
  });
  const startRow = nextOcrDataRowNumber(existing.data.values ?? []);
  const endRow = startRow + params.rows.length - 1;
  const range = ocrSheetRowRange(sheetTab, startRow, endRow);

  const minRows = Math.max(endRow, OCR_SHEET_MIN_ROW_COUNT);
  const writeRows = () =>
    sheets.spreadsheets.values.update({
      spreadsheetId: params.config.sheetId,
      range,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: params.rows },
    });
  const ensureCapacity = (rowsNeeded: number) =>
    Promise.all([
      ensureSheetGridCapacity({
        sheets,
        spreadsheetId: params.config.sheetId,
        sheetTab,
        minRows: rowsNeeded,
        minColumns: OCR_SHEET_COLUMN_COUNT,
      }),
      ensureNamedTabsMinRows({
        sheets,
        spreadsheetId: params.config.sheetId,
        tabTitles: OCR_MONITORING_ROW_TABS,
        minRows: rowsNeeded,
      }),
    ]);

  try {
    await ensureCapacity(minRows);
    const res = await writeRows();
    invalidateOcrSheetReadCache(params.config.sheetId);
    return { updatedRange: res.data.updatedRange ?? undefined, sheetTab };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (sheetQuotaError(message)) {
      throw new Error(
        `${SHEET_QUOTA_USER_MESSAGE} Upload foto hanya perlu 1–2 tulis ke sheet; hindari upload banyak file sekaligus atau tunggu 1 menit. Jalankan \`npm run sheet:monitoring\` terpisah (bukan saat upload).`
      );
    }
    if (sheetGridLimitError(message)) {
      try {
        await ensureCapacity(Math.max(minRows, endRow + OCR_SHEET_ROW_GROWTH));
        const res = await writeRows();
        invalidateOcrSheetReadCache(params.config.sheetId);
        return { updatedRange: res.data.updatedRange ?? undefined, sheetTab };
      } catch (retryErr) {
        const retryMessage = retryErr instanceof Error ? retryErr.message : String(retryErr);
        if (sheetGridLimitError(retryMessage)) {
          throw new Error(SHEET_GRID_LIMIT_USER_MESSAGE);
        }
        throw retryErr;
      }
    }
    throw err;
  }
}

function bufferToStream(buffer: Buffer) {
  return Readable.from(buffer);
}

export function parseDriveFileId(fileUrl: string): string | null {
  const trimmed = fileUrl.trim();
  if (!trimmed) return null;
  const m =
    trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ??
    trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m?.[1] ?? null;
}

async function createDriveAuthForWrite(config: GoogleExportConfig) {
  if (preferOAuthDriveUpload()) {
    const oauth = await oauthClientIfRefreshWorks();
    if (oauth.client) return oauth.client;
    throw new Error(driveOAuthWriteRequiredMessage(oauth.error));
  }
  const jwt = createGoogleAuthClient(config);
  try {
    await jwt.authorize();
    return jwt;
  } catch {
    const oauth = await oauthClientIfRefreshWorks();
    if (oauth.client) return oauth.client;
    return jwt;
  }
}

async function listChildren(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  drive: any,
  parentId: string,
  mimeTypeFilter?: "folder" | "file"
): Promise<Array<{ id: string; name: string; mimeType: string }>> {
  const items: Array<{ id: string; name: string; mimeType: string }> = [];
  let pageToken: string | undefined;
  do {
    const res = await drive.files.list({
      q: `'${parentId}' in parents and trashed = false`,
      fields: "nextPageToken,files(id,name,mimeType)",
      pageSize: 200,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    for (const f of res.data.files ?? []) {
      if (!f.id || !f.name) continue;
      const mime = f.mimeType || "";
      if (mimeTypeFilter === "folder" && mime !== "application/vnd.google-apps.folder") continue;
      if (mimeTypeFilter === "file" && mime === "application/vnd.google-apps.folder") continue;
      items.push({ id: f.id, name: f.name, mimeType: mime });
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return items;
}

export async function findOrCreateDriveFolder(params: {
  config: GoogleExportConfig;
  parentId: string;
  folderName: string;
}): Promise<string> {
  const name = params.folderName.trim();
  if (!name) throw new Error("Nama folder Drive kosong");

  const auth = await createDriveAuthForWrite(params.config);
  const drive = google.drive({ version: "v3", auth });

  const children = await listChildren(drive, params.parentId, "folder");
  const existing = children.find((c) => c.name === name);
  if (existing) return existing.id;

  const res = await drive.files.create({
    requestBody: {
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [params.parentId],
    },
    fields: "id",
    supportsAllDrives: true,
    enforceSingleParent: true,
  });
  const id = res.data.id;
  if (!id) throw new Error(`Gagal membuat folder Drive: ${name}`);
  return id;
}

const CUSTOMER_DRIVE_SEGMENT = "Customer";
const CUSTOMER_SURAT_JALAN_FOLDER = "Surat Jalan";

/**
 * GBC (default): `[GOOGLE_DRIVE_FOLDER_ID]/Customer/{nama}/Surat Jalan/…`
 * Opsional: `GOOGLE_DRIVE_CUSTOMER_FOLDER_ID` = folder Customer yang sudah ada
 * → `{folder}/{nama}/Surat Jalan/…` (tanpa subfolder `Customer` lagi).
 * Mirror supplier: `{drive_root_folder_id}/Customer/{nama}/…` kecuali root mirror = customer folder khusus.
 */
export async function uploadSuratJalanToCustomerDrive(params: {
  config: GoogleExportConfig;
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  customerName: string;
  subfolderName: string;
  rootFolderId?: string;
}): Promise<{ fileId: string; fileUrl: string }> {
  const gbcRootId = params.config.driveFolderId;
  const mirrorRootId = params.rootFolderId?.trim() || "";
  const dedicatedCustomerRoot = getOcrExportCustomerDriveFolderId();
  const uploadViaGbcRoot = !mirrorRootId || mirrorRootId === gbcRootId;

  let customerContainerId: string;
  if (uploadViaGbcRoot && dedicatedCustomerRoot) {
    customerContainerId = dedicatedCustomerRoot;
  } else if (!uploadViaGbcRoot && dedicatedCustomerRoot && mirrorRootId === dedicatedCustomerRoot) {
    customerContainerId = dedicatedCustomerRoot;
  } else {
    const rootId = mirrorRootId || gbcRootId;
    customerContainerId = await findOrCreateDriveFolder({
      config: params.config,
      parentId: rootId,
      folderName: CUSTOMER_DRIVE_SEGMENT,
    });
  }

  const clientFolderId = await findOrCreateDriveFolder({
    config: params.config,
    parentId: customerContainerId,
    folderName: params.customerName.trim(),
  });
  const sjTypeFolderId = await findOrCreateDriveFolder({
    config: params.config,
    parentId: clientFolderId,
    folderName: CUSTOMER_SURAT_JALAN_FOLDER,
  });
  const batchFolderId = await findOrCreateDriveFolder({
    config: params.config,
    parentId: sjTypeFolderId,
    folderName: params.subfolderName.trim(),
  });
  return uploadFileToDrive({
    config: params.config,
    buffer: params.buffer,
    fileName: params.fileName,
    mimeType: params.mimeType,
    folderId: batchFolderId,
  });
}

/** `…/Gudang X/[tanggal] - no - supplier/` lalu unggah file di dalamnya. */
export async function uploadSuratJalanToGudangDrive(params: {
  config: GoogleExportConfig;
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  gudang: string;
  subfolderName: string;
  /** Folder `KODE - Nama` di dalam gudang (opsional). */
  supplierFolderName?: string;
  /** Root folder (GBC atau folder supplier) — default `config.driveFolderId`. */
  rootFolderId?: string;
}): Promise<{ fileId: string; fileUrl: string }> {
  const rootId = params.rootFolderId?.trim() || params.config.driveFolderId;
  const gudangFolderId = await findOrCreateDriveFolder({
    config: params.config,
    parentId: rootId,
    folderName: params.gudang.trim(),
  });
  let parentForSj = gudangFolderId;
  const supplierFolder = params.supplierFolderName?.trim();
  if (supplierFolder) {
    parentForSj = await findOrCreateDriveFolder({
      config: params.config,
      parentId: gudangFolderId,
      folderName: supplierFolder,
    });
  }
  const batchFolderId = await findOrCreateDriveFolder({
    config: params.config,
    parentId: parentForSj,
    folderName: params.subfolderName.trim(),
  });
  return uploadFileToDrive({
    config: params.config,
    buffer: params.buffer,
    fileName: params.fileName,
    mimeType: params.mimeType,
    folderId: batchFolderId,
  });
}

async function createDriveAuthForRead(config: GoogleExportConfig) {
  if (preferOAuthDriveUpload()) {
    const oauth = await oauthClientIfRefreshWorks();
    if (oauth.client) return oauth.client;
  }
  const jwt = createGoogleAuthClient(config);
  try {
    await jwt.authorize();
    return jwt;
  } catch {
    const oauth = await oauthClientIfRefreshWorks();
    if (oauth.client) return oauth.client;
    return jwt;
  }
}

export async function findDriveFileInFolder(params: {
  config: GoogleExportConfig;
  fileName: string;
}): Promise<{ fileId: string; mimeType: string } | null> {
  const name = params.fileName.trim();
  if (!name) return null;
  const auth = await createDriveAuthForRead(params.config);
  const drive = google.drive({ version: "v3", auth });
  const root = params.config.driveFolderId;
  const queue = [root];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const folderId = queue.shift()!;
    if (seen.has(folderId)) continue;
    seen.add(folderId);

    const children = await listChildren(drive, folderId);
    for (const child of children) {
      if (child.mimeType === "application/vnd.google-apps.folder") {
        queue.push(child.id);
        continue;
      }
      if (child.name === name) {
        return { fileId: child.id, mimeType: child.mimeType || "image/jpeg" };
      }
    }
  }
  return null;
}

export async function downloadDriveFile(params: {
  config: GoogleExportConfig;
  fileId: string;
}): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
  const auth = await createDriveAuthForRead(params.config);
  const drive = google.drive({ version: "v3", auth });
  const meta = await drive.files.get({
    fileId: params.fileId,
    fields: "mimeType,name",
    supportsAllDrives: true,
  });
  const mimeType = meta.data.mimeType || "application/octet-stream";
  const name = String(meta.data.name || "").trim() || params.fileId;
  const media = await drive.files.get(
    { fileId: params.fileId, alt: "media", supportsAllDrives: true },
    { responseType: "arraybuffer" }
  );
  return { buffer: Buffer.from(media.data as ArrayBuffer), mimeType, name };
}

export async function resolveAndDownloadSuratJalanImage(params: {
  config: GoogleExportConfig;
  fileUrl: string;
  fileName: string;
}): Promise<{ buffer: Buffer; mimeType: string; fileId: string; name: string }> {
  let fileId = parseDriveFileId(params.fileUrl);
  let mimeType = "image/jpeg";
  if (!fileId && params.fileName) {
    const found = await findDriveFileInFolder({ config: params.config, fileName: params.fileName });
    if (!found) {
      throw new Error(`File tidak ditemukan di Drive: ${params.fileName}`);
    }
    fileId = found.fileId;
    mimeType = found.mimeType;
  }
  if (!fileId) {
    throw new Error("Tidak ada link Drive atau nama file untuk foto Surat Jalan");
  }
  const downloaded = await downloadDriveFile({ config: params.config, fileId });
  const name = downloaded.name || params.fileName.trim() || fileId;
  return { ...downloaded, fileId, name };
}
