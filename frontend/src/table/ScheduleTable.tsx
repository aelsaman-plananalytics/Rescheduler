/**
 * Expandable/collapsible virtualized table over a GroupNode tree, with Gantt
 * bars as one more column (development-phases.md Phase 4).
 *
 * Deliberately does not use AG Grid's own row-grouping or tree-data
 * features - this component only ever renders whatever flat row list
 * flattenTree() gives it. Reaching for AG Grid's native grouping here would
 * mean two systems that both think they own "what groups with what",
 * which is exactly the coupling the project's core rule warns against.
 *
 * The Gantt bars began as a custom cell renderer in a "Timeline" column of
 * this same grid, to avoid the scroll-sync logic a second pane needs. They
 * are now a pane of their own (GanttPane), scroll-synced here, because a
 * column of this grid could not have a width of its own: AG Grid renders a
 * pinned section in full, so the chart was only ever what the table left
 * over and widening a data column took that width off the chart.
 * GanttPane's module comment has the detail; paneWidths.ts divides them.
 */

import { formatDate, formatDateRange } from "../dates";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { AgGridReact } from "ag-grid-react";
import type { ColDef, GridApi, ICellRendererParams } from "ag-grid-community";
import "ag-grid-community/styles/ag-grid.css";
import "ag-grid-community/styles/ag-theme-quartz.css";

import type { Activity, GroupNode } from "../grouping/types";
import { flattenTree, type FlatRow } from "./flattenTree";
import type { GroupComparator } from "./sortKeys";
import { computeDateDomain, dateToX, type DateDomain } from "./dateScale";
import {
  MIN_GANTT_PANE,
  clampTablePaneWidth,
  defaultTablePaneWidth,
} from "./paneWidths";
import { computeTimelineWidth, ZOOM_LEVELS } from "./zoomLevels";
import { computeAxisTicks, printAxisZoom, selectLabeledTicks, type AxisTick } from "./axisTicks";
import { computeRelationshipLines, visibleLines } from "./relationshipLines";
import { availableLevels, collapsedIdsForLevel } from "./expandToLevel";
import { isCritical } from "../activityStatus";
import { colourHex, type ColourMap } from "../activityColours";
import { PRINT_ROW_LIMIT, estimatedPageCount } from "./print";
import {
  BASELINE_COLUMN_NAMES,
  LABEL_COLUMN_PRINT_PCT,
  LEADING_COLUMN_ID,
  SCHEDULE_COLUMNS,
  printLayout,
  printTimelinePct,
  type ScheduleColumn,
} from "./columns";
import { extendDomainToFill } from "../print/printGeometry";
import { PrintView } from "../print/PrintView";
import { buildCsv, downloadCsv, exportFilename } from "../export/csv";
import { GanttPane } from "./GanttPane";
import { wbsLevelColours } from "./wbsLevels";
import {
  activityIdsUnderGroup,
  addAll,
  allSelected,
  removeAll,
  selectRange,
  someSelected,
  toggle as toggleSelect,
  visibleActivityIds,
  EMPTY_SELECTION,
  type Selection,
} from "./selection";

// Using the monolithic "ag-grid-community" package, which auto-registers its
// modules (ClientSideRowModel etc.) internally - an explicit
// ModuleRegistry.registerModules() call here would be redundant and AG Grid
// treats it as "mixing modules and packages" even when both come from the
// same package.

const LABEL_COL_WIDTH = 280;
/** The label column's name in the Columns menu. It cannot be hidden, but it
 * can be unfrozen like any other. */
const LABEL_NAME = "Activity / Group";
/** Frozen until the user says otherwise: what identifies a row. */
const DEFAULT_FROZEN = ["Activity ID", LABEL_NAME];

/** Room the table must have beside the frozen identity columns before they
 * are frozen at all - enough to show at least one data column. */
const MIN_UNPINNED_ROOM = 120;
// Shared by the grid itself and by the relationship-line overlay, which has
// to compute a row's y position arithmetically (from its index) rather than
// by measuring the DOM - at 20,000 activities most rows a line touches are
// not rendered at all.
const ROW_HEIGHT = 34;
const HEADER_HEIGHT = 40;
/**
 * The grid's height when the caller does not state one.
 *
 * A default, and nothing else. Everything that needs the viewport's height
 * reads `heightPx` - the chart's pane, the relationship-line window and the
 * wheel's scroll clamp all did read this constant, so a taller grid left the
 * chart 600px tall beside a table that was not.
 */
const GRID_HEIGHT = 600;
/** The draggable divider between the table and the chart. */
const SPLITTER_WIDTH = 6;
/**
 * Extra height the chart's ruler needs so its rows line up with the table's.
 *
 * Measured rather than guessed: AG Grid renders its header one pixel taller
 * than `headerHeight` because of the header's own bottom border, and the grid
 * wrapper adds another pixel of border above it - so the table's first row
 * starts at y=42 while a 40px ruler put the chart's first row at y=40. Every
 * bar sat two pixels above its activity's name, uniformly, which is the kind
 * of thing that reads as "slightly wrong" without ever looking like a bug.
 */
const GANTT_HEADER_OFFSET = 2;
/** Neither pane may be dragged away entirely: a chart with no activity names
 * and a table with no chart are both useless, and a zero-width pane cannot be
 * grabbed to undo the drag. */

/**
 * Every hideable data column, as one list carrying both its width and its
 * definition. The Activity/Group column is deliberately absent: it is the
 * row's identity, and hiding it would leave rows unidentifiable. Timeline
 * is absent for the same kind of reason - it is the Gantt.
 *
 * Each def declares `initialWidth`, not `width`. That distinction is what
 * makes column resizing work at all: `columnDefs` is rebuilt whenever zoom,
 * ticks, or column visibility change, and AG Grid re-applies a declared
 * `width` every time it receives new defs - silently reverting whatever the
 * user had dragged. `initialWidth` is applied once and then left alone. The
 * Timeline column keeps `width` deliberately, since its size is program-
 * controlled by the zoom level rather than by the user.
 *
 * The `width` field on this list is the pre-measurement fallback for the
 * pinned-width sum only; once the grid has rendered, that sum is measured
 * from the DOM instead (see measurePinnedWidth).
 *
 * Every def also carries an explicit stable `colId`. Without one AG Grid
 * auto-generates ids and regenerates them on each rebuild (observed climbing
 * 1-6 then 9-14), so it treats the same column as a brand-new one and
 * re-applies `initialWidth` - losing a user's resize after enough rebuilds.
 * A stable id is what makes column identity survive a rebuild at all.
 *
 * Float and % complete are blank on group rows rather than rolled up:
 * unlike dates (where earliest-start/latest-finish is a real, meaningful
 * span), there is no correct aggregate for a group's float or progress - a
 * mean would be arithmetic nonsense across activities of different
 * durations, and a min/max would silently present one child's value as the
 * group's own.
 */
const OPTIONAL_COLUMNS: Array<{ name: string; width: number; column: ScheduleColumn; def: ColDef<FlatRow> }> =
  SCHEDULE_COLUMNS.map((column) => ({
    name: column.name,
    width: column.widthPx,
    // Carried through so the printed table can be built from the same
    // definition, in the same order, with the same visibility.
    column,
    def: {
      colId: column.id,
      headerName: column.name,
      initialWidth: column.widthPx,
      ...(column.alignRight ? { type: "rightAligned" } : {}),
      // One already-formatted string from columns.ts rather than a
      // valueGetter here plus a valueFormatter there. The printed sheet reads
      // the same function, so a Float that shows "12d" on screen cannot print
      // as "12" - which is exactly what happened while the two renderers had
      // their own copies of this logic.
      valueGetter: (p) => column.value(p.data!),
      ...(column.id === "float"
        ? {
            cellStyle: (p: { data?: FlatRow }) =>
              p.data?.kind === "activity" && isCritical(p.data.activity)
                ? { color: "var(--gv-danger)", fontWeight: 500 }
                : null,
          }
        : {}),
    } as ColDef<FlatRow>,
  }));
/** Summed from the columns actually visible - used only as the initial
 * value before the real width has been measured from the DOM. Once the grid
 * has rendered, measurement wins, because a user-dragged column changes its
 * real width with no corresponding change to these constants. */
function pinnedWidthOf(hiddenColumns: Set<string>): number {
  return (
    LABEL_COL_WIDTH +
    OPTIONAL_COLUMNS.filter((c) => !hiddenColumns.has(c.name)).reduce((sum, c) => sum + c.width, 0)
  );
}

export interface ToolbarSlots {
  outline: HTMLElement | null;
  columns: HTMLElement | null;
  export: HTMLElement | null;
}

