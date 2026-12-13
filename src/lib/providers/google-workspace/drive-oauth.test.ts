import { describe, expect, it } from "vitest";
import { driveOAuthRefreshHint, sanitizeOAuthEnvValue } from "./drive-oauth";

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