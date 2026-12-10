/**
 * The data columns, defined once for both the on-screen grid and the printed
 * table.
 *
 * Extracted because there are now two renderers for the same columns, and the
 * first version of printing duplicated the value logic - which is exactly how
 * a printed Float column ends up formatted differently from the one on
 * screen, or keeps showing a value the grid has since learned to leave blank
 * on group rows. One list, two consumers, no drift.
 *
 * Deliberately returns formatted *strings* rather than raw values: both
 * consumers display text, neither sorts or filters on these (sorting is
 * sortKeys.ts, filtering is filters.ts, both working off the Activity), so a
 * single formatted answer is the whole contract.
 */

import { wholeDays } from "../format";
import { formatDate } from "../dates";
import type { FlatRow } from "./flattenTree";

export interface ScheduleColumn {
  /** Stable id, used as AG Grid's colId - see ScheduleTable on why a stable
   * id is what makes column identity survive a rebuild. */
  id: string;
  /** Header text, and the key the show/hide control uses. */
  name: string;
  /** Screen width in pixels for the grid's initialWidth. */
  widthPx: number;
  /** Share of the printed page width, as a percentage. Percentages rather
   * than pixels so the sheet fits whatever paper it is sent to - A4, Letter,
   * A3, portrait or landscape - instead of being laid out for one assumed
   * page size. */
  printWidthPct: number;
  alignRight?: boolean;
  value(row: FlatRow): string;
}

/** Group rows get a real start/finish (the rolled-up span of their children,
 * which is a meaningful range) but no float or progress. There is no correct
 * aggregate for those: a mean is arithmetic nonsense across activities of
 * different durations, and a min or max silently presents one child's value
 * as the group's own. */
function activityOnly(read: (row: Extract<FlatRow, { kind: "activity" }>) => string): (row: FlatRow) => string {
  return (row) => (row.kind === "activity" ? read(row) : "");
}

function days(value: number | null | undefined): string {
  return value == null ? "" : `${value}d`;
}

/** Float in whole days, as P6 shows it - see wholeDays in format.ts. */
function floatDays(value: number | null | undefined): string {
  return value == null ? "" : `${wholeDays(value)}d`;
}

/**
 * Variance, always signed.
 *
 * The sign is the whole message and an unsigned "5d" is ambiguous in the one
 * direction that matters, so `+` is written explicitly rather than left
 * implicit. The convention is P6's: baseline minus current, so negative is
 * behind the baseline and positive is ahead of it. Zero prints as "0d" rather
 * than "+0d" - on plan is not a direction.
 */
function variance(value: number | null | undefined): string {
  if (value == null) return "";
  if (value === 0) return "0d";
  return value > 0 ? `+${value}d` : `${value}d`;
}

/** A group's rolled-up baseline range, which the grouping engine already
 * computes per bar role - so a group row shows the baseline span of
 * everything under it rather than going blank. */
function groupBaseline(
  row: Extract<FlatRow, { kind: "group" }>,
  end: "start" | "finish",
): string | null {
  if (row.node.baseline) {
    return end === "start" ? row.node.baseline.start : row.node.baseline.finish;
  }
  const bar = row.node.summaryBars?.find((b) => b.role === "baseline");
  return (end === "start" ? bar?.start : bar?.finish) ?? null;
}

/**
 * Columns that only mean anything once a baseline comparison is loaded.
 *
 * Named here so ScheduleTable can start with them hidden when nothing is
 * being compared. They are not *removed* in that case - they stay in the
 * Columns menu, because a column that vanishes entirely is one the user
 * cannot discover - but four permanently empty columns pushing the Gantt off
 * screen is the wrong default.
 */
export const BASELINE_COLUMN_NAMES = ["BL Start", "BL Finish", "Start Var", "Finish Var"];

