import { useMemo, useState } from "react";

import { ActivityTable } from "./ActivityTable";
import { GanttChart } from "./GanttChart";
import type { Activity, Diff } from "../types";

interface Props {
  activities: Activity[];
  hoursPerDay: number;
  dataDate: string | null;
  diff: Diff | null;
  /** Activities the user changed, as against those that moved because of it. */
  changedIds: Set<string>;
  selectedId: string | null;
  onSelect: (activity: Activity) => void;
}

/**
 * The filters belong here rather than in either view, so switching between
 * the table and the chart keeps the same subset of the programme in front of
 * you instead of resetting it.
 */
export function ActivityPanel({
  activities,
  hoursPerDay,
  dataDate,
  diff,
  changedIds,
  selectedId,
  onSelect,
}: Props) {
  const [view, setView] = useState<"table" | "gantt">("table");
  const [query, setQuery] = useState("");
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [hideComplete, setHideComplete] = useState(true);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return activities.filter((a) => {
      if (criticalOnly && !a.is_critical) return false;
      if (hideComplete && a.status === "TK_Complete") return false;
      if (!needle) return true;
      return (
        a.task_code.toLowerCase().includes(needle) ||
        a.task_name.toLowerCase().includes(needle)
      );
    });
  }, [activities, query, criticalOnly, hideComplete]);

  const changes = useMemo(() => {
    const map = new Map<string, Diff["changes"][number]>();
    for (const c of diff?.changes ?? []) map.set(c.task_id, c);
    return map;
  }, [diff]);

  return (
    <section className="panel activities">
      <header className="panel-head">
        <div className="views">
          <button
            className={`chip ${view === "table" ? "on" : ""}`}
            onClick={() => setView("table")}
          >
            Table
          </button>
          <button
            className={`chip ${view === "gantt" ? "on" : ""}`}
            onClick={() => setView("gantt")}
          >
            Gantt
          </button>
        </div>
        <span className="muted">
          {shown.length} of {activities.length}
        </span>
      </header>

      <div className="filters">
        <input
          type="search"
          value={query}
          placeholder="Search code or name"
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search activities"
        />
        <label>
          <input
            type="checkbox"
            checked={criticalOnly}
            onChange={(e) => setCriticalOnly(e.target.checked)}
          />
          Critical only
        </label>
        <label>
          <input
            type="checkbox"
            checked={hideComplete}
            onChange={(e) => setHideComplete(e.target.checked)}
          />
          Hide complete
        </label>
      </div>

      {shown.length === 0 ? (
        <p className="empty">Nothing matches that.</p>
      ) : view === "table" ? (
        <ActivityTable
          shown={shown}
          hoursPerDay={hoursPerDay}
          changedIds={changedIds}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      ) : (
        <GanttChart
          all={activities}
          shown={shown}
          changes={changes}
          changedIds={changedIds}
          dataDate={dataDate}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      )}
    </section>
  );
}
