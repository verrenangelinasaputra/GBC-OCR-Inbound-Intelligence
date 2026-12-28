import {
  buildSuratJalanDriveSubfolderName,
  buildSuratJalanFileName,
  getGoogleExportConfigOptional,
  uploadSuratJalanToCustomerDrive,
  uploadSuratJalanToGudangDrive,
} from "@/lib/providers/google-workspace";
import { mapDriveWriteError } from "@/lib/providers/google-workspace/drive-oauth";
import { isCustomerDestination, sanitizeCustomerFolderName } from "@/lib/config/supplier-destination";
import { getOcrSheetDocumentDetail, type OcrSheetDocumentDetail } from "@/lib/services/ocr-sheet-detail";
import { setOcrDocumentDriveFile } from "@/lib/services/ocr-sheet-review";
import { resolveSupplierUploadMapping } from "@/lib/services/supplier-upload-mapping";
import { resolveSupplierUsername } from "@/lib/supplier-auth/resolve-username";
import { isSupplierMasterUsername } from "@/lib/supplier-auth/master-admin";
import { getSupplierDriveSettings } from "@/lib/supplier-auth/supplier-drive-settings";
import { normalizeReattachMime } from "@/lib/services/ocr-sheet-reattach-mime";

export const OCR_REATTACH_MAX_BYTES = 15 * 1024 * 1024;
export { normalizeReattachMime };

function driveFileNameForDoc(doc: OcrSheetDocumentDetail, uploadName: string, mimeType: string): string {
  const existing = doc.fileName.trim();
  if (existing) return existing;
  const ext =
    mimeType === "image/png" ? ".png" : uploadName.match(/\.[a-z0-9]+$/i)?.[0] || ".jpg";
  return buildSuratJalanFileName({
    tanggal: doc.tanggal,
    noSuratJalan: doc.noSuratJalan,
    ext,
    supplierName: doc.supplier || undefined,
    gudang: doc.gudang || undefined,
  });
}

async function mirrorOriginalToSupplierDrive(params: {
  doc: OcrSheetDocumentDetail;
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<string | undefined> {
  const user = await resolveSupplierUsername(params.doc.supplier);
  if (!user || isSupplierMasterUsername(user)) return undefined;
  const settings = await getSupplierDriveSettings(user);
  if (!settings?.mirrorEnabled || !settings.driveRootFolderId) return undefined;

  const config = getGoogleExportConfigOptional();
  if (!config) return undefined;
  const supplierName = params.doc.supplier.trim() || "Supplier";
  const mapping = await resolveSupplierUploadMapping({ supplierName });
  const subfolder = buildSuratJalanDriveSubfolderName({
    tanggal: params.doc.tanggal,
    noSuratJalan: params.doc.noSuratJalan,
    supplierName,
  });
  const customerName = sanitizeCustomerFolderName(params.doc.lines[0]?.namaCustomer ?? "");

  if (isCustomerDestination(params.doc.gudang) && customerName) {
    await uploadSuratJalanToCustomerDrive({
      config,
      rootFolderId: settings.driveRootFolderId,
      buffer: params.buffer,
      fileName: params.fileName,
      mimeType: params.mimeType,
      customerName,
      subfolderName: subfolder,
    });
  } else {
    await uploadSuratJalanToGudangDrive({
      config,
      rootFolderId: settings.driveRootFolderId,
      buffer: params.buffer,
      fileName: params.fileName,
      mimeType: params.mimeType,
      gudang: params.doc.gudang,
      subfolderName: subfolder,
      supplierFolderName: mapping?.supplierFolderName,
    });
  }
  return user;
}

export async function reattachOcrSheetDocumentPhoto(params: {
  docKey: string;
  buffer: Buffer;
  mimeType: string;
  uploadName: string;
}): Promise<{ doc: OcrSheetDocumentDetail; warning?: string }> {
  if (!params.buffer.length) throw new Error("File foto kosong");
  if (params.buffer.length > OCR_REATTACH_MAX_BYTES) {
    throw new Error("File terlalu besar (max 15MB)");
  }
  const mimeType = normalizeReattachMime(params.mimeType, params.uploadName);
  if (!mimeType) throw new Error("Format tidak diizinkan — hanya foto JPG/PNG.");

  const config = getGoogleExportConfigOptional();
  if (!config) throw new Error("Google export tidak dikonfigurasi");

  const doc = await getOcrSheetDocumentDetail(params.docKey);
  const fileName = driveFileNameForDoc(doc, params.uploadName, mimeType);
  const supplierName = doc.supplier.trim() || "Supplier";
  const mapping = await resolveSupplierUploadMapping({ supplierName });
  const subfolder = buildSuratJalanDriveSubfolderName({
    tanggal: doc.tanggal,
    noSuratJalan: doc.noSuratJalan,
    supplierName,
  });
  const customerName = sanitizeCustomerFolderName(doc.lines[0]?.namaCustomer ?? "");

  let uploaded: { fileUrl: string };
  try {
    uploaded =
      isCustomerDestination(doc.gudang) && customerName
        ? await uploadSuratJalanToCustomerDrive({
            config,
            buffer: params.buffer,
            fileName,
            mimeType,
            customerName,
            subfolderName: subfolder,
          })
        : await uploadSuratJalanToGudangDrive({
            config,
            buffer: params.buffer,
            fileName,
            mimeType,
            gudang: doc.gudang,
            subfolderName: subfolder,
            supplierFolderName: mapping?.supplierFolderName,
          });
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    throw new Error(mapDriveWriteError(raw));
  }

  await setOcrDocumentDriveFile({
    docKey: params.docKey,
    fileName,
    fileUrl: uploaded.fileUrl,
  });

  let warning: string | undefined;
  try {
    await mirrorOriginalToSupplierDrive({
      doc,
      buffer: params.buffer,
      fileName,
      mimeType,
    });
  } catch (mirrorErr) {
    warning =
      mirrorErr instanceof Error ? mirrorErr.message : "Mirror foto ke Drive supplier gagal";
  }

  return { doc: await getOcrSheetDocumentDetail(params.docKey), warning };
}
