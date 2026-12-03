import { useEffect, useMemo, useRef, useState } from "react";

import { barOf, buildScale, monthTicks, xOf, ZOOMS } from "../gantt";
import { formatDateTime, formatDays, floatTone } from "../format";
import type { SortField, SortKey } from "../sorting";
import type { Activity, Change } from "../types";
import { STATUS_LABELS, TASK_TYPE_LABELS } from "../types";

interface Props {
  all: Activity[];
  shown: Activity[];
  changes: Map<string, Change>;
  changedIds: Set<string>;
  dataDate: string | null;
  selectedId: string | null;
  busy: boolean;
  sort: SortKey[];
  onSort: (field: SortField) => void;
  onSelect: (activity: Activity) => void;
  onPush: (taskId: string, days: number) => void;
}

const ROW = 24;
const AXIS = 28;

/** The grid on the left: the activity table, frozen while the chart scrolls. */
const COLUMNS: { key: SortField; label: string; width: number }[] = [
  { key: "code", label: "Code", width: 84 },
  { key: "name", label: "Name", width: 180 },
  { key: "start", label: "Start", width: 104 },
  { key: "finish", label: "Finish", width: 104 },
  { key: "duration", label: "Dur", width: 52 },
  { key: "float", label: "Float", width: 54 },
];

const GRID = COLUMNS.reduce((w, c) => w + c.width, 0);

/** Below this a drag is a click: a bar should be selectable without moving it. */
const DRAG_THRESHOLD = 3;

/**
 * The programme as a table and a bar chart, in one scrolling plane.
 *
 * They are not two views side by side needing their scrolling kept in step -
 * the grid is the frozen left of the same rows the bars are drawn on, so a row
 * cannot drift out of line with itself.
 *
 * Bars are dragged to push or pull an activity. The drag is measured in whole
 * days off the scale, and at the widest zoom one pixel is most of a day, so
 * the finer zooms are where it is usable.
 */
