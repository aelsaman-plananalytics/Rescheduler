/**
 * Print limits and naming.
 *
 * The *geometry* of the printed sheet is not here - it is in
 * print/printGeometry.ts, expressed entirely in percentages. This module
 * deliberately holds no page-size constant: an earlier version computed a
 * pixel width for A4 landscape at 96dpi and laid the chart out against it,
 * which produced output correct for exactly one paper size and silently wrong
 * for every other. What remains here is the row ceiling, the page-count
 * estimate used to explain that ceiling, and the PDF filename.
 */

/**
 * Rows on the page at A4 landscape: 210mm tall, less 10mm margins, is 190mm
 * ~ 718px at 96dpi, less the header row, over ROW_HEIGHT. Approximate by
 * design - it exists to turn a row count into a page count for the user, not
 * to drive layout, and the browser does the real pagination.
 */
export const PRINT_ROWS_PER_PAGE = 20;

/**
 * The most rows that may go into print layout at once.
 *
 * There has to be a limit, and it is a hard one rather than a warning,
 * because the failure mode is not a bad document - it is a locked browser.
 * Print layout works by rendering every row into the document flow instead
 * of the ~20 the virtualized grid normally keeps, so it trades away exactly
 * the mechanism that makes 20,000 activities viable. Measured: printing the
 * full 20,000-activity dataset expanded hung the renderer outright, with no
 * recovery short of reloading the tab.
 *
 * 2,000 rows is already about 100 pages of A4 landscape - far past any
 * document anyone reads - so the limit only ever bites when the real answer
 * is "collapse or filter first", which is also how P6 is used: you print the
 * layout you have arranged, not the entire programme expanded.
 */
export const PRINT_ROW_LIMIT = 2000;

export function estimatedPageCount(rowCount: number): number {
  return Math.max(1, Math.ceil(rowCount / PRINT_ROWS_PER_PAGE));
}

/**
 * The document title to use while printing, which is what the browser offers
 * as the filename when the print destination is "Save as PDF".
 *
 * Worth doing because PDF is the normal destination for this feature, not an
 * afterthought: a Gantt gets saved and emailed far more often than it gets
 * put on paper. Left alone, every export saves as "Gantt Viewer.pdf", so a
 * folder of six progress reports is six files that have to be opened to tell
 * apart. Including the data date makes them self-sorting and self-dating,
 * which is exactly the question asked of a schedule PDF ("is this the
 * current one?").
 *
 * Characters that are illegal in a filename on Windows or macOS are replaced
 * rather than stripped, so a project called "Fit-out / Phase 2" does not
 * silently become a nested path or lose the distinction from "Fit-out Phase
 * 2". Browsers sanitise too, but they disagree on how, and the name is worth
 * being deliberate about.
 */
export function printDocumentTitle(projectName: string | null | undefined, dataDate: string | null | undefined): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim();
  const name = safe(projectName?.trim() || "Schedule");
  return dataDate ? `${name} - Data Date ${safe(dataDate)}` : name;
}
