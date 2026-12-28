import { describe, expect, it } from "vitest";
import {
  mapSheetApiError,
  SHEET_QUOTA_USER_MESSAGE,
  sheetQuotaError,
  withSheetRetry,
} from "./sheet-values";
import {
  getCachedTabValues,
  invalidateOcrSheetReadCache,
  setCachedTabValues,
} from "./ocr-sheet-read-cache";

describe("sheetQuotaError", () => {
  it("detects Google Sheets read quota errors", () => {
    expect(
      sheetQuotaError(
        "Quota exceeded for quota metric 'Read requests' and limit 'Read requests per minute per user' of service 'sheets.googleapis.com'"
      )
    ).toBe(true);
  });
});

describe("mapSheetApiError", () => {
  it("replaces raw quota text with the user message", () => {
    const mapped = mapSheetApiError(
      new Error("Quota exceeded for quota metric 'Read requests' of service 'sheets.googleapis.com'")
    );
    expect(mapped.message).toBe(SHEET_QUOTA_USER_MESSAGE);
  });
});

describe("withSheetRetry", () => {
  it("retries quota failures and then succeeds", async () => {
    let calls = 0;
    const result = await withSheetRetry(async () => {
      calls += 1;
      if (calls < 3) {
        throw new Error("Quota exceeded for quota metric 'Read requests'");
      }
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });
});

describe("ocr sheet read cache", () => {
  it("returns cached rows until invalidated", () => {
    invalidateOcrSheetReadCache();
    setCachedTabValues("sheet-1", "Sheet1", [["a"]]);
    expect(getCachedTabValues("sheet-1", "Sheet1")).toEqual([["a"]]);
    invalidateOcrSheetReadCache("sheet-1");
    expect(getCachedTabValues("sheet-1", "Sheet1")).toBeNull();
  });
});
