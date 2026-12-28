import { google } from "googleapis";

/** Redirect setup lokal — hanya untuk `npm run drive:oauth-setup`, bukan refresh token di Vercel. */
export const GOOGLE_DRIVE_OAUTH_REDIRECT_URI = "http://127.0.0.1:43210/oauth2callback";

export type DriveOAuthEnv = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

/** Vercel/UI sering menyimpan nilai dengan kutip dari file `.env` — Google menolaknya (invalid_grant). */
export function sanitizeOAuthEnvValue(raw: string | undefined | null): string {
  let v = String(raw ?? "").trim();
  if (
    (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
    (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
  ) {
    v = v.slice(1, -1).trim();
  }
  return v.replace(/\s+/g, "");
}

export function getDriveOAuthEnvOptional(): DriveOAuthEnv | null {
  const clientId = sanitizeOAuthEnvValue(process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID);
  const clientSecret = sanitizeOAuthEnvValue(process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET);
  const refreshToken = sanitizeOAuthEnvValue(process.env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN);
  if (!clientId || !clientSecret || !refreshToken) return null;
  return { clientId, clientSecret, refreshToken };
}

export function isDriveOAuthConfigured(): boolean {
  return getDriveOAuthEnvOptional() != null;
}

function envLooksQuoted(raw: string | undefined): boolean {
  const t = String(raw ?? "").trim();
  return (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"));
}

/** Snapshot aman (tanpa secret penuh) untuk `/api/health`. */
export function inspectDriveOAuthEnv(): {
  configured: boolean;
  tokenLooksQuoted: boolean;
  secretLooksQuoted: boolean;
  tokenLength: number;
  secretSuffix: string;
  clientIdSuffix: string;
} {
  const env = getDriveOAuthEnvOptional();
  return {
    configured: env != null,
    tokenLooksQuoted: envLooksQuoted(process.env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN),
    secretLooksQuoted: envLooksQuoted(process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET),
    tokenLength: env?.refreshToken.length ?? 0,
    secretSuffix: env ? env.clientSecret.slice(-4) : "",
    clientIdSuffix: env ? env.clientId.slice(-16) : "",
  };
}

export async function probeDriveOAuthRefresh(): Promise<{ ok: boolean; error?: string }> {
  const oauth = createDriveOAuthClient();
  if (!oauth) return { ok: false, error: "oauth_env_missing" };
  try {
    const token = await oauth.getAccessToken();
    if (!token.token) return { ok: false, error: "no_access_token" };
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/invalid_grant/i.test(msg)) return { ok: false, error: "invalid_grant" };
    return { ok: false, error: msg.slice(0, 180) };
  }
}

/** Upload pakai kuota My Drive pemilik refresh token (mis. nomarcengkareng@gmail.com). */
export function createDriveOAuthClient() {
  const env = getDriveOAuthEnvOptional();
  if (!env) return null;
  // Jangan set redirect_uri di runtime — refresh token di Vercel tidak memakai loopback.
  const oauth2 = new google.auth.OAuth2(env.clientId, env.clientSecret);
  oauth2.setCredentials({ refresh_token: env.refreshToken });
  return oauth2;
}

/** Pesan operasional saat Google menolak refresh token (upload Drive gagal, sheet tetap jalan). */
export function driveOAuthRefreshHint(rawMessage: string): string | null {
  const m = rawMessage.toLowerCase();
  if (!m.includes("invalid_grant")) return null;
  return (
    "OAuth Drive: refresh token tidak valid (invalid_grant). " +
    "Spreadsheet tetap terisi; foto/revisi tidak masuk Drive. Perbaikan: (1) Pastikan CLIENT_ID/SECRET di Vercel sama dengan saat token dibuat. " +
    "(2) Akun Google → Keamanan → akses pihak ketiga → hapus app OAuth project ini. " +
    "(3) Di mesin lokal jalankan `npm run drive:oauth-setup` (login akun pemilik folder Drive), salin refresh token baru ke Vercel `GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN` tanpa spasi/kutip rusak. " +
    "(4) Redeploy. Jika OAuth consent masih Testing, token bisa kedaluwarsa ~7 hari — tambahkan test user atau publish app."
  );
}

export function driveOAuthWriteRequiredMessage(rawMessage?: string | null): string {
  const raw = String(rawMessage ?? "").trim();
  const hint = raw ? driveOAuthRefreshHint(raw) : null;
  if (hint) return hint;
  if (!raw || raw === "oauth_env_missing") {
    return (
      "Unggah Drive membutuhkan OAuth akun pemilik folder (GOOGLE_DRIVE_OAUTH_*). " +
      "Service account tidak bisa menulis ke My Drive. Isi CLIENT_ID, SECRET, dan REFRESH_TOKEN lalu redeploy."
    );
  }
  return (
    `OAuth Drive gagal (${raw.slice(0, 180)}). ` +
    "Unggah foto/revisi memakai kuota akun pemilik folder, bukan service account. Perbaiki token OAuth di Vercel lalu redeploy."
  );
}

/** Ubah error unggah Drive yang membingungkan menjadi petunjuk operasional. */
export function mapDriveWriteError(rawMessage: string): string {
  const raw = String(rawMessage ?? "").trim() || "Upload Drive gagal";
  const hint = driveOAuthRefreshHint(raw);
  if (hint) return hint;
  const m = raw.toLowerCase();
  if (m.includes("storage quota") || m.includes("service accounts")) {
    return (
      "Unggah Drive gagal karena server memakai service account (tidak punya kuota My Drive). " +
      "Tombol Tidak sesuai → [REVISI] harus mengunggah gambar revisi lewat OAuth. " +
      "Cek /api/health: jika driveOAuth invalid_grant, perbarui GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN di Vercel dari token lokal yang masih valid, lalu redeploy."
    );
  }
  return raw;
}