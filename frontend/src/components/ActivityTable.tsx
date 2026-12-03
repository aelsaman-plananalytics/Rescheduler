import { useMemo, useState } from "react";

import { formatDateTime, formatDays, floatTone } from "../format";
import type { Activity } from "../types";
import { STATUS_LABELS, TASK_TYPE_LABELS } from "../types";

interface Props {
  activities: Activity[];
  hoursPerDay: number;
  selectedId: string | null;
  onSelect: (activity: Activity) => void;
}

export function ActivityTable({
  activities,
  hoursPerDay,
  selectedId,
  onSelect,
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

  return (
    <section className="panel activities">
      <header className="panel-head">
        <h2>Activities</h2>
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

      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Start</th>
              <th>Finish</th>
              <th className="right">Float</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr
                key={a.task_id}
                onClick={() => onSelect(a)}
                className={[
                  a.task_id === selectedId ? "selected" : "",
                  a.is_critical ? "is-critical" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={`${TASK_TYPE_LABELS[a.task_type] ?? a.task_type} - ${
                  STATUS_LABELS[a.status] ?? a.status
                }`}
              >
                <td className="mono">{a.task_code}</td>
                <td className="name">{a.task_name}</td>
                <td className="mono">{formatDateTime(a.early_start)}</td>
                <td className="mono">{formatDateTime(a.early_finish)}</td>
                <td className={`right mono ${floatTone(a.total_float)}`}>
                  {formatDays(a.total_float, hoursPerDay)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="empty">Nothing matches that.</p>}
      </div>
    </section>
  );
}
