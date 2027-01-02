import { describe, expect, it } from "vitest";
import {
  extraGridUnits,
  OCR_MONITORING_ROW_TABS,
  sheetGridLimitError,
  SHEET_GRID_LIMIT_USER_MESSAGE,
} from "./sheet-grid";
import { mapSheetApiError } from "./sheet-values";

describe("extraGridUnits", () => {
  it("does not grow when the grid is already large enough", () => {
    expect(extraGridUnits(816, 816, 1000)).toBe(0);
    expect(extraGridUnits(5000, 820, 1000)).toBe(0);
  });

  it("grows by the buffer when the sheet is full", () => {
    expect(extraGridUnits(816, 820, 1000)).toBe(1000);
  });

  it("grows enough to cover a write past the buffer", () => {
    expect(extraGridUnits(816, 2000, 1000)).toBe(1184);
  });
});

describe("OCR_MONITORING_ROW_TABS", () => {
  it("includes calc, sample, and warehouse tabs that spill OCR rows", () => {
    expect(OCR_MONITORING_ROW_TABS).toContain("_DataCalc");
    expect(OCR_MONITORING_ROW_TABS).toContain("Sample Only");
    expect(OCR_MONITORING_ROW_TABS).toContain("Gudang Karanggan");
  });
});

describe("sheetGridLimitError", () => {
  it("detects Google Sheets grid limit errors", () => {
    expect(
      sheetGridLimitError("Range (Sheet1!A817:AB820) exceeds grid limits. Max rows: 816, max columns: 30")
    ).toBe(true);
  });
});

describe("mapSheetApiError grid limits", () => {
  it("replaces raw grid-limit text with the user message", () => {
    const mapped = mapSheetApiError(
      new Error("Range (Sheet1!A817:AB820) exceeds grid limits. Max rows: 816, max columns: 30")
    );
    expect(mapped.message).toBe(SHEET_GRID_LIMIT_USER_MESSAGE);
  });
});
