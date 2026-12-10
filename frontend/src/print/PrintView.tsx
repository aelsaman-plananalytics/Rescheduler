/**
 * The printed schedule: a real HTML table, rendered only while printing.
 *
 * This exists because the first attempt printed the AG Grid itself, using AG
 * Grid's own print layout, and could not be made to work. Two things it cannot
 * do, both of which were asked for:
 *
 *   * **Repeat the header on every page.** A `<thead>` is repeated by every
 *     browser automatically. AG Grid is built from divs, so its header is just
 *     a div that appears once, at the top of page one - after which every
 *     following page is unlabelled columns and an unlabelled timeline.
 *   * **Fit whatever paper it is sent to.** The grid is laid out in pixels,
 *     so printing it meant computing a pixel width for one assumed page size
 *     (A4 landscape at 96dpi) and being silently wrong for anything else.
 *
 * So the printed output is its own renderer over the same data: the same
 * FlatRow list the grid is showing, the same column definitions
 * (table/columns.ts), the same bar colour rules (table/barStyle.ts). Only the
 * geometry differs, and only in units - every position here is a **percentage**
 * of the timeline cell, so the browser resolves it against the real printable
 * width. A4, Letter, A3, portrait, landscape, a changed margin: all correct
 * without a page-size constant anywhere.
 *
 * The header block is deliberately inside the `<thead>` rather than above the
 * table. That is the only way it repeats, and on a multi-page Gantt it has to:
 * a sheet of bars with no project name, data date or "showing 48 of 3,566" is
 * exactly the document that gets misread in a meeting.
 */

import { wbsLevelColours } from "../table/wbsLevels";
import { useMemo } from "react";
import { createPortal } from "react-dom";

import type { DateDomain } from "../table/dateScale";
import type { AxisTick } from "../table/axisTicks";
import { splitLeading, type ScheduleColumn } from "../table/columns";
import type { FlatRow } from "../table/flattenTree";
import { barColor, barOutline, isMilestoneBar } from "../table/barStyle";
import { isCritical } from "../activityStatus";
import { colourHex, type ColourMap } from "../activityColours";
import { barBox, datePercent, thinTicks } from "./printGeometry";
import { MAX_PRINTED_LINES, computePrintLines, type PrintLineSegment } from "./printLines";

/** Roughly how many date labels fit across a printed timeline column before
 * they collide. Deliberately a count rather than a pixel spacing: at print
 * time the pixel width is the browser's business, not ours, which is the whole
 * reason this renderer works on any paper size. Tuned for the ~40% of a
 * landscape page the timeline typically gets. */
const MAX_PRINTED_TICK_LABELS = 8;

/** Row height on paper, in points. Points rather than pixels because this is a
 * print-only stylesheet and points are the unit the page is actually measured
 * in - 14pt is a legible line that fits ~50 rows to a landscape A4 sheet. */
const ROW_HEIGHT_PT = 14;

interface PrintViewProps {
  rows: FlatRow[];
  domain: DateDomain | null;
  /** Visible data columns, already in the user's chosen order. The leading
   * identifier is split out of this list here rather than by the caller, so
   * every consumer of the list agrees on where it goes. */
  columns: ScheduleColumn[];
  /** Percentage of the table width for the label column and the timeline. */
  labelPct: number;
  timelinePct: number;
  /** Percentage per column, keyed by column id - derived from the widths the
   * user has actually dragged on screen, so a widened column prints wider.
   * Absent entries fall back to the column's own constant. */
  columnWidthsPct?: Record<string, number>;
  /** Ticks already expressed as percentages of the cell. */
  ticks: AxisTick[];
  dataDate?: string | null;
  colours: ColourMap;
  /** Draw relationship lines, following the same toggle as the screen. */
  showLogic?: boolean;
  /** Repeated at the top of every page - see the note above on why it lives
   * inside the table rather than before it. */
  header?: React.ReactNode;
  /** Repeated at the foot of every page. */
  footer?: React.ReactNode;
  /** Supplied only while the on-screen preview is showing, never during a
   * real print - the control must not reach the paper. */
  onExitPreview?: () => void;
}

