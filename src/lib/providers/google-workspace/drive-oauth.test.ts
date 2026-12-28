import { describe, expect, it } from "vitest";
import {
  driveOAuthRefreshHint,
  driveOAuthWriteRequiredMessage,
  mapDriveWriteError,
  sanitizeOAuthEnvValue,
} from "./drive-oauth";

describe("driveOAuthRefreshHint", () => {
  it("returns guidance for invalid_grant", () => {
    const hint = driveOAuthRefreshHint('{"error":"invalid_grant","error_description":"Token has been expired or revoked."}');
    expect(hint).toContain("invalid_grant");
    expect(hint).toContain("drive:oauth-setup");
  });

  it("returns null for other errors", () => {
    expect(driveOAuthRefreshHint("storage quota exceeded")).toBeNull();
  });
});

describe("sanitizeOAuthEnvValue", () => {
  it("strips wrapping quotes copied from .env into Vercel", () => {
    expect(sanitizeOAuthEnvValue('"1//0gFQk_abc"')).toBe("1//0gFQk_abc");
    expect(sanitizeOAuthEnvValue("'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'")).toBe(
      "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"
    );
  });
});

describe("mapDriveWriteError", () => {
  it("maps service-account storage quota to an OAuth revision hint", () => {
    const mapped = mapDriveWriteError(
      "Service Accounts do not have storage quota. Leverage shared drives or use OAuth delegation instead."
    );
    expect(mapped).toContain("Tidak sesuai");
    expect(mapped).toContain("GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN");
  });

  it("keeps unrelated errors unchanged", () => {
    expect(mapDriveWriteError("Folder Drive kosong")).toBe("Folder Drive kosong");
  });
});

describe("driveOAuthWriteRequiredMessage", () => {
  it("explains missing OAuth env", () => {
    expect(driveOAuthWriteRequiredMessage("oauth_env_missing")).toContain("GOOGLE_DRIVE_OAUTH_");
  });
});