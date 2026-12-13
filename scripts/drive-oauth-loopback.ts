import http from "node:http";
import { google } from "googleapis";
import { GOOGLE_DRIVE_OAUTH_REDIRECT_URI } from "../src/lib/providers/google-workspace/drive-oauth";

/** Redirect loopback — Google menolak `urn:ietf:wg:oauth:2.0:oob` (Error 400 invalid_request). */
export const DRIVE_OAUTH_LOOPBACK_PORT = 43210;
export const DRIVE_OAUTH_REDIRECT_URI = GOOGLE_DRIVE_OAUTH_REDIRECT_URI;

export function createDriveSetupOAuth2(clientId: string, clientSecret: string) {
  return new google.auth.OAuth2(clientId, clientSecret, DRIVE_OAUTH_REDIRECT_URI);
}

type LoopbackResult = { code: string } | { error: string; description?: string };

export function waitForOAuthLoopbackCode(): Promise<LoopbackResult> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const host = req.headers.host ?? `127.0.0.1:${DRIVE_OAUTH_LOOPBACK_PORT}`;
        const url = new URL(req.url ?? "/", `http://${host}`);
        if (url.pathname !== "/oauth2callback") {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not found");
          return;
        }

        const err = url.searchParams.get("error");
        if (err) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            `<p>OAuth gagal: ${err}</p><p>Tutup tab ini dan lihat terminal.</p>`,
            () => {
              server.close();
              resolve({
                error: err,
                description: url.searchParams.get("error_description") ?? undefined,
              });
            }
          );
          return;
        }

        const code = url.searchParams.get("code");
        if (!code) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<p>Kode tidak ada di URL.</p>");
          return;
        }

        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          "<p>Berhasil. Kembali ke terminal — refresh token akan ditampilkan di sana.</p><p>Tab ini boleh ditutup.</p>",
          () => {
            server.close();
            resolve({ code });
          }
        );
      } catch (e) {
        server.close();
        reject(e);
      }
    });

    server.listen(DRIVE_OAUTH_LOOPBACK_PORT, "127.0.0.1", () => {
      /* ready */
    });
    server.on("error", (e) => {
      reject(e);
    });
  });
}