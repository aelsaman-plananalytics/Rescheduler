import { useMemo, useState } from "react";

import { GanttChart } from "./GanttChart";
import { activeCount, applyFilters, CLEARED, NO_FILTERS } from "../filtering";
import type { Filters } from "../filtering";
import { nextKeys, sortActivities } from "../sorting";
import type { SortField, SortKey } from "../sorting";
import type { Activity, Diff, WbsNode } from "../types";

interface Props {
  activities: Activity[];
  wbs: WbsNode[];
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
  wbs,
  dataDate,
  diff,
  changedIds,
  selectedId,
  busy,
  onSelect,
  onPush,
}: Props) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<SortKey[]>([]);
  const [open, setOpen] = useState(false);

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters({ ...filters, [key]: value });

  const shown = useMemo(
    () => sortActivities(applyFilters(activities, filters), sort),
    [activities, filters, sort],
  );

  const changes = useMemo(() => {
    const map = new Map<string, Diff["changes"][number]>();
    for (const c of diff?.changes ?? []) map.set(c.task_id, c);
    return map;
  }, [diff]);

  const on = activeCount(filters);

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
          value={filters.query}
          placeholder="Search code or name"
          onChange={(e) => set("query", e.target.value)}
          aria-label="Search activities"
        />
        <button className={`chip ${on ? "on" : ""}`} onClick={() => setOpen(!open)}>
          Filters{on ? ` (${on})` : ""}
        </button>
        {on > 0 && (
          <button className="link" onClick={() => setFilters(CLEARED)}>
            Clear
          </button>
        )}
        {sort.length > 0 && (
          <button className="link" onClick={() => setSort([])}>
            Unsort
          </button>
        )}
      </div>

      {open && (
        <div className="filter-panel">
          <label className="field">
            <span>Status</span>
            <select
              value={filters.status}
              onChange={(e) => set("status", e.target.value as Filters["status"])}
            >
              <option value="">Any status</option>
              <option value="incomplete">Not finished</option>
              <option value="notStarted">Not started</option>
              <option value="inProgress">In progress</option>
              <option value="complete">Complete</option>
            </select>
          </label>

          <label className="field">
            <span>Float</span>
            <select
              value={filters.criticality}
              onChange={(e) =>
                set("criticality", e.target.value as Filters["criticality"])
              }
            >
              <option value="">Any float</option>
              <option value="critical">Critical</option>
              <option value="nonCritical">Not critical</option>
              <option value="negative">Negative float</option>
            </select>
          </label>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={filters.milestonesOnly}
              onChange={(e) => set("milestonesOnly", e.target.checked)}
            />
            Milestones only
          </label>

          <div className="wbs">
            <div className="wbs-head">
              <span className="muted">
                WBS{filters.wbsIds.length ? ` (${filters.wbsIds.length})` : ""}
              </span>
              {filters.wbsIds.length > 0 && (
                <button className="link" onClick={() => set("wbsIds", [])}>
                  All
                </button>
              )}
            </div>
            <ul>
              {wbs.map((node) => (
                <li key={node.wbs_id}>
                  <label title={node.path}>
                    <input
                      type="checkbox"
                      checked={filters.wbsIds.includes(node.wbs_id)}
                      onChange={() =>
                        set(
                          "wbsIds",
                          filters.wbsIds.includes(node.wbs_id)
                            ? filters.wbsIds.filter((id) => id !== node.wbs_id)
                            : [...filters.wbsIds, node.wbs_id],
                        )
                      }
                    />
                    <span className="wbs-path">{node.path}</span>
                    <span className="muted">{node.activity_count}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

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
          sort={sort}
          onSort={(field: SortField) => setSort(nextKeys(sort, field))}
          onSelect={onSelect}
          onPush={onPush}
        />
      )}
    </section>
  );
}
