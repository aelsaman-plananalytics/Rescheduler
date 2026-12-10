/**
 * The Gantt as its own pane, beside the table rather than inside it.
 *
 * It used to be a column of the same AG Grid as the activity data, which
 * looked economical and was structurally wrong: AG Grid never scrolls a pinned
 * section, so the pinned columns are always drawn in full and the centre
 * section gets whatever is left. The chart's width was therefore *defined* as
 * "container minus the table columns", and widening a data column silently
 * took that width away from the chart. No AG Grid flag fixes that - one grid
 * is one width budget, always shared.
 *
 * So the chart is a separate pane with its own horizontal scroll, and a
 * splitter sets where the two meet. Resizing a data column now scrolls the
 * table; it cannot reach the chart.
 *
 * The part that sounds hard - keeping the two vertically in step - is not,
 * because this pane never scrolls vertically. The table owns vertical scroll
 * and reports its offset; this pane translates its content to match. Row Y is
 * arithmetic from the row index, which is how the relationship-line overlay
 * has always worked here: at 20,000 activities most rows a line touches are
 * not rendered, so measuring the DOM was never an option anyway.
 *
 * Only the rows in the visible band are rendered, for the same reason the
 * table virtualizes: a 20,000-row pane of absolutely positioned bars would
 * throw away the performance the rest of the app is built around.
 */

import { formatDate, formatDateRange } from "../dates";
import { useEffect, useMemo, useRef, useState } from "react";

import { isCritical, statusOf } from "../activityStatus";
import { colourHex, type ColourMap } from "../activityColours";
import { barColor, barOutline, isMilestoneBar } from "./barStyle";
import type { AxisTick } from "./axisTicks";
import { wbsLevelColours } from "./wbsLevels";
import { dateToX, pixelsToDays, type DateDomain } from "./dateScale";
import type { FlatRow } from "./flattenTree";
import type { RelationshipLine } from "./relationshipLines";

/** Extra rows rendered above and below the visible band, so a scroll does not
 * expose a blank strip before the next render lands. */
const ROW_BUFFER = 8;

interface GanttPaneProps {
  rows: FlatRow[];
  /** The activities' span extended to fill this pane - see ScheduleTable. */
  domain: DateDomain | null;
  /** Content width in pixels: the chart's own size at the current zoom, which
   * is independent of the table's width now the panes are separate. */
  chartWidthPx: number;
  ticks: AxisTick[];
  labeledTicks: AxisTick[];
  dataDate?: string | null;
  colours: ColourMap;
  /** Vertical offset reported by the table, which owns vertical scrolling. */
  scrollTop: number;
  rowHeight: number;
  headerHeight: number;
  paneHeight: number;
  lines: RelationshipLine[];
  showLogic: boolean;
  /** Forwarded to the table, so a wheel over the chart scrolls the rows -
   * without it the pane looks frozen to anyone whose pointer is over the
   * bars rather than the names. */
  onWheelVertical: (deltaY: number) => void;
  /**
   * Dragging a bar to push or pull an activity. Added for Rescheduler: the
   * viewer this came from only ever showed a schedule, so no bar had a
   * gesture on it.
   *
   * Reported in whole days rather than as a date, because the pane knows
   * pixels and the scale and nothing about calendars - resolving a day to a
   * working instant on the activity's own calendar is the engine's business.
   */
  onPush?: (activityId: string, days: number) => void;
  /** A click on an activity's bar, or anywhere along its row in the chart:
   * opens it, exactly as a click on its row in the table does. */
  onActivityClick?: (activityId: string) => void;
}