export const SCHEDULE_COLUMNS: ScheduleColumn[] = [
  {
    id: "activityId",
    name: "Activity ID",
    widthPx: 120,
    printWidthPct: 8,
    // Activity-only: a group has no activity id, and showing the group's
    // own generated id would be an internal detail that means nothing to a
    // reader and sorts like noise.
    value: activityOnly((row) => row.activity.activityId),
  },
  {
    id: "start",
    name: "Start",
    widthPx: 100,
    printWidthPct: 7,
    value: (row) =>
      formatDate(row.kind === "activity" ? row.activity.start : row.node.summaryStart),
  },
  {
    id: "finish",
    name: "Finish",
    widthPx: 100,
    printWidthPct: 7,
    value: (row) =>
      formatDate(row.kind === "activity" ? row.activity.finish : row.node.summaryFinish),
  },
  {
    id: "baselineStart",
    name: "BL Start",
    widthPx: 100,
    printWidthPct: 6,
    value: (row) =>
      formatDate(row.kind === "activity" ? row.activity.baselineStart : groupBaseline(row, "start")),
  },
  {
    id: "baselineFinish",
    name: "BL Finish",
    widthPx: 100,
    printWidthPct: 6,
    value: (row) =>
      formatDate(row.kind === "activity" ? row.activity.baselineFinish : groupBaseline(row, "finish")),
  },
  {
    id: "startVariance",
    name: "Start Var",
    widthPx: 85,
    printWidthPct: 4,
    alignRight: true,
    // A WBS group has its own variance once a P6 baseline is loaded - the
    // server measures the branch's rolled-up dates, as P6 does. Any other
    // group has none.
    value: (row) =>
      variance(
        row.kind === "activity"
          ? row.activity.startVarianceDays
          : row.node.baseline?.startVarianceDays,
      ),
  },
  {
    id: "finishVariance",
    name: "Finish Var",
    widthPx: 85,
    printWidthPct: 4,
    alignRight: true,
    value: (row) =>
      variance(
        row.kind === "activity"
          ? row.activity.finishVarianceDays
          : row.node.baseline?.finishVarianceDays,
      ),
  },
  {
    id: "float",
    name: "Float",
    widthPx: 80,
    printWidthPct: 5,
    alignRight: true,
    value: activityOnly((row) => floatDays(row.activity.totalFloat)),
  },
  {
    id: "percentComplete",
    name: "% Comp",
    widthPx: 80,
    printWidthPct: 5,
    alignRight: true,
    value: activityOnly((row) => (row.activity.percentComplete == null ? "" : `${row.activity.percentComplete}%`)),
  },
  {
    id: "originalDuration",
    name: "Orig Dur",
    widthPx: 80,
    printWidthPct: 5,
    alignRight: true,
    value: activityOnly((row) => days(row.activity.originalDuration)),
  },
  {
    id: "remainingDuration",
    name: "Rem Dur",
    widthPx: 80,
    printWidthPct: 5,
    alignRight: true,
    value: activityOnly((row) => days(row.activity.remainingDuration)),
  },
];

/** The Activity/Group column is not in the list above because it is not
 * hideable - it carries the row's identity, and hiding it would leave rows
 * unidentifiable - but it still needs a printed width. */
export const LABEL_COLUMN_PRINT_PCT = 26;

/**
 * The one column that sits *before* the Activity/Group label.
 *
 * The label is the tree column - it carries the indent and the expand caret -
 * so it has always been rendered first and locked there. But "first" and
 * "the tree" are two different jobs, and an identifier reads better to the
 * left of the name it identifies: that is the order a P6 layout, a drawing
 * register and a spreadsheet all use.
 *
 * It stays an ordinary hideable column rather than becoming a second fixed
 * one. Hiding it is a real thing people do on a narrow screen, and the label
 * falls back to "ID - Name" when it is hidden, so the identifier never
 * disappears entirely.
 */
export const LEADING_COLUMN_ID = "activityId";

export interface SplitColumns {
  /** Rendered before the label. Null when the user has hidden it. */
  leading: ScheduleColumn | null;
  /** Everything else, in the user's order, rendered after the label. */
  trailing: ScheduleColumn[];
}

/**
 * Split visible columns into what goes before the label and what goes after.
 *
 * Exists so the grid, the printed sheet and the export cannot disagree about
 * where the identifier sits. Three consumers deriving "is this the leading
 * one?" independently is exactly how a printed sheet ends up with its columns
 * in a different order from the screen it was printed from - the drift this
 * module was extracted to prevent.
 */
