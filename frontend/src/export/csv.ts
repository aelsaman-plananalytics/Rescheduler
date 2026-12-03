import { splitLeading, type ScheduleColumn } from "../table/columns";
import type { FlatRow } from "../table/flattenTree";

/**
 * Export what is on screen as a spreadsheet.
 *
 * **CSV rather than a binary .xlsx, deliberately.** Excel opens it directly,
 * and it costs no dependency: the smallest real xlsx writer is a few hundred
 * kilobytes added to a bundle that is already over a megabyte, and it would
 * have to hold a second copy of a 150,000-row schedule in memory to build the
 * workbook. What CSV gives up is formatting, column widths and multiple
 * sheets - none of which the data needs to be usable, and all of which the
 * reader can apply themselves. If a formatted workbook is ever wanted, that
 * is a different feature rather than a tweak to this one.
 *
 * **It exports the view, not the schedule.** Whatever is filtered out is
 * absent, the columns are the visible ones in the user's order, and group
 * rows appear with their rolled-up dates - because the thing someone wants in
 * a spreadsheet is the thing they just arranged on screen, not the raw file
 * they could have opened in P6.
 */

/**
 * Cells that Excel would otherwise execute.
 *
 * A cell whose text begins `=`, `+`, `-` or `@` is read as a formula, so an
 * activity named `=cmd|'/c calc'!A1` becomes code that runs when the file is
 * opened - on the machine of whoever was sent the export, not the person who
 * made it. Activity names come from an uploaded XER, which is exactly the
 * kind of attacker-influenced text this applies to.
 *
 * Prefixing a tab is the standard defence: Excel then treats the cell as
 * text, and the tab is not displayed. A leading apostrophe is the more
 * familiar trick but it survives into the value when the file is read by
 * anything other than Excel.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

function escapeCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `\t${value}` : value;
  // Quote whenever the value could otherwise break the row apart. Doubling
  // embedded quotes is what the format requires; missing it truncates a cell
  // at the first quote and silently shifts every column after it.
  if (/[",\n\r\t]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

/** The label a row carries, without the indent the grid draws visually. */
function labelOf(row: FlatRow): string {
  if (row.kind === "activity") {
    return row.activity.activityName ?? row.activity.activityId;
  }
  return row.node.label;
}

export interface CsvOptions {
  /** Visible columns, already in the user's order - the same list the grid
   * and the printed sheet are given. */
  columns: ScheduleColumn[];
}

/**
 * Build the CSV text for a set of rows.
 *
 * Structure is carried in columns rather than by indenting the label:
 * `Level` and `Type` are things a spreadsheet can sort, filter and group on,
 * whereas leading spaces are something it can only display. The hierarchy is
 * still readable - rows stay in tree order - and now it is also usable.
 */
export function buildCsv(rows: FlatRow[], options: CsvOptions): string {
  const { leading, trailing } = splitLeading(options.columns);

  // Same order as the screen and the printed sheet: the identifier to the
  // left of the name it identifies. Split from the shared helper rather than
  // decided here, so an export can never disagree with the view it came from.
  const header = [
    "Level",
    "Type",
    ...(leading ? [leading.name] : []),
    "Activity / Group",
    ...trailing.map((c) => c.name),
  ];
  const lines = [header.map(escapeCell).join(",")];

  for (const row of rows) {
    const cells = [
      String(row.depth + 1),
      row.kind === "activity" ? "Activity" : "Group",
      ...(leading ? [leading.value(row)] : []),
      labelOf(row),
      ...trailing.map((column) => column.value(row)),
    ];
    lines.push(cells.map(escapeCell).join(","));
  }

  // CRLF, which is what the CSV specification says and what Excel on Windows
  // expects; a lone LF makes older versions read the whole file as one row.
  return lines.join("\r\n");
}

/**
 * A filename that says what the export is of and when it was taken.
 *
 * The date matters more than it looks: these files are emailed around and
 * compared, and two exports of the same project a month apart are otherwise
 * indistinguishable once they are sitting in somebody's Downloads folder.
 * ISO order here, not UK, because that is what makes a folder of them sort
 * chronologically by name.
 */
export function exportFilename(projectTitle: string | null, today = new Date()): string {
  const safe = (projectTitle ?? "schedule").replace(/[^A-Za-z0-9 _-]+/g, " ").trim() || "schedule";
  const stamp = today.toISOString().slice(0, 10);
  return `${safe} ${stamp}.csv`;
}

/** Hand the file to the browser. Separated from buildCsv so the content is
 * testable without a DOM. */
export function downloadCsv(filename: string, csv: string): void {
  // The BOM is what makes Excel read the file as UTF-8. Without it, an
  // activity name containing an accent or a £ opens as mojibake - and the
  // person seeing that has no way to tell it is an encoding problem rather
  // than corrupted data.
  const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
