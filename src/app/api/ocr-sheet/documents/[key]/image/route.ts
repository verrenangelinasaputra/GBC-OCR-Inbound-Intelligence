import { jsonError, requireApiPermissionOcrReview } from "@/lib/api/auth-context";
import { isSheetOnlyMode } from "@/lib/config/app-mode";
import { hasDatabase } from "@/lib/db";
import { contentDispositionAttachment } from "@/lib/http/content-disposition";
import { driveOAuthRefreshHint } from "@/lib/providers/google-workspace/drive-oauth";
import { getOcrSheetDocumentImage } from "@/lib/services/ocr-sheet-image";
import { reattachOcrSheetDocumentPhoto } from "@/lib/services/ocr-sheet-reattach-photo";

export const maxDuration = 60;
export const runtime = "nodejs";

function mapDriveImageError(e: unknown): Error {
  const raw = e instanceof Error ? e.message : String(e);
  return new Error(driveOAuthRefreshHint(raw) ?? raw);
}

function sheetReviewEnabled(): boolean {
  return isSheetOnlyMode() || !hasDatabase();
}

export async function GET(request: Request, context: { params: Promise<{ key: string }> }) {
  if (!sheetReviewEnabled()) {
    return jsonError(new Error("Mode spreadsheet tidak aktif"), 404);
  }
  try {
    await requireApiPermissionOcrReview("VIEW");
    const { key } = await context.params;
    const url = new URL(request.url);
    const asDownload = url.searchParams.get("download") === "1";
    const { buffer, mimeType, name } = await getOcrSheetDocumentImage(key);
    const displayMime =
      mimeType.startsWith("image/") || mimeType === "application/pdf"
        ? mimeType
        : "image/jpeg";
    const headers: Record<string, string> = {
      "Content-Type": displayMime,
      "Cache-Control": "private, max-age=300",
    };
    if (asDownload) {
      headers["Content-Disposition"] = contentDispositionAttachment(name);
    }
    return new Response(new Uint8Array(buffer), { headers });
  } catch (e) {
    return jsonError(mapDriveImageError(e), 404);
  }
}

export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  if (!sheetReviewEnabled()) {
    return jsonError(new Error("Mode spreadsheet tidak aktif"), 404);
  }
  try {
    await requireApiPermissionOcrReview("EDIT");
    const { key } = await context.params;
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return jsonError(new Error("Pilih file foto Surat Jalan (JPG/PNG)."), 400);
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await reattachOcrSheetDocumentPhoto({
      docKey: key,
      buffer,
      mimeType: file.type,
      uploadName: file.name,
    });
    return Response.json({
      ok: true,
      doc: result.doc,
      warning: result.warning,
    });
  } catch (e) {
    return jsonError(mapDriveImageError(e));
  }
}