export function splitLeading(visible: ScheduleColumn[]): SplitColumns {
  return {
    leading: visible.find((column) => column.id === LEADING_COLUMN_ID) ?? null,
    trailing: visible.filter((column) => column.id !== LEADING_COLUMN_ID),
  };
}

/**
 * What share of the printed page the timeline gets: whatever the text columns
 * leave.
 *
 * Computed rather than fixed so hiding columns actually widens the chart,
 * which is the main lever a user has when a long programme is cramped on
 * paper.
 *
 * **Floored at zero, not at a usable minimum.** It used to floor at 25, which
 * silently guaranteed a readable chart by making the sheet wider than the
 * page: once the baseline columns existed, every column visible came to 80%
 * of text plus a 25% chart, and 105% of a page is not a layout, it is an
 * overflow. The honest answer is that ten text columns and a chart do not fit
 * on one sheet, so the chart takes what is left and the user hides columns if
 * they want more. The *default* column set still leaves a generous chart,
 * which is what keeps the common case good.
 */
export function printTimelinePct(hiddenColumns: Set<string>): number {
  const textPct =
    LABEL_COLUMN_PRINT_PCT +
    SCHEDULE_COLUMNS.filter((column) => !hiddenColumns.has(column.name)).reduce(
      (sum, column) => sum + column.printWidthPct,
      0,
    );
  return Math.max(0, 100 - textPct);
}

export interface PrintLayout {
  /** Percentage of the page for the label column. */
  labelPct: number;
  /** Percentage per visible column, keyed by column id. */
  columnPct: Record<string, number>;
  /** Whatever the text columns leave. */
  timelinePct: number;
}

/**
 * Turn the grid's actual on-screen widths into print widths.
 *
 * The printed sheet used to lay itself out from a fixed `printWidthPct` per
 * column, so a column the user had dragged twice as wide came out exactly as
 * before. Reordering and hiding already carried over - the column list is
 * passed through in the user's order, already filtered - and width was the
 * one adjustment that silently did not.
 *
 * **The text block's share of the page is unchanged; what moves is how that
 * share is divided.** Each visible column takes the same fraction of the text
 * block that it occupies on screen. Widen one column relative to the others
 * and it is wider on paper; narrow it and it is narrower.
 *
 * The honest limitation: widening *every* column by the same amount changes
 * nothing, because the page is a fixed width and the proportions are
 * identical. Letting the text block grow instead would push the chart off the
 * sheet, and an overflowing page is worse than one that keeps its proportions
 * - nothing on screen tells you the right-hand edge was cut off.
 *
 * Falls back to the per-column constants when no measurement is available
 * (before the grid has laid out, or when printing without having opened it),
 * so the sheet is always sensible rather than empty.
 */
export function printLayout(
  visibleColumns: ScheduleColumn[],
  measuredPx: Record<string, number> = {},
  labelPx?: number,
): PrintLayout {
  const budget =
    LABEL_COLUMN_PRINT_PCT + visibleColumns.reduce((sum, column) => sum + column.printWidthPct, 0);

  const labelMeasured = labelPx ?? 0;
  const columnsMeasured = visibleColumns.map((column) => measuredPx[column.id] ?? 0);
  const totalMeasured = labelMeasured + columnsMeasured.reduce((sum, px) => sum + px, 0);

  // No measurement to go on: keep the constants, which is what the sheet did
  // before and is still a reasonable layout.
  if (totalMeasured <= 0) {
    return {
      labelPct: LABEL_COLUMN_PRINT_PCT,
      columnPct: Object.fromEntries(visibleColumns.map((c) => [c.id, c.printWidthPct])),
      timelinePct: Math.max(0, 100 - budget),
    };
  }

  const share = (px: number) => (px / totalMeasured) * budget;
  return {
    labelPct: share(labelMeasured),
    columnPct: Object.fromEntries(
      visibleColumns.map((column, i) => [column.id, share(columnsMeasured[i])]),
    ),
    timelinePct: Math.max(0, 100 - budget),
  };
}

/** The columns shown before the user touches anything: everything except the
 * baseline ones, which only mean something once a comparison is loaded. Used
 * by the print-width tests to state the guarantee about the default sheet
 * rather than about every possible combination. */
export const DEFAULT_HIDDEN_COLUMNS = new Set(BASELINE_COLUMN_NAMES);
