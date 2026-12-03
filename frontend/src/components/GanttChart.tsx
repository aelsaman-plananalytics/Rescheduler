import { useEffect, useMemo, useRef, useState } from "react";

import { barOf, buildScale, monthTicks, xOf, ZOOMS } from "../gantt";
import { formatDateTime } from "../format";
import type { Activity, Change } from "../types";

interface Props {
  all: Activity[];
  shown: Activity[];
  changes: Map<string, Change>;
  changedIds: Set<string>;
  dataDate: string | null;
  selectedId: string | null;
  onSelect: (activity: Activity) => void;
}

const ROW = 22;
const AXIS = 26;
const LABELS = 210;

/**
 * Bars for the activities, and - once a change has been run - a hollow bar
 * showing where each one used to be. That comparison is the reason to draw a
 * Gantt in this tool at all; a chart of the current dates alone is something
 * P6 already does better.
 *
 * The scale is built from every activity rather than the filtered ones, so the
 * axis holds still when the list is narrowed and two filtered views stay
 * comparable.
 */
export function GanttChart({
  all,
  shown,
  changes,
  changedIds,
  dataDate,
  selectedId,
  onSelect,
}: Props) {
  const [zoom, setZoom] = useState(0);
  const scale = useMemo(() => buildScale(all, ZOOMS[zoom].pxPerDay), [all, zoom]);
  const scroller = useRef<HTMLDivElement>(null);
  const dataDateX = scale ? xOf(scale, dataDate) : null;

  /**
   * Open on the data date, and stay there when the zoom changes.
   *
   * The span runs from the earliest actual start in the programme, which on a
   * part-built job is a long way behind the work. Left to itself the chart
   * opens on months of finished history with nothing drawn in them.
   */
  useEffect(() => {
    if (scroller.current && dataDateX !== null) {
      // scrollLeft is in content coordinates, but the frozen label column
      // covers the first LABELS pixels of the view - so scrolling to the bar
      // itself hides it behind the labels rather than showing it.
      scroller.current.scrollLeft = Math.max(0, dataDateX - 60);
    }
  }, [dataDateX]);

  if (!scale) return <p className="empty">Nothing here has dates to draw.</p>;

  const ticks = monthTicks(scale);
  const showingChanges = changes.size > 0;
  const bodyHeight = shown.length * ROW;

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
        {showingChanges && (
          <span className="legend muted">
            <i className="swatch was" /> before
            <i className="swatch now" /> after
          </span>
        )}
      </div>

      <div className="gantt-scroll" ref={scroller}>
        <div
          className="gantt-inner"
          style={{ width: LABELS + scale.width, height: AXIS + bodyHeight }}
        >
          <div className="gantt-axis" style={{ height: AXIS }}>
            <div className="gantt-axis-corner" style={{ width: LABELS }} />
            {ticks.map((t) => (
              <div
                key={t.key}
                className="gantt-month"
                style={{ left: LABELS + t.x, width: t.width }}
              >
                <span>{t.label}</span>
              </div>
            ))}
          </div>

          {ticks.map((t) => (
            <div
              key={t.key}
              className="gantt-grid"
              style={{ left: LABELS + t.x, top: AXIS, height: bodyHeight }}
            />
          ))}

          {dataDateX !== null && (
            <div
              className="gantt-datadate"
              style={{ left: LABELS + dataDateX, top: AXIS, height: bodyHeight }}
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
                title={`${a.task_code}  ${a.task_name}\n${formatDateTime(
                  a.early_start,
                )} - ${formatDateTime(a.early_finish)}`}
              >
                <div
                  className={`gantt-label ${a.is_critical ? "critical" : ""}`}
                  style={{ width: LABELS }}
                >
                  <span className="mono">{a.task_code}</span>
                  <span className="gantt-name">{a.task_name}</span>
                </div>

                {wasX !== null && wasEnd !== null && bar && (
                  <div
                    className={`gantt-was ${bar.isMilestone ? "milestone" : ""}`}
                    style={{
                      left: LABELS + wasX,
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
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{
                      left: LABELS + bar.x,
                      width: bar.isMilestone ? undefined : bar.width,
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