export function GanttChart({
  all,
  shown,
  changes,
  changedIds,
  dataDate,
  selectedId,
  busy,
  sort,
  onSort,
  onSelect,
  onPush,
}: Props) {
  const [zoom, setZoom] = useState(1);
  const scale = useMemo(() => buildScale(all, ZOOMS[zoom].pxPerDay), [all, zoom]);
  const scroller = useRef<HTMLDivElement>(null);
  const dataDateX = scale ? xOf(scale, dataDate) : null;

  const [drag, setDrag] = useState<{ taskId: string; dx: number } | null>(null);
  const started = useRef<{ taskId: string; x: number } | null>(null);
  const pxPerDay = scale?.pxPerDay ?? 1;
  const onPushRef = useRef(onPush);
  onPushRef.current = onPush;

  /**
   * Open on the data date, and stay there when the zoom changes.
   *
   * The span runs from the earliest actual start in the programme, which on a
   * part-built job is a long way behind the work. Left to itself the chart
   * opens on months of finished history with nothing drawn in them.
   */
  useEffect(() => {
    if (scroller.current && dataDateX !== null) {
      // scrollLeft is in content coordinates, but the frozen grid covers the
      // first GRID pixels of the view - so scrolling to the bar itself hides
      // it behind the grid rather than showing it.
      scroller.current.scrollLeft = Math.max(0, dataDateX - 60);
    }
  }, [dataDateX]);

  useEffect(() => {
    function move(e: MouseEvent) {
      if (started.current) {
        setDrag({ taskId: started.current.taskId, dx: e.clientX - started.current.x });
      }
    }
    function release(e: MouseEvent) {
      const from = started.current;
      started.current = null;
      setDrag(null);
      if (!from) return;
      const dx = e.clientX - from.x;
      const days = Math.round(dx / pxPerDay);
      if (Math.abs(dx) >= DRAG_THRESHOLD && days !== 0) {
        onPushRef.current(from.taskId, days);
      }
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", release);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", release);
    };
  }, [pxPerDay]);

  if (!scale) return <p className="empty">Nothing here has dates to draw.</p>;

  const ticks = monthTicks(scale);
  const showingChanges = changes.size > 0;
  const bodyHeight = shown.length * ROW;
  const draggedDays = drag ? Math.round(drag.dx / pxPerDay) : 0;

  return (
    <>
      <div className="gantt-controls">
        <span className="muted">Zoom</span>
        {ZOOMS.map((z, i) => (
          <button
            key={z.label}
            className={`chip ${i === zoom ? "on" : ""}`}
            onClick={() => setZoom(i)}
          >
            {z.label}
          </button>
        ))}
        <span className="legend muted">
          {showingChanges && (
            <>
              <i className="swatch was" /> before
              <i className="swatch now" /> after
            </>
          )}
          <span className="drag-hint">Drag a bar to push or pull it</span>
        </span>
      </div>

      <div className={`gantt-scroll ${drag ? "dragging" : ""}`} ref={scroller}>
        <div
          className="gantt-inner"
          style={{ width: GRID + scale.width, height: AXIS + bodyHeight }}
        >
          <div className="gantt-axis" style={{ height: AXIS }}>
            <div className="gantt-head" style={{ width: GRID }}>
              {COLUMNS.map((c) => {
                const key = sort.find((k) => k.field === c.key);
                return (
                  <button
                    key={c.key}
                    style={{ width: c.width }}
                    className={`col ${c.key} ${key ? "sorted" : ""}`}
                    onClick={() => onSort(c.key)}
                    title={`Sort by ${c.label.toLowerCase()}`}
                  >
                    {c.label}
                    <i className="arrow">
                      {key ? (key.direction === "asc" ? "↑" : "↓") : ""}
                    </i>
                  </button>
                );
              })}
            </div>
            {ticks.map((t) => (
              <div
                key={t.key}
                className="gantt-month"
                style={{ left: GRID + t.x, width: t.width }}
              >
                <span>{t.label}</span>
              </div>
            ))}
          </div>

          {ticks.map((t) => (
            <div
              key={t.key}
              className="gantt-grid"
              style={{ left: GRID + t.x, top: AXIS, height: bodyHeight }}
            />
          ))}

          {dataDateX !== null && (
            <div
              className="gantt-datadate"
              style={{ left: GRID + dataDateX, top: AXIS, height: bodyHeight }}
              title={`Data date ${formatDateTime(dataDate)}`}
            />
          )}

          {shown.map((a, row) => {
            const bar = barOf(scale, a);
            const change = changes.get(a.task_id);
            const wasX = change?.moved ? xOf(scale, change.early_start_before) : null;
            const wasEnd = change?.moved
              ? xOf(scale, change.early_finish_before)
              : null;
            const movable = a.status !== "TK_Complete" && !busy;
            const beingDragged = drag?.taskId === a.task_id;
            const nudge = beingDragged ? draggedDays * scale.pxPerDay : 0;

            return (
              <div
                key={a.task_id}
                className={[
                  "gantt-row",
                  a.task_id === selectedId ? "selected" : "",
                  changedIds.has(a.task_id) ? "is-changed" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{ top: AXIS + row * ROW, height: ROW }}
                onClick={() => onSelect(a)}
              >
                <div className="gantt-cells" style={{ width: GRID }}>
                  <span
                    className={`code mono ${a.is_critical ? "critical" : ""}`}
                    style={{ width: COLUMNS[0].width }}
                  >
                    {a.task_code}
                  </span>
                  <span
                    className="name"
                    style={{ width: COLUMNS[1].width }}
                    title={`${a.task_name}\n${
                      TASK_TYPE_LABELS[a.task_type] ?? a.task_type
                    } - ${STATUS_LABELS[a.status] ?? a.status}`}
                  >
                    {a.task_name}
                  </span>
                  <span className="mono" style={{ width: COLUMNS[2].width }}>
                    {formatDateTime(a.early_start)}
                  </span>
                  <span className="mono" style={{ width: COLUMNS[3].width }}>
                    {formatDateTime(a.early_finish)}
                  </span>
                  <span className="mono right" style={{ width: COLUMNS[4].width }}>
                    {formatDays(a.remaining_hours, a.hours_per_day)}
                  </span>
                  <span
                    className={`mono right ${floatTone(a.total_float)}`}
                    style={{ width: COLUMNS[5].width }}
                  >
                    {formatDays(a.total_float, a.hours_per_day)}
                  </span>
                </div>

                {wasX !== null && wasEnd !== null && bar && (
                  <div
                    className={`gantt-was ${bar.isMilestone ? "milestone" : ""}`}
                    style={{
                      left: GRID + wasX,
                      width: bar.isMilestone ? undefined : Math.max(3, wasEnd - wasX),
                    }}
                  />
                )}

                {bar && (
                  <div
                    className={[
                      bar.isMilestone ? "gantt-milestone" : "gantt-bar",
                      a.is_critical ? "critical" : "",
                      a.status === "TK_Complete" ? "done" : "",
                      change?.moved ? "moved" : "",
                      movable ? "movable" : "",
                      beingDragged ? "dragging" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{
                      left: GRID + bar.x + nudge,
                      width: bar.isMilestone ? undefined : bar.width,
                    }}
                    title={`${a.task_code}  ${a.task_name}\n${formatDateTime(
                      a.early_start,
                    )} - ${formatDateTime(a.early_finish)}${
                      movable ? "\nDrag to push or pull" : ""
                    }`}
                    onMouseDown={(e) => {
                      if (!movable) return;
                      e.preventDefault();
                      started.current = { taskId: a.task_id, x: e.clientX };
                    }}
                  >
                    {beingDragged && draggedDays !== 0 && (
                      <span className="drag-label">
                        {draggedDays > 0 ? `+${draggedDays}` : draggedDays}d
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
