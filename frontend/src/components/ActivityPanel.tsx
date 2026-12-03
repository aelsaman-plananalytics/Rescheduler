import { useMemo, useState } from "react";

import { GanttChart } from "./GanttChart";
import type { Activity, Diff } from "../types";

interface Props {
  activities: Activity[];
  dataDate: string | null;
  diff: Diff | null;
  /** Activities the user changed, as against those that moved because of it. */
  changedIds: Set<string>;
  selectedId: string | null;
  busy: boolean;
  onSelect: (activity: Activity) => void;
  onPush: (taskId: string, days: number) => void;
}

/**
 * The programme: the activity table and the bars, together.
 *
 * They were a pair of views behind a toggle, which made the obvious question -
 * where is this row's bar - a matter of switching and finding it again. The
 * table is now the frozen left of the chart, so a row and its bar are the same
 * row and cannot be looked at separately.
 */
export function ActivityPanel({
  activities,
  dataDate,
  diff,
  changedIds,
  selectedId,
  busy,
  onSelect,
  onPush,
}: Props) {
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
        <h2>Programme</h2>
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
      ) : (
        <GanttChart
          all={activities}
          shown={shown}
          changes={changes}
          changedIds={changedIds}
          dataDate={dataDate}
          selectedId={selectedId}
          busy={busy}
          onSelect={onSelect}
          onPush={onPush}
        />
      )}
    </section>
  );
}