interface ScheduleTableProps {
  groups: GroupNode[];
  activities: Activity[];
  /** P6's Data Date (PROJECT.last_recalc_date) - the schedule's status/
   * as-of date, drawn as a vertical line across the Timeline column.
   * Optional: plenty of real exports (and most fixtures) have no PROJECT
   * table at all, which is a normal case, not an error. */
  dataDate?: string | null;
  /** Sort order for activities directly under each group - see flattenTree.ts. */
  sortActivities?: (a: Activity, b: Activity) => number;
  /** Sort order for sibling groups, by the same keys - see flattenTree.ts. */
  sortGroups?: GroupComparator;
  /** Time-scale zoom (development-phases.md Phase 5) - a key into ZOOM_LEVELS. */
  zoomLevel?: string;
  /** Called when an activity row (not a group row) is clicked - the detail
   * panel itself is an App-level concern, not this component's; this just
   * reports the click, the same way sort/zoom config is built one level up. */
  onActivityClick?: (activity: Activity) => void;
  /** Activity ID -> palette id (activityColours.ts). */
  colours?: ColourMap;
  /**
   * Selection lives in App, but the *gestures* live here, because both of the
   * interesting ones need something only this component has: a shift-click
   * range means "the rows between these two on screen", and that ordering is
   * this component's flattened row list. So App owns the set and this
   * component reports the next one.
   */
  selection?: Selection;
  onSelectionChange?: (next: Selection) => void;
  /** Adds the tick column. Off by default so the ordinary reading view is
   * not carrying a column that does nothing until the user opens Views. */
  selectionEnabled?: boolean;
  /**
   * Repeated at the top and foot of every printed page.
   *
   * Passed in rather than rendered by App above the table because repeating
   * per page requires being inside the table's own thead/tfoot - a block
   * placed before the table appears once, on page one, and every page after
   * that is unlabelled bars. App owns the content (project name, data date,
   * filter counts); this component owns where it has to sit.
   */
  printHeader?: React.ReactNode;
  printFooter?: React.ReactNode;
  /**
   * Show the print layout on screen.
   *
   * Exists because print-only output cannot be inspected, and that is not a
   * minor inconvenience here - it is why a blank sheet shipped twice.
   * Simulating a beforeprint event and measuring the DOM reported correct
   * widths, correct row counts and correct layout classes while the actual
   * printed page was empty. This renders exactly what will print, on screen,
   * where it can be looked at.
   */
  printPreview?: boolean;
  onExitPrintPreview?: () => void;
  /** Where to draw the table's own controls. Given, each set joins its
   * group in the toolbar above the table - the outline controls, the Columns
   * menu, and Export next to Print - instead of a second strip of their own.
   * Absent, they all sit above the grid as before. */
  toolbarSlots?: ToolbarSlots;
  /** Whether a baseline comparison is loaded. Only decides the *initial*
   * visibility of the baseline columns - they stay in the Columns menu
   * either way, because a column that disappears entirely is one nobody can
   * find again. */
  showBaselineColumns?: boolean;
  /** Project name, used only to name an exported file. Plain text rather
   * than reusing printHeader, which is a ReactNode and cannot be put in a
   * filename. */
  exportTitle?: string | null;
  /** Forwarded to the chart: dragging a bar pushes or pulls an activity by
   * whole days. Absent in a read-only view, which leaves the bars inert. */
  onPush?: (activityId: string, days: number) => void;
  /** Height of the grid box. A constant in the viewer this came from, where
   * the page scrolled; here the window is the frame and the grid fills it,
   * so the chart does not scroll out of view to read the panel beside it.
   * Defaults to the original so nothing else has to care. */
  heightPx?: number;
}

/** WBS is the structural dimension (a real tree) - its group rows get a
 * neutral left accent bar and a tinted background, reading as "structure".
 * An Activity Code dimension is a flat tag, not a tree - its group rows get
 * a soft accent-colored pill badge instead, reading as "tag", so the two
 * are told apart at a glance while scanning, not just by suffix text. */
function makeLabelCell(colours: ColourMap, showIdInLabel: boolean) {
  return function LabelCell(params: ICellRendererParams<FlatRow>) {
    const row = params.data!;
    const indent = row.depth * 20;

    if (row.kind === "activity") {
      // A manual colour also shows as a stripe here, not only on the bar.
      // Two reasons: the Gantt can be scrolled far from the label column on a
      // long programme, and a dateless schedule has no bars at all - a
      // colouring that vanished on those files would be a colouring the user
      // could not trust.
      const stripe = colourHex(colours[row.activity.activityId]);
      return (
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            paddingLeft: indent + 20 - (stripe ? 6 : 0),
            fontSize: 13,
            color: "var(--gv-text-primary)",
          }}
        >
          {stripe && (
            <span
              aria-hidden
              style={{ width: 3, height: 16, borderRadius: 2, background: stripe, flex: "0 0 auto" }}
            />
          )}
          {/* The id is prefixed here only when the Activity ID column is
              hidden. With that column visible this would print the same
              value twice in the two widest columns; with it hidden, dropping
              it would leave rows identified by a name that is not
              necessarily unique. Adaptive rather than duplicated, so the id
              is always exactly once on the row. */}
          <span>
            {showIdInLabel ? row.activity.activityId : ""}
            {showIdInLabel && row.activity.activityName ? " - " : ""}
            {row.activity.activityName ?? (showIdInLabel ? "" : row.activity.activityId)}
          </span>
        </span>
      );
    }
    return <GroupLabel row={row} indent={indent} />;
  };
}

