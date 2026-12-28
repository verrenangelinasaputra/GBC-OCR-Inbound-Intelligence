import { describe, expect, it } from "vitest";
import { normalizeReattachMime } from "./ocr-sheet-reattach-mime";

describe("normalizeReattachMime", () => {
  it("accepts jpeg and png mime types", () => {
    expect(normalizeReattachMime("image/jpeg", "sj.jpg")).toBe("image/jpeg");
    expect(normalizeReattachMime("image/jpg", "sj.jpg")).toBe("image/jpeg");
    expect(normalizeReattachMime("image/png", "sj.png")).toBe("image/png");
  });

  it("falls back to file extension when mime is empty", () => {
    expect(normalizeReattachMime("", "foto.PNG")).toBe("image/png");
    expect(normalizeReattachMime("application/octet-stream", "foto.jpeg")).toBe("image/jpeg");
  });

  it("rejects other formats", () => {
    expect(normalizeReattachMime("application/pdf", "sj.pdf")).toBeNull();
  });
});