export function PrintView({
  rows,
  domain,
  columns,
  labelPct,
  timelinePct,
  columnWidthsPct,
  ticks,
  dataDate,
  colours,
  showLogic = false,
  header,
  footer,
  onExitPreview,
}: PrintViewProps) {
  const labelledTicks = thinTicks(ticks, MAX_PRINTED_TICK_LABELS);
  // Cut into per-row pieces so the lines paginate with the table - printLines.ts
  // explains why an overlay cannot. Only computed when logic lines are on and
  // there are dates to draw against.
  const lines = useMemo(
    () => (domain && showLogic ? computePrintLines(rows, domain) : null),
    [domain, showLogic, rows],
  );
  const dataDatePct = domain && dataDate ? datePercent(dataDate, domain) : null;
  // Every column plus the label, and the timeline only when there is a domain
  // to draw it against - a dateless schedule prints as a plain table rather
  // than a table with one permanently empty column.
  // The identifier prints to the left of the name, matching the grid.
  // Split here from the same helper the grid and the export use, so the
  // sheet cannot put it somewhere the screen did not.
  const { leading, trailing } = splitLeading(columns);
  const columnCount = 1 + columns.length + (domain ? 1 : 0);

  // Portalled to <body>, outside the app's DOM tree, and the print stylesheet
  // then hides the app rather than listing what to hide. That inversion is the
  // fix for a whole class of bug rather than one instance of it: while print
  // exclusion was an allowlist of `gv-no-print` classes, anything nobody
  // remembered to tag printed - the Views panel, the activity detail panel and
  // the relationship-line overlay all leaked onto the paper that way. Being a
  // top-level element also removes every ancestor's layout, overflow and
  // stacking context from between this table and the page.
  return createPortal(
    <>
      {onExitPreview && (
        <div className="gv-preview-only gv-preview-bar">
          <span>
            Print preview - this is what will print. Paper size and orientation come from the print dialog.
          </span>
          <button className="gv-button gv-button-secondary" onClick={onExitPreview}>
            Exit preview
          </button>
        </div>
      )}
      <table className="gv-print-table">
      <colgroup>
        {leading && (
          <col style={{ width: `${columnWidthsPct?.[leading.id] ?? leading.printWidthPct}%` }} />
        )}
        <col style={{ width: `${labelPct}%` }} />
        {trailing.map((column) => (
          <col
            key={column.id}
            style={{ width: `${columnWidthsPct?.[column.id] ?? column.printWidthPct}%` }}
          />
        ))}
        {domain && <col style={{ width: `${timelinePct}%` }} />}
      </colgroup>

      <thead>
        {header && (
          <tr>
            <th colSpan={columnCount} className="gv-print-meta">
              {header}
              {/* Said on the sheet rather than left to be inferred from an
                  empty chart: the reader has to know the logic is missing by
                  choice, not that this programme has none. */}
              {lines?.capped && (
                <div className="gv-print-note">
                  Logic lines omitted: {lines.total.toLocaleString()} relationships is past the{" "}
                  {MAX_PRINTED_LINES.toLocaleString()} that stay legible in print. Filter or collapse to show them.
                </div>
              )}
            </th>
          </tr>
        )}
        <tr>
          {leading && <th className="gv-print-th">{leading.name}</th>}
          <th className="gv-print-th">Activity / Group</th>
          {trailing.map((column) => (
            <th key={column.id} className="gv-print-th" style={{ textAlign: column.alignRight ? "right" : "left" }}>
              {column.name}
            </th>
          ))}
          {domain && (
            <th className="gv-print-th">
              <div className="gv-print-ruler">
              {labelledTicks.map((tick, i) => (
                // Positioned by percentage exactly like the bars below, so a
                // label always sits over the dates it names however wide the
                // page turns out to be.
                <span key={i} className="gv-print-tick" style={{ left: `${tick.x}%` }}>
                  {tick.label}
                </span>
              ))}
              </div>
            </th>
          )}
        </tr>
      </thead>

      <tbody>
        {rows.map((row, index) => (
          <PrintRow
            key={row.kind === "activity" ? `a:${row.activity.activityId}` : `g:${row.node.id}`}
            row={row}
            leading={leading}
            trailing={trailing}
            domain={domain}
            ticks={ticks}
            dataDatePct={dataDatePct}
            colours={colours}
            lineSegments={lines?.byRow.get(index)}
          />
        ))}
      </tbody>

      {footer && (
        <tfoot>
          <tr>
            <td colSpan={columnCount} className="gv-print-foot">
              {footer}
            </td>
          </tr>
        </tfoot>
      )}
      </table>
    </>,
    document.body,
  );
}

