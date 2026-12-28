const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png"]);

export function normalizeReattachMime(mimeType: string, fileName: string): string | null {
  const mime = mimeType.trim().toLowerCase();
  if (ALLOWED_MIME.has(mime)) return mime === "image/jpg" ? "image/jpeg" : mime;
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return null;
}