export function GanttPane({
  rows,
  domain,
  chartWidthPx,
  ticks,
  labeledTicks,
  dataDate,
  colours,
  scrollTop,
  rowHeight,
  headerHeight,
  paneHeight,
  lines,
  showLogic,
  onWheelVertical,
  onPush,
  onActivityClick,
}: GanttPaneProps) {
  const bodyHeight = paneHeight - headerHeight;
  const dataDateX = domain && dataDate ? dateToX(dataDate, domain, chartWidthPx) : null;

  // Dragging a bar. The gesture lives here because the scale does: the pane
  // is the only thing that can turn a pointer movement into a number of days.
  const [drag, setDrag] = useState<{ activityId: string; dx: number } | null>(null);
  const grabbed = useRef<{ activityId: string; x: number } | null>(null);
  const push = useRef(onPush);
  push.current = onPush;

  useEffect(() => {
    if (!domain) return;
    function move(e: MouseEvent) {
      if (grabbed.current) {
        setDrag({ activityId: grabbed.current.activityId, dx: e.clientX - grabbed.current.x });
      }
    }
    function release(e: MouseEvent) {
      const from = grabbed.current;
      grabbed.current = null;
      setDrag(null);
      if (!from || !domain) return;
      const dx = e.clientX - from.x;
      // Below a few pixels this was a click on the bar, not a drag of it.
      if (Math.abs(dx) < 3) return;
      const days = pixelsToDays(dx, domain, chartWidthPx);
      if (days !== 0) push.current?.(from.activityId, days);
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", release);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", release);
    };
  }, [domain, chartWidthPx]);

  const onGrab = onPush
    ? (activityId: string, clientX: number) => {
        grabbed.current = { activityId, x: clientX };
      }
    : undefined;

  // The band of rows that can actually be seen, plus a buffer.
  const firstRow = Math.max(0, Math.floor(scrollTop / rowHeight) - ROW_BUFFER);
  const lastRow = Math.min(rows.length - 1, Math.ceil((scrollTop + bodyHeight) / rowHeight) + ROW_BUFFER);
  const visible = useMemo(
    () => rows.slice(firstRow, lastRow + 1).map((row, i) => ({ row, index: firstRow + i })),
    [rows, firstRow, lastRow],
  );

  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* One horizontal scroller wrapping both the ruler and the body, so the
          dates stay over the bars they label - two scrollers would drift the
          moment either was touched. Vertical scrolling is deliberately absent:
          the table owns it. */}
      <div
        className="gv-gantt-scroll"
        style={{ overflowX: "auto", overflowY: "hidden", height: paneHeight }}
        onWheel={(e) => {
          // A vertical wheel belongs to the rows; a horizontal one (or a
          // shift-wheel) is this pane's own business and is left alone.
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.shiftKey) {
            onWheelVertical(e.deltaY);
          }
        }}
      >
        <div style={{ width: chartWidthPx, height: paneHeight, position: "relative" }}>
          <div
            className="gv-gantt-ruler"
            style={{ position: "relative", height: headerHeight, width: chartWidthPx }}
          >
            {labeledTicks.map((tick, i) => (
              <div
                key={i}
                style={{ position: "absolute", left: tick.x, top: 0, bottom: 0, borderLeft: "1px solid var(--gv-border)" }}
              >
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

          <div style={{ position: "relative", height: bodyHeight, overflow: "hidden" }}>
            {/* Gridlines are drawn once for the whole body rather than per row,
                which is both fewer nodes and visually correct - a continuous
                line rather than a stack of segments that can show seams. */}
            {ticks.map((tick, i) => (
              <div
                key={`g${i}`}
                style={{ position: "absolute", left: tick.x, top: 0, bottom: 0, width: 1, background: "var(--gv-row-hairline)" }}
              />
            ))}
            {dataDateX !== null && (
              <div
                title={`Data Date: ${formatDate(dataDate)}`}
                style={{ position: "absolute", left: dataDateX, top: 0, bottom: 0, width: 1, background: "var(--gv-data-date)", zIndex: 2 }}
              />
            )}

            {domain &&
              visible.map(({ row, index }) => (
                <GanttRow
                  key={row.kind === "activity" ? `a:${row.activity.activityId}` : `g:${row.node.id}`}
                  row={row}
                  rowIndex={index}
                  // Positioned in content space then shifted by the table's
                  // scroll offset, so no per-row scroll bookkeeping is needed.
                  top={index * rowHeight - scrollTop}
                  rowHeight={rowHeight}
                  domain={domain}
                  chartWidthPx={chartWidthPx}
                  colours={colours}
                  onClick={onActivityClick}
                  dragDx={
                    drag && row.kind === "activity" && row.activity.activityId === drag.activityId
                      ? drag.dx
                      : 0
                  }
                  onGrab={onGrab}
                />
              ))}

            {showLogic && lines.length > 0 && (
              // Now simply the pane's own coordinate space. While the chart was
              // a grid column this overlay had to be offset by the measured
              // pinned width and re-offset whenever a column resized - a whole
              // class of drift that separating the panes deletes.
              <svg
                style={{ position: "absolute", left: 0, top: 0, width: chartWidthPx, height: bodyHeight, pointerEvents: "none", zIndex: 1 }}
              >
                <g transform={`translate(0, ${-scrollTop})`}>
                  {lines.map((line, i) => {
                    // An L-shaped route rather than a straight diagonal:
                    // diagonals across a dense schedule cross bars at
                    // arbitrary angles and become impossible to follow, which
                    // is the main reason logic views get switched off.
                    const stub = 8;
                    const midX = Math.max(line.x1 + stub, line.x2 - stub);
                    const points = `${line.x1},${line.y1} ${line.x1 + stub},${line.y1} ${midX},${line.y1} ${midX},${line.y2} ${line.x2},${line.y2}`;
                    return (
                      <polyline
                        key={`${line.fromActivityId}-${line.toActivityId}-${i}`}
                        points={points}
                        fill="none"
                        stroke="var(--gv-text-muted)"
                        strokeWidth={1}
                        markerEnd="url(#gv-arrow)"
                      />
                    );
                  })}
                </g>
                <defs>
                  <marker id="gv-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                    <path d="M0,0 L6,3 L0,6 Z" fill="var(--gv-text-muted)" />
                  </marker>
                </defs>
              </svg>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function GanttRow({
  row,
  rowIndex,
  top,
  rowHeight,
  domain,
  chartWidthPx,
  colours,
  dragDx,
  onGrab,
  onClick,
}: {
  row: FlatRow;
  rowIndex: number;
  top: number;
  rowHeight: number;
  domain: DateDomain;
  chartWidthPx: number;
  colours: ColourMap;
  /** Live offset while this row's bar is being dragged. */
  dragDx: number;
  onGrab?: (activityId: string, clientX: number) => void;
  onClick?: (activityId: string) => void;
}) {
  const isGroup = row.kind === "group";
  const wbsLevel =
    row.kind === "group" && row.node.groupedBy === "WBS" ? wbsLevelColours(row.depth) : null;
  const bars = isGroup ? row.node.summaryBars : row.activity.bars ?? [];
  const activityType = isGroup ? null : row.activity.activityType;
  const comparisonStatus = isGroup ? undefined : row.activity.comparisonStatus;
  const isCriticalRow = !isGroup && isCritical(row.activity);
  // Group summary bars are never manually coloured: a group rolls up many
  // activities, which may be painted several different colours or none, so
  // there is no single honest answer for the group's own bar.
  const manualColour = isGroup ? null : colourHex(colours[row.activity.activityId]);
  const outline = barOutline(isCriticalRow, manualColour !== null, comparisonStatus);
  // Finished work is not moved: its dates are what happened, not a plan.
  const movable =
    !isGroup && onGrab !== undefined && statusOf(row.activity) !== "Complete";

  return (
    <div
      // The row's identity and index, so what this pane is drawing can be
      // checked against what the table is showing. Added because verifying the
      // two panes stay in step by eye is unreliable: rows here are positioned
      // scroll-relative, so the topmost one always sits at y=0 whatever the
      // scroll offset, and every naive check of "did it move" passes.
      data-gv-row={row.kind === "activity" ? row.activity.activityId : row.node.id}
      data-gv-row-index={rowIndex}
      // A click opens the activity; a drag is told apart by distance in the
      // pane's own handler, and a drag that ends still over the bar opening
      // the activity it just moved is what anyone would expect anyway.
      onClick={!isGroup && onClick ? () => onClick(row.activity.activityId) : undefined}
      style={{
        position: "absolute",
        left: 0,
        top,
        height: rowHeight,
        width: chartWidthPx,
        cursor: !isGroup && onClick ? "pointer" : undefined,
        // The band carries on across the chart in its level's colour.
        background: wbsLevel ? wbsLevel.band : undefined,
      }}
    >
      {bars.map((bar, i) => {
        const x1 = dateToX(bar.start, domain, chartWidthPx);
        const x2 = dateToX(bar.finish, domain, chartWidthPx);
        if (x1 === null || x2 === null) return null;

        const isMilestone = !isGroup && isMilestoneBar(activityType, bar.start, bar.finish);
        // The manual colour applies to the current bar only, never the baseline
        // one: a baseline bar is where the activity *was* planned, and painting
        // both the same colour would make one activity look like two.
        const overridden = manualColour !== null && bar.role !== "baseline";
        // A WBS band's own summary bar is the stronger shade of its level, so
        // bar and band read as one; a baseline span keeps its usual grey.
        const color = overridden
          ? manualColour!
          : wbsLevel && bar.role === "current"
            ? wbsLevel.edge
            : barColor(isGroup, isMilestone, comparisonStatus, bar.role);
        const title = `${bar.role}${comparisonStatus ? ` (${comparisonStatus})` : ""}: ${formatDateRange(bar.start, bar.finish)}`;

        if (isMilestone) {
          return (
            <div
              key={`${bar.role}-${i}`}
              title={movable && bar.role !== "baseline" ? `${title}
Drag to push or pull` : title}
              onMouseDown={
                movable && bar.role !== "baseline" && !isGroup
                  ? (e) => {
                      e.preventDefault();
                      onGrab!(row.activity.activityId, e.clientX);
                    }
                  : undefined
              }
              style={{
                position: "absolute",
                left: x1 + (bar.role === "baseline" ? 0 : dragDx),
                cursor: movable && bar.role !== "baseline" ? "grab" : undefined,
                top: "50%",
                width: 10,
                height: 10,
                marginLeft: -5,
                marginTop: -5,
                background: bar.role === "proposed" ? "transparent" : color,
                border: bar.role === "proposed" ? `1.5px dashed ${color}` : undefined,
                transform: "rotate(45deg)",
                // Milestones carry the critical outline too - a zero-float
                // milestone is a contractual date with no slack, exactly the
                // kind of thing that most needs flagging.
                outline,
                outlineOffset: outline ? -1 : undefined,
              }}
            />
          );
        }

        const barWidth = Math.max(2, x2 - x1);
        // Progress fill: a darker inner bar over percentComplete of the width,
        // drawn on the lighter full-duration bar rather than as two bars, so
        // the total duration stays readable as one shape. Only for real
        // activity bars - a group rolls up different progress values, and a
        // milestone has no duration to fill.
        const progressPct = isGroup ? null : row.activity.percentComplete;
        const showProgress = !isGroup && progressPct != null && progressPct > 0 && bar.role === "current";

        // Only the current bar is grabbed. A baseline bar is where the
        // activity was before the change, which is a fact about the past and
        // not something a drag can alter - and leaving it still is what makes
        // the gap open as the current bar moves.
        const grabbable = movable && bar.role !== "baseline";

        return (
          <div
            key={`${bar.role}-${i}`}
            title={
              grabbable
                ? `${title}
Drag to push or pull`
                : showProgress
                  ? `${title} (${progressPct}% complete)`
                  : title
            }
            onMouseDown={
              grabbable && !isGroup
                ? (e) => {
                    e.preventDefault();
                    onGrab!(row.activity.activityId, e.clientX);
                  }
                : undefined
            }
            style={{
              position: "absolute",
              left: x1 + (bar.role === "baseline" ? 0 : dragDx),
              width: barWidth,
              cursor: grabbable ? "grab" : undefined,
              top: isGroup ? "40%" : `${8 + i * 14}px`,
              height: isGroup ? "20%" : "12px",
              background: bar.role === "proposed" ? "transparent" : color,
              border: bar.role === "proposed" ? `1.5px dashed ${color}` : undefined,
              borderRadius: 3,
              // Criticality is an additional fact about an activity, not an
              // alternative to role or comparison status, so it takes the
              // outline rather than the fill. See barStyle.barOutline.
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
    </div>
  );
}