function PrintRow({
  row,
  leading,
  trailing,
  domain,
  ticks,
  dataDatePct,
  colours,
  lineSegments,
}: {
  row: FlatRow;
  leading: ScheduleColumn | null;
  trailing: ScheduleColumn[];
  domain: DateDomain | null;
  ticks: AxisTick[];
  dataDatePct: number | null;
  colours: ColourMap;
  lineSegments?: PrintLineSegment[];
}) {
  const isGroup = row.kind === "group";
  const bars = isGroup ? row.node.summaryBars : row.activity.bars ?? [];
  const manualColour = isGroup ? null : colourHex(colours[row.activity.activityId]);

  return (
    <tr
      className={isGroup ? "gv-print-row gv-print-row-group" : "gv-print-row"}
      style={{
        height: `${ROW_HEIGHT_PT}pt`,
        // The same level colours as on screen, so paper shows the hierarchy too.
        background:
          row.kind === "group" && row.node.groupedBy === "WBS"
            ? wbsLevelColours(row.depth).band
            : undefined,
      }}
    >
      {/* The identifier, to the left of the name it identifies. Blank on a
          group row, which has no activity id - the column's own value()
          already returns "" there, so this needs no special case. */}
      {leading && <td className="gv-print-td">{leading.value(row)}</td>}
      <td className="gv-print-td gv-print-label">
        {/* Indent by depth, so the WBS or code hierarchy is as readable on
            paper as it is on screen - a flat list of 200 activity names with
            no structure is not the same document. em rather than px so the
            indent scales with whatever the print font resolves to. */}
        <span style={{ paddingLeft: `${row.depth * 1.1}em` }}>
          {isGroup ? (
            <>
              <strong>{row.node.label}</strong>
              {row.node.groupedBy !== "WBS" && <span className="gv-print-dim"> · {row.node.groupedBy}</span>}
            </>
          ) : (
            <>
              {manualColour && <span className="gv-print-swatch" style={{ background: manualColour }} />}
              {/* The id is prefixed here only when it has no column of its
                  own, which mirrors the grid's label cell. Printing it in
                  both places wastes the narrowest column on the sheet
                  repeating itself. */}
              {!leading && row.activity.activityId}
              {row.activity.activityName
                ? leading
                  ? row.activity.activityName
                  : ` - ${row.activity.activityName}`
                : ""}
            </>
          )}
        </span>
      </td>

      {trailing.map((column) => (
        <td
          key={column.id}
          className="gv-print-td"
          style={{ textAlign: column.alignRight ? "right" : "left" }}
        >
          {column.value(row)}
        </td>
      ))}

      {domain && (
        <td className="gv-print-td gv-print-timeline-cell">
          <div className="gv-print-timeline">
          {/* Gridlines first so bars draw over them. Every tick gets one -
              a hairline never collides with another hairline, which is why
              only the *labels* are thinned. */}
          {ticks.map((tick, i) => (
            <span key={`g${i}`} className="gv-print-gridline" style={{ left: `${tick.x}%` }} />
          ))}
          {dataDatePct !== null && (
            <span className="gv-print-datadate" style={{ left: `${dataDatePct}%` }} />
          )}
          {/* Before the bars, so a bar is never obscured by the logic
              arriving at it. On screen the lines are an overlay on top,
              which is right there because they can be toggled off in a
              second; on paper the bars are the thing being read and the
              logic is context, so the stacking is reversed deliberately. */}
          {lineSegments?.map((segment, i) => (
            <PrintLine key={`l${i}`} segment={segment} />
          ))}
          {bars.map((bar, i) => (
            <PrintBar
              key={`${bar.role}-${i}`}
              row={row}
              bar={bar}
              index={i}
              domain={domain}
              manualColour={manualColour}
            />
          ))}
          </div>
        </td>
      )}
    </tr>
  );
}

