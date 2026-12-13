/**
 * Satu kali: dapatkan refresh token untuk upload Drive sebagai akun Gmail (bukan service account).
 *
 * Prasyarat di Google Cloud (project yang sama dengan service account):
 * 1. OAuth consent screen → External / In production
 * 2. Credentials → Create OAuth client ID → **Desktop app** (bukan Web)
 * 3. Set di .env: GOOGLE_DRIVE_OAUTH_CLIENT_ID, GOOGLE_DRIVE_OAUTH_CLIENT_SECRET
 */
import { loadEnvFile } from "./load-env";
import {
  createDriveSetupOAuth2,
  DRIVE_OAUTH_REDIRECT_URI,
  waitForOAuthLoopbackCode,
} from "./drive-oauth-loopback";

loadEnvFile();

const SCOPES = ["https://www.googleapis.com/auth/drive"];

async function main() {
  const clientId = process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    console.error(
      "Isi GOOGLE_DRIVE_OAUTH_CLIENT_ID dan GOOGLE_DRIVE_OAUTH_CLIENT_SECRET di .env (OAuth Desktop client)."
    );
    process.exit(1);
  }

  const oauth2 = createDriveSetupOAuth2(clientId, clientSecret);
  const url = oauth2.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
  });

  console.log("\n=== OAuth Drive (loopback — bukan kode OOB lama) ===\n");
  console.log("Redirect URI yang dipakai script:");
  console.log(`  ${DRIVE_OAUTH_REDIRECT_URI}`);
  console.log(
    "\nClient harus tipe **Desktop app**. Kalau pakai Web client, tambahkan redirect URI di atas di Google Cloud.\n"
  );
  console.log("Setelah perintah ini, browser akan terbuka otomatis (atau buka URL ini):\n");
  console.log(url);
  console.log("\nMenunggu callback di localhost…\n");

  const { exec } = await import("node:child_process");
  const open =
    process.platform === "win32"
      ? `start "" "${url}"`
      : process.platform === "darwin"
        ? `open "${url}"`
        : `xdg-open "${url}"`;
  exec(open, () => undefined);

  const result = await waitForOAuthLoopbackCode();
  if ("error" in result) {
    console.error(`Google menolak: ${result.error}${result.description ? ` — ${result.description}` : ""}`);
    process.exit(1);
  }

  const { tokens } = await oauth2.getToken(result.code);
  if (!tokens.refresh_token) {
    console.error(
      "Tidak ada refresh_token — hapus akses GBC Inbound Intelligence di akun Google → Keamanan → Akses pihak ketiga, lalu jalankan script ini lagi."
    );
    process.exit(1);
  }

  console.log("\n=== Tambahkan ke .env dan Vercel ===\n");
  console.log(`GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN=${tokens.refresh_token}`);
  console.log("GOOGLE_DRIVE_UPLOAD_AUTH=oauth");
  console.log("\n(Tetap pakai GOOGLE_SERVICE_ACCOUNT_JSON untuk spreadsheet.)\n");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  if (String(e).includes("EADDRINUSE")) {
    console.error(`Port ${43210} sedang dipakai — tutup proses lain atau ulangi.`);
  }
  process.exit(1);
});