function GroupLabel({ row, indent }: { row: Extract<FlatRow, { kind: "group" }>; indent: number }) {
  const isWbs = row.node.groupedBy === "WBS";
  const level = wbsLevelColours(row.depth);

  return (
    <div
      style={{
        height: "100%",
        width: "100%",
        display: "flex",
        alignItems: "center",
        marginLeft: -16,
        paddingLeft: isWbs ? 12 : 16,
        borderLeft: isWbs ? `4px solid ${level.edge}` : "4px solid transparent",
        background: isWbs ? level.band : "transparent",
        cursor: row.hasChildren ? "pointer" : "default",
      }}
    >
      <span style={{ paddingLeft: indent, display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ color: "var(--gv-text-muted)", display: "inline-block", width: 10, fontSize: 11 }}>
          {row.hasChildren ? (row.collapsed ? "▶" : "▼") : ""}
        </span>
        <span style={{ fontWeight: 500, fontSize: 13, color: "var(--gv-text-primary)" }}>{row.node.label}</span>
        {isWbs ? (
          <span style={{ fontSize: 11, color: "var(--gv-text-muted)" }}>WBS</span>
        ) : (
          <span
            style={{
              fontSize: 11,
              fontWeight: 500,
              color: "var(--gv-accent-hover)",
              background: "var(--gv-accent-tint)",
              borderRadius: 10,
              padding: "2px 8px",
            }}
          >
            {row.node.groupedBy}
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * The tick column. Marked with `data-gv-select` so the row-click handler can
 * tell a tick from a click on the row itself and not open the detail panel
 * over the top of the panel the user is working in - AG Grid fires
 * onRowClicked for a click anywhere in the row, including on this checkbox.
 */
function makeSelectCell(
  selection: Selection,
  groups: GroupNode[],
  onSelectActivity: (activityId: string, shiftKey: boolean) => void,
  onSelectGroup: (groupId: string) => void,
) {
  return function SelectCell(params: ICellRendererParams<FlatRow>) {
    const row = params.data!;

    if (row.kind === "activity") {
      const checked = selection.has(row.activity.activityId);
      return (
        <span data-gv-select style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
          <input
            type="checkbox"
            checked={checked}
            aria-label={`Select ${row.activity.activityId}`}
            // onClick, not onChange: only the mouse event carries shiftKey,
            // which is what makes range selection possible at all.
            onClick={(e) => onSelectActivity(row.activity.activityId, e.shiftKey)}
            onChange={() => {}}
          />
        </span>
      );
    }

    const ids = activityIdsUnderGroup(row.node.id, groups);
    const all = allSelected(ids, selection);
    const some = !all && someSelected(ids, selection);
    return (
      <span data-gv-select style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
        <input
          type="checkbox"
          checked={all}
          // Indeterminate is not a React prop, so it has to be set on the
          // node. Without it a part-selected group looks identical to an
          // untouched one, and the user cannot see that ticking it will add
          // rather than remove.
          ref={(el) => {
            if (el) el.indeterminate = some;
          }}
          aria-label={`Select all ${ids.length} activities under ${row.node.label}`}
          onChange={() => onSelectGroup(row.node.id)}
        />
      </span>
    );
  };
}

/** A milestone renders as a diamond, not a rectangular bar - detected by
 * zero duration (start === finish), the actual real-world signal, checked
 * *in addition to* the activityType label rather than instead of it: a
 * label typo or an untyped zero-duration activity should still get a
 * diamond, and this is more robust than trusting the label alone. */
function isMilestoneBar(activityType: string | null | undefined, start: string | null, finish: string | null): boolean {
  if (start !== null && finish !== null && start === finish) return true;
  return !!activityType && activityType.includes("Milestone");
}

const ROLE_COLORS: Record<string, string> = { baseline: "var(--gv-baseline)", current: "var(--gv-accent)" };
const MILESTONE_COLOR = "var(--gv-milestone)";
/** Distinct from the Data Date marker's red so a deleted-activity bar is
 * never mistaken for that vertical line. */
const STATUS_COLORS = { added: "var(--gv-success)", deleted: "var(--gv-danger)" } as const;

/** Baseline/current bars are colored by role (gray/blue, the pre-existing
 * palette repurposed - decisions.md Phase 6); an ordinary milestone stays
 * its existing amber regardless of role, unchanged from before comparison
 * existed. An added/deleted activity's bar (or milestone) is colored by
 * that status instead, overriding either default - comparisonStatus is the
 * more important thing to see at a glance in a busy schedule, and each
 * status only ever has one bar anyway (added has no baseline side, deleted
 * has no current side), so no role/milestone distinction is lost by
 * overriding it. Group summary bars have no single comparisonStatus (they
 * roll up many activities), so they always use the role color. */
function barColor(isGroup: boolean, isMilestone: boolean, comparisonStatus: Activity["comparisonStatus"], role: string): string {
  if (!isGroup && (comparisonStatus === "added" || comparisonStatus === "deleted")) {
    return STATUS_COLORS[comparisonStatus];
  }
  if (isMilestone) return MILESTONE_COLOR;
  return ROLE_COLORS[role] ?? ROLE_COLORS.current;
}

/**
 * Which outline a bar gets, and why there is a priority order.
 *
 * Fill is a contested channel. It normally carries role or comparison
 * status, and a manual colour deliberately takes it over - the user painted
 * these activities precisely so they would stand out. That would silently
 * discard the added/deleted signal, so when a colour has overridden the
 * fill, the comparison status moves to the outline instead of disappearing.
 *
 * Critical still wins the outline outright when both apply. It is the more
 * consequential fact (a slipped critical activity moves the project end
 * date, a renamed-or-new one does not), the comparison status is still in
 * the bar's tooltip and in the summary counts above the table, and stacking
 * two outlines on a 12px bar reads as a smudge rather than as two facts.
 */
function barOutline(isCriticalRow: boolean, overridden: boolean, comparisonStatus: Activity["comparisonStatus"]): string | undefined {
  if (isCriticalRow) return "1.5px solid var(--gv-text-primary)";
  if (overridden && (comparisonStatus === "added" || comparisonStatus === "deleted")) {
    return `1.5px solid ${STATUS_COLORS[comparisonStatus]}`;
  }
  return undefined;
}

/** Faint vertical lines at the same x-positions as the ruler's tick labels,
 * drawn behind the bars - lets you trace a bar's edge back up to a date
 * without having to read the pinned Start/Finish text columns instead. */
function GridLines({ ticks }: { ticks: AxisTick[] }) {
  return (
    <>
      {ticks.map((tick, i) => (
        <div
          key={i}
          style={{ position: "absolute", left: tick.x, top: 0, bottom: 0, width: 1, background: "var(--gv-row-hairline)" }}
        />
      ))}
    </>
  );
}

/** Custom header for the Timeline column - the date-scale ruler itself.
 * AG Grid headers are otherwise just column titles; this one needs real
 * tick labels positioned by date, so it's a cellRenderer-style component
 * rather than plain headerName text. Labels are pre-thinned by the caller
 * (selectLabeledTicks) - a real schedule at "Days" zoom can pack more
 * ticks than a label is pixels wide, and rendering every one garbles into
 * overlapping text; a tick mark itself (the border) still gets drawn for
 * every labeled tick actually rendered here, just not for every period.
 * The ticks are positioned against this same columnWidthPx, so the ruler
 * spans the whole column - it used to stop wherever the last activity fell,
 * leaving the timescale ending part way across with blank space after it. See
 * chartDomain for how that is achieved without stretching the bars. */
function makeTimelineHeader(labeledTicks: AxisTick[], columnWidthPx: number) {
  return function TimelineHeader() {
    return (
      <div style={{ position: "relative", height: "100%", width: columnWidthPx }}>
        {labeledTicks.map((tick, i) => (
          <div key={i} style={{ position: "absolute", left: tick.x, top: 0, bottom: 0, borderLeft: "1px solid var(--gv-border)" }}>
            <span
              style={{
                position: "absolute",
                left: 4,
                top: "50%",
                transform: "translateY(-50%)",
                fontSize: 11,
                fontWeight: 500,
                color: "var(--gv-text-secondary)",
                whiteSpace: "nowrap",
              }}
            >
              {tick.label}
            </span>
          </div>
        ))}
      </div>
    );
  };
}

/**
 * One cell renderer per column instance, closing over the current date
 * domain - which is `chartDomain`, the activities' span extended to fill the
 * column, not the raw activity span.
 *
 * One width, used for everything: bars, gridlines and the Data Date line all
 * position against columnWidthPx. That is safe *because* the domain was
 * extended in the same proportion, so the fixed pixels-per-day meaning of
 * zoom survives - "Days" is still 30 real pixels per day (development-
 * phases.md Phase 5's tested "Days is wider than Quarters" guarantee).
 *
 * Two earlier approaches failed and are worth not repeating. Stretching bar
 * positions to fill the column broke zoom outright. Keeping the short domain
 * and padding the wrapper wider than the bars preserved zoom but left the
 * ruler stopping at the last activity with dead space after it. Extending the
 * axis gets both.
 */
function makeGanttBarCell(
  domain: DateDomain,
  columnWidthPx: number,
  ticks: AxisTick[],
  colours: ColourMap,
  dataDate?: string | null,
) {
  const dataDateX = dataDate !== undefined && dataDate !== null ? dateToX(dataDate, domain, columnWidthPx) : null;

  return function GanttBarCell(params: ICellRendererParams<FlatRow>) {
    const row = params.data!;
    const isGroup = row.kind === "group";
    const bars = isGroup ? row.node.summaryBars : row.activity.bars ?? [];
    const activityType = isGroup ? null : row.activity.activityType;
    const comparisonStatus = isGroup ? undefined : row.activity.comparisonStatus;
    const isCriticalRow = !isGroup && isCritical(row.activity);
    // Group summary bars are never manually coloured: a group rolls up many
    // activities, which may be painted several different colours or none, so
    // there is no single honest answer for the group's own bar.
    const manualColour = isGroup ? null : colourHex(colours[row.activity.activityId]);
    const outline = barOutline(isCriticalRow, manualColour !== null, comparisonStatus);

    return (
      <div style={{ position: "relative", height: "100%", width: columnWidthPx }}>
        <GridLines ticks={ticks} />
        {bars.map((bar, i) => {
          const x1 = dateToX(bar.start, domain, columnWidthPx);
          const x2 = dateToX(bar.finish, domain, columnWidthPx);
          if (x1 === null || x2 === null) return null;

          const isMilestone = !isGroup && isMilestoneBar(activityType, bar.start, bar.finish);
          // The manual colour applies to the current bar only, never the
          // baseline one. A baseline bar is where the activity *was* planned,
          // so painting it the same colour would make one activity look like
          // two coloured things; keeping baseline grey is what lets the
          // variance still be read at a glance.
          const overrideThisBar = manualColour !== null && bar.role !== "baseline";
          const color = overrideThisBar ? manualColour! : barColor(isGroup, isMilestone, comparisonStatus, bar.role);
          const title = `${bar.role}${comparisonStatus ? ` (${comparisonStatus})` : ""}: ${formatDateRange(bar.start, bar.finish)}`;

          if (isMilestone) {
            return (
              <div
                key={`${bar.role}-${i}`}
                title={title}
                style={{
                  position: "absolute",
                  left: x1,
                  top: "50%",
                  width: 10,
                  height: 10,
                  marginLeft: -5,
                  marginTop: -5,
                  background: color,
                  transform: "rotate(45deg)",
                  // Milestones carry the critical outline too - a
                  // zero-float milestone (a contractual date with no slack)
                  // is exactly the kind of thing that most needs flagging,
                  // and this branch returning early is why it was initially
                  // missed while the rectangular-bar branch had it.
                  outline,
                  outlineOffset: outline ? -1 : undefined,
                }}
              />
            );
          }

          const barWidth = Math.max(2, x2 - x1);
          // Progress fill (brief section 14: "ideally show completed versus
          // remaining portions") - a darker inner bar covering percentComplete
          // of the width, drawn over the lighter full-duration bar rather than
          // as two separate bars, so the total duration stays readable as one
          // shape. Only for real activity bars: a group summary bar rolls up
          // many activities with different progress values, and a milestone
          // has no duration to fill.
          const progressPct = isGroup ? null : row.activity.percentComplete;
          const showProgress = !isGroup && progressPct != null && progressPct > 0 && bar.role === "current";

          return (
            <div
              key={`${bar.role}-${i}`}
              title={showProgress ? `${title} (${progressPct}% complete)` : title}
              style={{
                position: "absolute",
                left: x1,
                width: barWidth,
                top: isGroup ? "40%" : `${8 + i * 14}px`,
                height: isGroup ? "20%" : "12px",
                background: color,
                borderRadius: 3,
                // Critical activities (zero/negative total float) get a dark
                // outline rather than their own fill color - fill is already
                // carrying role and comparison status, and criticality is an
                // additional fact about an activity, not an alternative to
                // those. See barOutline for the full priority order.
                outline,
                outlineOffset: outline ? -1 : undefined,
              }}
            >
              {showProgress && (
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    bottom: 0,
                    width: `${Math.min(100, progressPct)}%`,
                    background: "rgba(0, 0, 0, 0.35)",
                    borderRadius: 3,
                  }}
                />
              )}
            </div>
          );
        })}
        {dataDateX !== null && (
          <div
            title={`Data Date: ${formatDate(dataDate)}`}
            style={{ position: "absolute", left: dataDateX, top: 0, bottom: 0, width: 1, background: "var(--gv-data-date)", zIndex: 1 }}
          />
        )}
      </div>
    );
  };
}

export function ScheduleTable({
  groups,
  activities,
  dataDate,
  sortActivities,
  sortGroups,
  zoomLevel = "Quarters",
  onActivityClick,
  colours = {},
  onPush,
  selection = EMPTY_SELECTION,
  onSelectionChange,
  selectionEnabled = false,
  printHeader,
  printFooter,
  printPreview = false,
  onExitPrintPreview,
  toolbarSlots,
  showBaselineColumns = false,
  exportTitle = null,
  heightPx = GRID_HEIGHT,
}: ScheduleTableProps) {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const toggleStartRef = useRef<number | null>(null);
  // Off by default, deliberately: on a real schedule the lines are dense
  // enough to obscure the bars they connect (P6 itself defaults them off),
  // and computing them is only worth paying for when logic is actually
  // being interrogated.
  const [showLogic, setShowLogic] = useState(false);
  /**
   * How far the table has scrolled vertically.
   *
   * The table owns vertical scrolling and the chart pane follows, which is
   * what keeps the two in step without any two-way sync to fight itself. Only
   * the vertical offset is shared - each pane scrolls horizontally on its own,
   * which is the point of splitting them.
   */
  const [scrollTop, setScrollTop] = useState(0);

  /**
   * Keeps the chart pane level with the table.
   *
   * Two channels, both events, no polling - and the redundancy is deliberate
   * rather than defensive clutter. AG Grid's own `onBodyScroll` is the
   * sanctioned notification and is what the relationship-line overlay used
   * before the panes were split, so it demonstrably fires for real user
   * scrolling. It did *not* fire for a programmatic `ensureIndexVisible`
   * (measured: the table moved from SYN-011806 to SYN-017576 while the shared
   * offset stayed at 0), which is exactly the path the chart's own wheel
   * handler takes. So a plain `scroll` listener on the viewport covers what
   * the callback misses.
   *
   * A frame-by-frame poll was tried instead and rejected: it cannot be
   * verified here at all, because requestAnimationFrame does not fire while
   * the page is not compositing, and a permanent timer to work around that is
   * a worse design than listening for the thing that already happens.
   */
  const syncScrollFromTable = useCallback((top: number) => {
    setScrollTop(top);
    // A real scroll supersedes wherever the wheel was heading, so the next
    // wheel starts from where the rows actually are.
    wheelTargetRef.current = top;
  }, []);

  /** Detaches the viewport scroll listener. Held in a ref because the
   * listener is attached from onGridReady - the one moment the element is
   * guaranteed to exist - rather than from an effect that would have to guess
   * when the grid had rebuilt. */
  const detachScrollListenerRef = useRef<(() => void) | null>(null);

  useEffect(() => () => detachScrollListenerRef.current?.(), []);

  const attachScrollListener = useCallback(() => {
    detachScrollListenerRef.current?.();
    const viewport = containerRef.current?.querySelector<HTMLElement>(".ag-body-viewport");
    if (!viewport) return;
    // No capture phase needed: the listener is on the scroller itself, and
    // scroll events do not bubble.
    const onScroll = () => syncScrollFromTable(viewport.scrollTop);
    viewport.addEventListener("scroll", onScroll, { passive: true });
    detachScrollListenerRef.current = () => viewport.removeEventListener("scroll", onScroll);
  }, [syncScrollFromTable]);
  // Baseline columns start hidden unless something is being compared: four
  // permanently empty columns pushing the Gantt off screen is the wrong
  // default. The table is remounted when a comparison loads or clears (its
  // key includes that), so this initialiser runs again and the columns
  // appear on their own.
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(
    () => new Set(showBaselineColumns ? [] : BASELINE_COLUMN_NAMES),
  );
  /**
   * The user's column order as colIds, or null while it is untouched.
   *
   * Needed because the `columnDefs` array order is authoritative to AG Grid
   * on every update: a drag updates AG Grid's internal column state, but the
   * next re-render re-asserts the declared order and silently reverts it
   * (confirmed - internal state said moved, the DOM said otherwise). Holding
   * the order here and building the defs in it means the declared order *is*
   * the user's order, so there is nothing to revert. Same shape of fix as
   * `initialWidth` for resizing and stable colIds for identity.
   */
  const [columnOrder, setColumnOrder] = useState<string[] | null>(null);

  /**
   * Columns frozen at the left, by name - ticked per column in the Columns
   * menu, like freezing panes in Excel. The Activity ID and name start frozen
   * because they identify the row, but on a narrow screen a planner may
   * rather keep Start and Finish in view and let the name scroll (Finley).
   */
  const [frozen, setFrozen] = useState<Set<string>>(() => new Set(DEFAULT_FROZEN));

  /**
   * Bumped to force a brand-new grid instance, discarding AG Grid's internal
   * column state (widths, order, pinning) along with it.
   *
   * The escape hatch for a layout the user has dragged into a state they did
   * not want. Widths and order live inside AG Grid rather than in this
   * component - deliberately, so a resize is not fought by a re-render - which
   * also means there is nothing here to reset. Remounting is the only honest
   * way to get back to the declared defaults, and until this existed a single
   * stray drag was unrecoverable short of clearing browser storage.
   */
  const [columnResetNonce, setColumnResetNonce] = useState(0);

  function resetColumns() {
    setColumnOrder(null);
    setHiddenColumns(new Set());
    setFrozen(new Set(DEFAULT_FROZEN));
    setTablePaneWidth(null);
    setColumnResetNonce((n) => n + 1);
  }

  /**
   * True only while the browser is producing print output.
   *
   * Driven from the window's own beforeprint/afterprint rather than from the
   * Print button, so Ctrl+P and File > Print get exactly the same output as
   * the button - a print path that only worked from one entry point would be
   * a trap. flushSync is what makes that possible: beforeprint gives no
   * chance to await, so the re-render into print layout has to complete
   * before the handler returns or the browser paginates the on-screen,
   * virtualized view instead.
   *
   * The listener that sets it is further down, next to the ref it reads for
   * the row count.
   */
  const [printEventActive, setPrintEventActive] = useState(false);

  /** One flag for both routes - a real print and the on-screen preview - so
   * the preview cannot quietly diverge from what actually prints, which would
   * make it worse than having no preview at all. */
  const printing = printEventActive || printPreview;

  /**
   * The class the print stylesheet hangs off (index.css explains why it is a
   * class rather than @media print).
   *
   * useLayoutEffect, not useEffect: on the real print path the state change
   * happens inside flushSync during beforeprint, and only layout effects are
   * flushed synchronously with it. A passive effect would land after the
   * browser had already paginated, which is the same one-frame-too-late class
   * of bug as the blank sheet.
   */
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("gv-printing", printing);
    // Only in preview, never during a real print - the exit control must not
    // reach the paper.
    root.classList.toggle("gv-preview", printPreview && !printEventActive);
    return () => {
      root.classList.remove("gv-printing");
      root.classList.remove("gv-preview");
    };
  }, [printing, printPreview, printEventActive]);

  const [columnsOpen, setColumnsOpen] = useState(false);
  const columnsRef = useRef<HTMLDivElement>(null);

  // Hiding or showing a column changes the pinned width, but does so through
  // this component's own state rather than an AG Grid event, so it needs its
  // own re-measure. Deferred a frame: the columnDefs change has to reach the
  // DOM before there is a new width to read.
  useEffect(() => {
    if (!columnsOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (columnsRef.current && !columnsRef.current.contains(e.target as Node)) setColumnsOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [columnsOpen]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    // A zero width is never a real on-screen state - it means the container is
    // hidden - so the last real measurement is kept instead. This matters more
    // than it looks: printing hides the whole app (the print stylesheet sets
    // #root to display:none), which fires the observer with width 0, collapsed
    // availableWidth, and a Timeline column that fell back to the bars' own
    // width. The printed axis is derived from that column width, so accepting
    // the 0 meant the axis extension silently never happened at exactly the
    // moment it was needed. Same shape of bug as measurePinnedWidth's guard.
    const record = (width: number) => {
      if (width > 0) setContainerWidth(width);
    };
    // A synchronous read first, not just the observer callback - under
    // StrictMode's dev-mode double-invoke of effects, ResizeObserver's
    // (inherently async) first callback can end up racing the mount/
    // cleanup/remount churn and never fire for a given instance, leaving
    // containerWidth stuck at 0 indefinitely.
    record(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => record(entries[0].contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rows = useMemo(
    () => flattenTree(groups, activities, collapsedIds, sortActivities, sortGroups),
    [groups, activities, collapsedIds, sortActivities, sortGroups]
  );

  // Domain spans every bar on every activity (not just "current") so a
  // future second ("baseline") bar is already accounted for in the axis,
  // not just the ones currently being rendered.
  const domain = useMemo(
    () => computeDateDomain(activities.flatMap((a) => (a.bars ?? []).flatMap((b) => [b.start, b.finish]))),
    [activities]
  );

  const pixelsPerDay = ZOOM_LEVELS[zoomLevel] ?? ZOOM_LEVELS.Quarters;
  /**
   * Width the bars alone need at this zoom's fixed pixels-per-day.
   *
   * Not what anything is drawn against - see chartDomain below - but the
   * measurement everything else derives from, because it is what makes zoom
   * real rather than cosmetic: "Days" has to mean 30 actual pixels per day
   * (zoomLevels.ts). An earlier attempt applied a shared fill multiplier to
   * every level so a short schedule would fill the viewport; it preserved the
   * Days > Weeks > Months > Quarters ordering but multiplied every level by
   * the same large factor, rendering a short demo's "Days" zoom at ~325px/day
   * instead of 30 - not a usable day-by-day view.
   *
   * minWidth=0 because computeTimelineWidth's normal 200px floor exists to
   * stop the *column* looking cramped, not to touch density; applying it here
   * made a 20-day activity at Quarters on an 81-day domain render 49px wide
   * instead of 20.
   */
  const barsOnlyWidthPx = domain ? computeTimelineWidth(domain, pixelsPerDay, 0) : 0;
  /**
   * Where the splitter sits. Null until dragged, so the default can follow the
   * columns rather than being frozen at mount.
   *
   * Session-only, and not part of Saved Views: decisions.md #35 already treats
   * column widths as properties of the grid rather than of how the schedule is
   * arranged, and a splitter is the same kind of thing. "Reset columns" puts
   * it back.
   */
  const [tablePaneWidth, setTablePaneWidth] = useState<number | null>(null);

  /** Drag origin while the splitter is held. A ref, not state: it changes on
   * every mousemove and nothing renders from it. */
  const splitterDragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  /**
   * AG Grid's API, for scrolling the table on behalf of the chart pane.
   *
   * Needed because a wheel over the chart has to move the rows, and the
   * obvious shortcut - setting `.ag-body-viewport.scrollTop` - is wrong:
   * measured, it moves the row container visually but never fires AG Grid's
   * own scroll handling, so virtualization does not run and rows past the
   * buffer render blank. The API is the only route that keeps the grid's
   * bookkeeping honest.
   */
  const gridApiRef = useRef<GridApi<FlatRow> | null>(null);

  /** Where the wheel is taking us, in content pixels. Accumulated in a ref
   * because several wheel events can arrive between renders, and reading the
   * grid's current position each time would quantise away the ones in
   * between. */
  const wheelTargetRef = useRef<number | null>(null);

  useEffect(() => {
    // Listeners on the window rather than the handle, so the drag survives the
    // pointer leaving the 6px divider - which it does immediately.
    function onMove(e: MouseEvent) {
      const drag = splitterDragRef.current;
      if (!drag) return;
      e.preventDefault();
      setTablePaneWidth(drag.startWidth + (e.clientX - drag.startX));
    }
    function onUp() {
      splitterDragRef.current = null;
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  // Wide enough for the columns actually shown, but not so wide that the
  // chart opens at its bare minimum - paneWidths.ts has the rule and why it
  // is not simply "whatever the columns sum to".
  const effectiveTablePaneWidth =
    tablePaneWidth === null
      ? defaultTablePaneWidth(pinnedWidthOf(hiddenColumns), containerWidth, SPLITTER_WIDTH)
      : clampTablePaneWidth(tablePaneWidth, containerWidth, SPLITTER_WIDTH);
  const ganttPaneWidth = Math.max(MIN_GANTT_PANE, containerWidth - effectiveTablePaneWidth - SPLITTER_WIDTH);

  /**
   * The chart's own width, from the zoom density and this pane - and from
   * nothing else.
   *
   * This is the line the whole split exists for. It used to read
   * `Math.max(barsOnlyWidthPx, availableWidth, 200)` where availableWidth was
   * `container - pinnedColumns`, so the chart's size was defined by what the
   * table left over and widening a data column took width off the Gantt. The
   * table's columns no longer appear in it.
   */
  const chartWidthPx = Math.max(barsOnlyWidthPx, ganttPaneWidth);

  /**
   * The date axis everything is drawn against: the activities' own domain,
   * extended rightwards to fill the column at this zoom's pixels-per-day.
   *
   * The raw domain stops at the last activity, so the ruler, its gridlines and
   * the Data Date line used to stop there too - the timescale ended part way
   * across the column with unexplained blank space after it. Time does not
   * stop when the work does, and the axis should not either.
   *
   * This also removes a distinction that used to run through this whole file.
   * There were two widths: a bars width (true density, never stretched) and a
   * wider column width (cosmetic, so a short schedule did not sit in a tiny
   * box beside a bare gap). Extending the *axis* instead of padding the *box*
   * means one width serves both - a bar lands on exactly the pixel it did
   * before, because the domain grew in the same proportion as the width, so
   * density is preserved by construction rather than by keeping two numbers in
   * step.
   *
   * Returns the raw domain unchanged once the bars are wider than the column,
   * which is the horizontal-scrolling case and needs no extension.
   */
  const chartDomain = useMemo(
    () => (domain ? extendDomainToFill(domain, barsOnlyWidthPx, chartWidthPx) : null),
    [domain, barsOnlyWidthPx, chartWidthPx],
  );

  const ticks = useMemo(
    () => (chartDomain ? computeAxisTicks(chartDomain, zoomLevel, chartWidthPx) : []),
    [chartDomain, zoomLevel, chartWidthPx],
  );
  // Gridlines (GanttBarCell) get every tick - thin 1px lines never overlap
  // however dense. Header labels get the thinned set - see makeTimelineHeader.
  const labeledTicks = useMemo(() => selectLabeledTicks(ticks), [ticks]);
  const levels = useMemo(() => availableLevels(groups), [groups]);

  // Ticks over a width of 100, i.e. already percentages, for the printed
  // ruler. Computed only while printing - on a long programme at Days zoom
  // this is hundreds of entries that the screen has no use for.
  // Deliberately not the screen's zoomLevel: see printAxisZoom. The sheet
  // picks a level the page can carry, so the axis spans the whole programme
  // instead of stopping at MAX_TICKS part way across.
  const printTicks = useMemo(
    () =>
      chartDomain && printing
        ? computeAxisTicks(chartDomain, printAxisZoom(chartDomain), 100)
        : [],
    [chartDomain, printing],
  );

  /** Visible optional columns in the user's chosen order. A column shown
   * after a reorder is not in columnOrder yet, so it is appended rather than
   * dropped. */
  const orderedOptionalColumns = useMemo(() => {
    const visible = OPTIONAL_COLUMNS.filter((c) => !hiddenColumns.has(c.name));
    if (!columnOrder) return visible;
    const byId = new Map(visible.map((c) => [c.def.colId as string, c]));
    const ordered = columnOrder.map((id) => byId.get(id)).filter((c): c is (typeof visible)[number] => !!c);
    const placed = new Set(ordered.map((c) => c.def.colId as string));
    return [...ordered, ...visible.filter((c) => !placed.has(c.def.colId as string))];
  }, [hiddenColumns, columnOrder]);

  /** The identifier column is pulled out of the ordered list and rendered
   * before the label; everything else follows it. Split by the same rule the
   * printed sheet and the export use, so the three cannot disagree about
   * where it sits. */
  const leadingColumn = useMemo(
    () => orderedOptionalColumns.find((c) => c.column.id === LEADING_COLUMN_ID) ?? null,
    [orderedOptionalColumns],
  );
  const trailingColumns = useMemo(
    () => orderedOptionalColumns.filter((c) => c.column.id !== LEADING_COLUMN_ID),
    [orderedOptionalColumns],
  );

  // Computed against the full row list (positions are absolute in content
  // space), then filtered to the visible band at render time - so scrolling
  // doesn't recompute geometry, only re-filters it.
  const allLines = useMemo(
    () => (chartDomain && showLogic ? computeRelationshipLines(rows, chartDomain, chartWidthPx, ROW_HEIGHT) : []),
    [chartDomain, showLogic, rows, chartWidthPx]
  );
  const linesToDraw = useMemo(
    () => visibleLines(allLines, scrollTop, heightPx - HEADER_HEIGHT),
    [allLines, scrollTop, heightPx]
  );

  useEffect(() => {
    if (toggleStartRef.current === null) return;
    const delta = performance.now() - toggleStartRef.current;
    toggleStartRef.current = null;
    // eslint-disable-next-line no-console
    console.log(`[scale-test] collapse/expand toggle + committed DOM update: ${delta.toFixed(1)}ms`);
  }, [rows]);

  /**
   * The last row the user ticked, as the anchor for a shift-click range.
   *
   * A ref rather than state: it is only ever read inside the next click
   * handler, so storing it in state would re-render the whole grid on every
   * tick for no visible change.
   */
  const selectionAnchorRef = useRef<string | null>(null);

  /**
   * The current rows/selection/groups, so the two handlers below can be
   * created once and never change identity.
   *
   * That matters here specifically: the handlers are captured by a cell
   * renderer inside `columnDefs`, and anything in that memo's dependency list
   * rebuilds every column def. Putting `rows` in there would rebuild the
   * whole grid's columns on every expand/collapse - so the handlers read the
   * latest values through this ref instead of closing over them.
   */
  const latestRef = useRef({ rows, selection, groups, onSelectionChange });
  latestRef.current = { rows, selection, groups, onSelectionChange };

  useEffect(() => {
    const before = () => {
      // The class the print stylesheet hangs off (index.css explains why it
      // is a class rather than @media print). Set before the flushSync so the
      // rules are in place for the re-render rather than a frame behind it.
      document.documentElement.classList.add("gv-printing");
      flushSync(() => {
        // Above the limit, stay in the normal virtualized layout: switching
        // would hang the tab (print.ts documents the measurement). The print
        // stylesheet then puts a single explanatory page in front of the
        // grid, so the user gets a sheet telling them to collapse or filter
        // rather than a frozen browser or 600 pages.
        if (latestRef.current.rows.length > PRINT_ROW_LIMIT) return;
        setPrintEventActive(true);
      });
    };
    const after = () => flushSync(() => setPrintEventActive(false));
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  const selectActivity = useCallback((activityId: string, shiftKey: boolean) => {
    const { rows: currentRows, selection: currentSelection, onSelectionChange: notify } = latestRef.current;
    if (!notify) return;
    if (shiftKey && selectionAnchorRef.current) {
      notify(selectRange(currentRows, selectionAnchorRef.current, activityId, currentSelection));
    } else {
      notify(toggleSelect(activityId, currentSelection));
    }
    // The anchor moves even on a shift-click, so a second shift-click
    // extends from where the last one ended rather than snapping back to a
    // row the user has long since scrolled past.
    selectionAnchorRef.current = activityId;
  }, []);

  /** Ticking a group is all-or-nothing over its subtree: if every descendant
   * is already selected it deselects them, otherwise it selects the lot.
   * Deliberately not a three-way cycle - "some selected" is a state the user
   * arrives at by other means, not one to click through. */
  const selectGroup = useCallback((groupId: string) => {
    const { groups: currentGroups, selection: currentSelection, onSelectionChange: notify } = latestRef.current;
    if (!notify) return;
    const ids = activityIdsUnderGroup(groupId, currentGroups);
    if (ids.length === 0) return;
    notify(allSelected(ids, currentSelection) ? removeAll(ids, currentSelection) : addAll(ids, currentSelection));
  }, []);

  /** The header tick: every activity row currently on screen. Distinct from
   * the Views panel's "Select all", which takes everything passing the
   * filters whether or not its group is collapsed - both readings are useful,
   * and each sits where its meaning is obvious. */
  const selectAllVisible = useCallback(() => {
    const { rows: currentRows, selection: currentSelection, onSelectionChange: notify } = latestRef.current;
    if (!notify) return;
    const ids = visibleActivityIds(currentRows);
    notify(allSelected(ids, currentSelection) ? removeAll(ids, currentSelection) : addAll(ids, currentSelection));
  }, []);

  function toggle(row: FlatRow) {
    if (row.kind !== "group" || !row.hasChildren) return;
    toggleStartRef.current = performance.now();
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(row.node.id)) next.delete(row.node.id);
      else next.add(row.node.id);
      return next;
    });
  }

  // Activity/Start/Finish are pinned left with fixed widths, and Timeline is
  // an unpinned column with an explicit pixel width (not flex) that can
  // exceed the visible viewport. This is what makes zoom real rather than
  // cosmetic: AG Grid's center-column viewport is one shared scrollable area
  // across every row, so scrolling it pans all rows' timelines together for
  // free - no custom scroll-sync code, the same reasoning as decision 16's
  // choice to put the Gantt bars in this grid at all rather than a second
  // synced pane.
  /**
   * Whether the identity block (tick, Activity ID, Activity / Group) is
   * frozen at the left of the table.
   *
   * Decided here, from the pane's width, and never by AG Grid. When the
   * pinned columns are wider than the grid, AG Grid unpins some of them on
   * its own, one at a time and in its own order: on a narrow pane the label
   * jumped in front of the Activity ID, the tick column landed between them,
   * and while the splitter moved the columns drew on top of each other
   * (Finley's "glitchy"). So the block is frozen only while the pane has room
   * for it and at least one data column beside it, and otherwise the whole
   * table scrolls sideways as one - in the same order either way.
   */
  const frozenVisible = orderedOptionalColumns.filter((c) => frozen.has(c.name));
  const anyFrozen = frozenVisible.length > 0 || frozen.has(LABEL_NAME);
  const frozenWidth =
    (selectionEnabled && anyFrozen ? 40 : 0) +
    frozenVisible.reduce((sum, c) => sum + c.width, 0) +
    (frozen.has(LABEL_NAME) ? LABEL_COL_WIDTH : 0);
  const roomToFreeze = effectiveTablePaneWidth >= frozenWidth + MIN_UNPINNED_ROOM;
  const pinFor = (name: string) => (roomToFreeze && frozen.has(name) ? ("left" as const) : null);
  // The tick column goes with the frozen block: ticking rows while the
  // boxes scroll out of view would be ticking blind.
  const selectPin = roomToFreeze && anyFrozen ? ("left" as const) : null;
  const labelPin = pinFor(LABEL_NAME);
  const leadingPin = leadingColumn ? pinFor(leadingColumn.name) : null;

  const columnDefs = useMemo<ColDef<FlatRow>[]>(
    () => [
      ...(selectionEnabled
        ? [
            {
              colId: "select",
              // Locked leftmost and not resizable: it is a fixed-size control
              // column, not data, and dragging it into the middle of the date
              // columns would be meaningless.
              pinned: selectPin,
              lockPosition: "left",
              suppressMovable: true,
              resizable: false,
              lockPinned: true,
              width: 40,
              headerComponent: () => (
                <span data-gv-select style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
                  <input
                    type="checkbox"
                    checked={rows.length > 0 && allSelected(visibleActivityIds(rows), selection)}
                    onChange={selectAllVisible}
                    aria-label="Select all visible activities"
                  />
                </span>
              ),
              cellRenderer: makeSelectCell(selection, groups, selectActivity, selectGroup),
            } as ColDef<FlatRow>,
          ]
        : []),
      // The identifier reads to the left of the name it identifies. Pinned
      // and locked like the label, so the two travel together as the frozen
      // identity block and neither can be dragged into the middle of the
      // data columns.
      ...(leadingColumn
        ? [
            {
              ...leadingColumn.def,
              pinned: leadingPin,
              lockPinned: true,
              lockPosition: "left",
              suppressMovable: true,
            } as ColDef<FlatRow>,
          ]
        : []),
      {
        colId: "label",
        headerName: LABEL_NAME,
        pinned: labelPin,
        // Locked leftmost and immovable: it carries the indent, the
        // expand/collapse caret and the row's identity. A row whose name sits
        // in the third column, or scrolled out of view, is unreadable - the
        // data columns around it can be reordered freely instead.
        lockPosition: "left",
        suppressMovable: true,
        lockPinned: true,
        initialWidth: LABEL_COL_WIDTH,
        cellRenderer: makeLabelCell(colours, hiddenColumns.has("Activity ID")),
        onCellClicked: (e) => toggle(e.data as FlatRow),
      },
      // A frozen data column joins the frozen block at the left, in its
      // order among the data columns; lockPinned so a header drag cannot
      // freeze or unfreeze it behind the menu's back.
      ...trailingColumns.map((c) => ({ ...c.def, pinned: pinFor(c.name), lockPinned: true }) as ColDef<FlatRow>),
    ],
    // Deliberately short now: the chart's geometry is no longer any of this
    // grid's business, so ticks, widths and the domain have all left this list.
    // `rows` remains only for the header checkbox's all/none state, and the
    // handlers are identity-stable by design (latestRef).
    [orderedOptionalColumns, colours, hiddenColumns, selection, selectionEnabled, rows, groups, selectActivity, selectGroup, selectAllVisible, selectPin, labelPin, leadingPin, frozen, roomToFreeze, trailingColumns, leadingColumn]
  );

  // A slot that has not mounted yet is null; the controls wait for it
  // rather than flashing in the old strip for a frame.
  const slots = toolbarSlots ?? null;
  const outlineControls = (
    <>
          <button
            className="gv-button gv-button-secondary tb-icon"
            title="Expand all"
            aria-label="Expand all"
            onClick={() => setCollapsedIds(new Set())}
          >
            +
          </button>
          <button
            className="gv-button gv-button-secondary tb-icon"
            title="Collapse all"
            aria-label="Collapse all"
            onClick={() => setCollapsedIds(new Set(groups.filter((g) => g.childIds.length > 0).map((g) => g.id)))}
          >
            −
          </button>
          {/* Only levels the current grouping actually has - a fixed 1/2/3
              would offer meaningless options when grouping by a single flat
              code type, and stop short on a deep real WBS. */}
          {levels.length > 1 && (
            <select
              className="gv-select"
              title="Expand to level"
              aria-label="Expand to level"
              value=""
              onChange={(e) => {
                if (e.target.value) setCollapsedIds(collapsedIdsForLevel(groups, Number(e.target.value)));
              }}
            >
              <option value="">Level…</option>
              {levels.map((level) => (
                <option key={level} value={level}>
                  Level {level}
                </option>
              ))}
            </select>
          )}
          <button
            className="gv-button gv-button-secondary tb-toggle"
            aria-pressed={showLogic}
            title="Show logic lines on the Gantt"
            onClick={() => setShowLogic((on) => !on)}
          >
            Logic
          </button>
    </>
  );
  const exportControl = (
    <>
          {/* Exports the arrangement, not the file: the user's visible columns
              in their order, and whatever the filters have left. Collapsed
              groups are deliberately expanded first - collapsing is a way of
              reading a long list on screen, and a spreadsheet that silently
              omitted the rows underneath a folded group would be wrong in a
              way nobody would notice until they totalled a column. */}
          <button
            className="gv-button gv-button-secondary"
            style={slots ? undefined : { marginLeft: "auto" }}
            title="Download the visible columns and rows as a spreadsheet"
            onClick={() => {
              const exportable = flattenTree(groups, activities, new Set(), sortActivities, sortGroups);
              const csv = buildCsv(exportable, {
                columns: orderedOptionalColumns.map((c) => c.column),
              });
              downloadCsv(exportFilename(exportTitle), csv);
            }}
          >
            Export
          </button>
    </>
  );
  const columnsControl = (
    <>
          <div ref={columnsRef} style={{ position: "relative" }}>
            <button className="gv-button gv-button-secondary" onClick={() => setColumnsOpen((o) => !o)}>
              Columns{hiddenColumns.size > 0 ? ` ${OPTIONAL_COLUMNS.length - hiddenColumns.size}/${OPTIONAL_COLUMNS.length}` : ""}
            </button>
            {columnsOpen && (
              <div
                style={{
                  position: "absolute",
                  top: "calc(100% + 6px)",
                  right: 0,
                  zIndex: 20,
                  width: 250,
                  background: "var(--gv-surface)",
                  border: "1px solid var(--gv-border)",
                  borderRadius: "var(--gv-radius-md)",
                  boxShadow: "0 4px 16px rgba(16, 24, 40, 0.12)",
                  padding: 8,
                }}
              >
                <div className="cols-head">
                  <span>Column</span>
                  <span>Show</span>
                  <span title="Keep in view while the table scrolls sideways">Freeze</span>
                </div>
                {[{ name: LABEL_NAME, fixed: true }, ...OPTIONAL_COLUMNS.map((c) => ({ name: c.name, fixed: false }))].map(
                  ({ name, fixed }) => (
                    <div key={name} className="cols-row">
                      <span>{name}</span>
                      <input
                        type="checkbox"
                        aria-label={`Show ${name}`}
                        checked={fixed || !hiddenColumns.has(name)}
                        disabled={fixed}
                        title={fixed ? "Always shown: it carries the outline" : undefined}
                        onChange={() =>
                          setHiddenColumns((prev) => {
                            const next = new Set(prev);
                            if (next.has(name)) next.delete(name);
                            else next.add(name);
                            return next;
                          })
                        }
                      />
                      <input
                        type="checkbox"
                        aria-label={`Freeze ${name}`}
                        checked={frozen.has(name)}
                        disabled={!fixed && hiddenColumns.has(name)}
                        onChange={() =>
                          setFrozen((prev) => {
                            const next = new Set(prev);
                            if (next.has(name)) next.delete(name);
                            else next.add(name);
                            return next;
                          })
                        }
                      />
                    </div>
                  ),
                )}
                {anyFrozen && !roomToFreeze && (
                  <p className="cols-note">
                    The frozen columns are wider than the table, so nothing is frozen until the table is widened or fewer
                    are ticked.
                  </p>
                )}
                {/* Widths and order live inside AG Grid, so there is nothing in
                    this component to put back - remounting the grid is the only
                    honest reset. Offered because a dragged column layout was
                    otherwise unrecoverable without clearing browser storage. */}
                <button
                  className="gv-button gv-button-secondary"
                  style={{ width: "100%", marginTop: 8 }}
                  onClick={() => {
                    resetColumns();
                    setColumnsOpen(false);
                  }}
                >
                  Reset columns
                </button>
              </div>
            )}
          </div>
    </>
  );

  return (
    <div>
      {/* Expand/collapse-all live here rather than App.tsx because
          collapsedIds is this component's state - the same reasoning that
          keeps filters/sort/zoom at App level (they're inputs to what this
          renders); collapse state is not an input, it's this component's
          own UI state. */}
      {slots ? (
        <>
          {slots.outline && createPortal(outlineControls, slots.outline)}
          {slots.columns && createPortal(columnsControl, slots.columns)}
          {slots.export && createPortal(exportControl, slots.export)}
        </>
      ) : (
        <div className="gv-no-print" style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
          {outlineControls}
          {exportControl}
          {columnsControl}
        </div>
      )}
      {/* A schedule with no dates on any activity is a real, valid P6 export -
          an unscheduled programme carrying durations and logic that has never
          been CPM-run (seen on real files). There is genuinely no Gantt to
          draw, but silently showing nothing where the Gantt belongs reads as
          a failed load, so the absence is stated rather than left blank. */}
      {!domain && activities.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 12px",
            marginBottom: 8,
            fontSize: 12,
            color: "var(--gv-text-secondary)",
            background: "var(--gv-page-bg)",
            border: "1px solid var(--gv-border)",
            borderRadius: "var(--gv-radius-md)",
          }}
        >
          <span style={{ fontWeight: 500, color: "var(--gv-text-primary)" }}>No dates in this schedule.</span>
          None of its {activities.length} activities carry a start or finish, so there is no timeline to draw. The
          table, grouping and filtering all still work.
        </div>
      )}
      {/* Only reachable on paper, and only when the guard above declined to
          enter print layout. Printing the frozen-browser alternative is not
          an option, and printing 600 pages silently would be worse than
          saying why - so the sheet explains itself and names the two things
          that fix it. */}
      {rows.length > PRINT_ROW_LIMIT && (
        <div className="gv-print-only" style={{ padding: 16, border: "1px solid #d0d5dd", fontSize: 12 }}>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>Too large to print as arranged</div>
          This view has {rows.length.toLocaleString()} rows, which is about {estimatedPageCount(rows.length).toLocaleString()}{" "}
          pages - and rendering them all at once is enough to lock the browser, so it was not attempted. Collapse
          groups (or use Expand to level) to print a summary, or filter down to the activities you need, then print
          again. The limit is {PRINT_ROW_LIMIT.toLocaleString()} rows.
        </div>
      )}
      {/* The printed sheet. Rendered only while printing, because it is a
          real table with one row per FlatRow - on a long programme that is
          hundreds of rows the screen has no use for, and the grid next to it
          is already showing them virtualized. */}
      {printing && rows.length <= PRINT_ROW_LIMIT && (
        <PrintView
          rows={rows}
          domain={chartDomain}
          columns={orderedOptionalColumns.map((c) => c.column)}
          {...(() => {
            // Widths are read from the grid at the moment of printing rather
            // than tracked on every drag: it is a single call, and the answer
            // is wanted nowhere else. A grid that has not laid out yet
            // returns nothing, and printLayout falls back to its constants.
            const state = gridApiRef.current?.getColumnState() ?? [];
            const measured: Record<string, number> = {};
            let labelPx: number | undefined;
            for (const column of state) {
              if (!column.colId || !column.width) continue;
              if (column.colId === "label") labelPx = column.width;
              else measured[column.colId] = column.width;
            }
            const layout = printLayout(
              orderedOptionalColumns.map((c) => c.column),
              measured,
              labelPx,
            );
            return {
              labelPct: layout.labelPct,
              timelinePct: layout.timelinePct,
              columnWidthsPct: layout.columnPct,
            };
          })()}
          ticks={printTicks}
          dataDate={dataDate}
          colours={colours}
          // Same toggle as the screen: if the user has turned logic on to
          // read the schedule, the sheet they print from it should match.
          showLogic={showLogic}
          header={printHeader}
          footer={printFooter}
          onExitPreview={printPreview && !printEventActive ? onExitPrintPreview : undefined}
        />
      )}
      {/* Height goes to auto for print: a fixed 600px box would print one
          screenful and stop, since AG Grid's print layout renders every row
          into the flow rather than into a scrolling viewport. */}
      {/* Two panes, not one grid.
          The activity table and the Gantt are now separate scroll surfaces
          with a splitter between them, because as columns of a single AG Grid
          they could not be anything else: AG Grid always renders a pinned
          section in full, so the chart's width was whatever the table left
          over, and widening a data column took that width off the chart.
          GanttPane's module comment has the detail. */}
      <div
        ref={containerRef}
        className="gv-no-print"
        // The vertical offset the two panes are sharing, surfaced so the sync
        // can be checked from outside. Not decoration: verifying it by looking
        // at the rows is unreliable, because the chart positions rows
        // scroll-relative and its topmost row sits at y=0 whatever the offset.
        data-gv-scroll-top={scrollTop}
        style={{ display: "flex", height: heightPx, width: "100%", position: "relative" }}
      >
        <div
          className="ag-theme-quartz gv-grid"
          // A fixed pixel width from the splitter, and flex-none so the pane
          // honours it rather than being squeezed by its neighbour. The table
          // scrolls horizontally inside this box when its columns exceed it,
          // which is what stops a resize reaching the chart.
          style={{ width: effectiveTablePaneWidth, flex: "0 0 auto", height: "100%" }}
        >
          <AgGridReact<FlatRow>
            key={columnResetNonce}
            rowData={rows}
            columnDefs={columnDefs}
            getRowId={(p) => (p.data.kind === "activity" ? `a:${p.data.activity.activityId}` : `g:${p.data.node.id}`)}
            // A WBS band takes its level's colour across the whole row, as in
            // P6, so the hierarchy shows in every column and not only the label.
            getRowStyle={(p) =>
              p.data?.kind === "group" && p.data.node.groupedBy === "WBS"
                ? { background: wbsLevelColours(p.data.depth).band }
                : undefined
            }
            onRowClicked={(e) => {
              // A click on the tick column is a selection gesture, not a
              // request to inspect the activity. AG Grid reports both as the
              // same row click, so the origin has to be checked here or every
              // tick would also throw the detail panel open over the Views
              // panel the user is working in.
              const target = e.event?.target as HTMLElement | null;
              if (target?.closest("[data-gv-select]")) return;
              if (e.data?.kind === "activity") onActivityClick?.(e.data.activity);
            }}
            // Resizable and movable, but never sortable: AG Grid's own sort
            // would reorder the flat row list it was handed, mixing group rows
            // in with activities and destroying the hierarchy. Sorting belongs
            // to flattenTree, which sorts *within* each group and leaves the
            // tree intact.
            defaultColDef={{ resizable: true, sortable: false }}
            onGridReady={(e) => {
              gridApiRef.current = e.api;
              attachScrollListener();
            }}
            onBodyScroll={(e) => syncScrollFromTable(e.top)}
            // The event that actually means "the rows on screen changed",
            // which is precisely when the chart needs to move. Used alongside
            // onBodyScroll because that one does not fire for a programmatic
            // scroll (measured), and a scroll listener on the viewport did not
            // either - AG Grid moves the position without dispatching one.
            onViewportChanged={(e) => syncScrollFromTable(e.api.getVerticalPixelRange().top)}
            onColumnMoved={(e) => {
              // Capture the order AG Grid now holds and feed it back as the
              // declared order, so the next re-render agrees with the drag
              // instead of undoing it. The position-locked columns are
              // excluded because they are not part of the reorderable set.
              const ids = e.api
                .getColumnState()
                .map((c) => c.colId)
                .filter((id) => id !== "label" && id !== "select");
              setColumnOrder(ids);
            }}
            // Pinning is decided by `pinIdentity` above; AG Grid must never
            // unpin columns of its own accord (see there).
            processUnpinnedColumns={() => []}
            rowBuffer={20}
            headerHeight={HEADER_HEIGHT}
            rowHeight={ROW_HEIGHT}
          />
        </div>

        <div
          className="gv-splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the activity table"
          style={{ flex: `0 0 ${SPLITTER_WIDTH}px` }}
          onMouseDown={(e) => {
            splitterDragRef.current = { startX: e.clientX, startWidth: effectiveTablePaneWidth };
            // Stops the drag selecting header text instead of moving the
            // divider.
            e.preventDefault();
          }}
          onDoubleClick={() => setTablePaneWidth(null)}
        />

        <GanttPane
          onPush={onPush}
          onActivityClick={
            onActivityClick &&
            ((activityId) => {
              const row = rows.find(
                (r) => r.kind === "activity" && r.activity.activityId === activityId,
              );
              if (row?.kind === "activity") onActivityClick(row.activity);
            })
          }
          rows={rows}
          domain={chartDomain}
          chartWidthPx={chartWidthPx}
          ticks={ticks}
          labeledTicks={labeledTicks}
          dataDate={dataDate}
          colours={colours}
          scrollTop={scrollTop}
          rowHeight={ROW_HEIGHT}
          headerHeight={HEADER_HEIGHT + GANTT_HEADER_OFFSET}
          paneHeight={heightPx}
          lines={linesToDraw}
          showLogic={showLogic}
          onWheelVertical={(deltaY) => {
            const api = gridApiRef.current;
            if (!api) return;
            const range = api.getVerticalPixelRange();
            const current = wheelTargetRef.current ?? range.top;
            const maxTop = Math.max(0, rows.length * ROW_HEIGHT - (heightPx - HEADER_HEIGHT));
            const next = Math.min(maxTop, Math.max(0, current + deltaY));
            wheelTargetRef.current = next;
            // Row-quantised, because ensureIndexVisible is what the API
            // offers - a wheel over the chart therefore steps by rows rather
            // than by pixels. Acceptable, and honest: the alternative that
            // scrolls by exact pixels is the DOM shortcut that breaks
            // virtualization.
            api.ensureIndexVisible(Math.floor(next / ROW_HEIGHT), "top");
          }}
        />
      </div>
    </div>
  );
}