function PrintBar({
  row,
  bar,
  index,
  domain,
  manualColour,
}: {
  row: FlatRow;
  bar: { role: string; start: string | null; finish: string | null };
  index: number;
  domain: DateDomain;
  manualColour: string | null;
}) {
  const box = barBox(bar.start, bar.finish, domain);
  if (box === null) return null;

  const isGroup = row.kind === "group";
  const activityType = isGroup ? null : row.activity.activityType;
  const comparisonStatus = isGroup ? undefined : row.activity.comparisonStatus;
  const isCriticalRow = !isGroup && isCritical(row.activity);
  const milestone = !isGroup && isMilestoneBar(activityType, bar.start, bar.finish);

  // The manual colour applies to the current bar only, never the baseline one -
  // a baseline bar is where the activity *was* planned, and painting both the
  // same colour would make one activity look like two coloured things.
  const overridden = manualColour !== null && bar.role !== "baseline";
  const colour = overridden ? manualColour! : barColor(isGroup, milestone, comparisonStatus, bar.role);
  const outline = barOutline(isCriticalRow, overridden, comparisonStatus);

  if (milestone) {
    return (
      <span
        className="gv-print-milestone"
        style={{ left: `${box.leftPct}%`, background: colour, outline, outlineOffset: outline ? -1 : undefined }}
      />
    );
  }

  const progressPct = isGroup ? null : row.activity.percentComplete;
  const showProgress = !isGroup && progressPct != null && progressPct > 0 && bar.role === "current";

  return (
    <span
      className={isGroup ? "gv-print-bar gv-print-bar-group" : "gv-print-bar"}
      style={{
        left: `${box.leftPct}%`,
        width: `${box.widthPct}%`,
        // Two bars on one row (baseline and current) stack rather than
        // overlap, the same as on screen.
        top: isGroup ? undefined : `${2 + index * 5}pt`,
        background: colour,
        outline,
        outlineOffset: outline ? -1 : undefined,
      }}
    >
      {showProgress && (
        <span className="gv-print-progress" style={{ width: `${Math.min(100, progressPct)}%` }} />
      )}
    </span>
  );
}

/**
 * One segment of a relationship line, inside the row that owns it.
 *
 * Plain absolutely-positioned spans rather than SVG: an `<svg>` would be a
 * single element per row that the browser sizes independently of the row's own
 * height, and the whole point of the per-row decomposition (printLines.ts) is
 * that the pieces move with their row when the table paginates. Spans inherit
 * that for free.
 */
function PrintLine({ segment }: { segment: PrintLineSegment }) {
  const top = `${segment.y1 * 100}%`;

  if (segment.kind === "v") {
    return (
      <span
        className="gv-print-line-v"
        style={{ left: `${segment.x1Pct}%`, top, height: `${(segment.y2 - segment.y1) * 100}%` }}
      />
    );
  }

  return (
    <>
      <span
        className="gv-print-line-h"
        style={{ left: `${segment.x1Pct}%`, top, width: `${segment.x2Pct - segment.x1Pct}%` }}
      />
      {segment.arrow && (
        <span
          className={`gv-print-arrow gv-print-arrow-${segment.arrow}`}
          // Anchored at whichever end the line is travelling toward, which is
          // the successor's bar - not simply the right-hand end, since a
          // successor can start earlier than its predecessor finishes.
          style={{ left: `${segment.arrow === "right" ? segment.x2Pct : segment.x1Pct}%`, top }}
        />
      )}
    </>
  );
}
