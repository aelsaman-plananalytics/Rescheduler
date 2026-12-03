import { describe, expect, it } from "vitest";
import { PRINT_ROWS_PER_PAGE, PRINT_ROW_LIMIT, estimatedPageCount, printDocumentTitle } from "./print";

describe("estimatedPageCount", () => {
  it("rounds up, since a partial page is still a page", () => {
    expect(estimatedPageCount(PRINT_ROWS_PER_PAGE)).toBe(1);
    expect(estimatedPageCount(PRINT_ROWS_PER_PAGE + 1)).toBe(2);
  });

  it("never reports zero pages, even for an empty view", () => {
    expect(estimatedPageCount(0)).toBe(1);
  });

  it("puts the row limit at a page count no one would print anyway", () => {
    // The limit is meant to bite only when the real answer is "collapse or
    // filter first" - if it ever corresponded to a reasonable document, it
    // would be blocking legitimate use.
    expect(estimatedPageCount(PRINT_ROW_LIMIT)).toBeGreaterThan(50);
  });
});

describe("printDocumentTitle", () => {
  it("names the file after the project and its data date", () => {
    expect(printDocumentTitle("Queen Elizabeth Hospital", "2026-07-31")).toBe(
      "Queen Elizabeth Hospital - Data Date 2026-07-31"
    );
  });

  it("drops the date part when the file has no data date", () => {
    expect(printDocumentTitle("Riverside Depot", null)).toBe("Riverside Depot");
  });

  it("falls back to a generic name rather than an empty filename", () => {
    expect(printDocumentTitle(null, null)).toBe("Schedule");
    expect(printDocumentTitle("   ", null)).toBe("Schedule");
    expect(printDocumentTitle(undefined, "2026-01-01")).toBe("Schedule - Data Date 2026-01-01");
  });

  it("replaces characters that are illegal in a filename", () => {
    // A slash would otherwise read as a path separator; the rest are
    // rejected outright by Windows.
    expect(printDocumentTitle('Fit-out / Phase 2: "North" <wing>|x*?', "2026-03-01")).toBe(
      "Fit-out - Phase 2- -North- -wing--x-- - Data Date 2026-03-01"
    );
  });

  it("collapses runs of whitespace, including newlines from a pasted name", () => {
    expect(printDocumentTitle("Depot\n\tUpgrade   Works", null)).toBe("Depot Upgrade Works");
  });
});
