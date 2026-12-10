import { useMemo, useState } from "react";

import { formatDays } from "../format";
import type { Activity, Link, PendingLink } from "../types";
import { LINK_TYPE_LABELS } from "../types";

interface Props {
  activity: Activity;
  activities: Activity[];
  links: Link[];
  pending: PendingLink[];
  busy: boolean;
  onAdd: (link: PendingLink) => void;
  onCut: (link: Link) => void;
  onUndo: (link: PendingLink) => void;
}

const TYPES = ["PR_FS", "PR_SS", "PR_FF", "PR_SF"];

/** A link to draw: one that is in the programme, or one waiting to be added. */
interface Row {
  link: Link;
  pendingAdd?: PendingLink;
}

function keyOf(l: { pred_task_id: string; task_id: string; pred_type: string }) {
  return `${l.pred_task_id}|${l.task_id}|${l.pred_type}`;
}

/**
 * The logic around one activity: what it waits on and what it drives.
 *
 * Cut links stay on screen struck through rather than disappearing, because a
 * change you cannot see is a change you cannot undo - and the whole set is
 * resent on every call, so undoing is just removing it from the set.
 */
export function LogicPanel({
  activity,
  activities,
  links,
  pending,
  busy,
  onAdd,
  onCut,
  onUndo,
}: Props) {
  const [direction, setDirection] = useState<"pred" | "succ">("pred");
  const [other, setOther] = useState("");
  const [type, setType] = useState("PR_FS");
  const [lagDays, setLagDays] = useState("0");

  const byId = useMemo(
    () => new Map(activities.map((a) => [a.task_id, a])),
    [activities],
  );
  const byCode = useMemo(
    () => new Map(activities.map((a) => [a.task_code, a])),
    [activities],
  );
  const cut = useMemo(
    () => new Set(pending.filter((p) => p.action === "remove").map(keyOf)),
    [pending],
  );

  const perDay = activity.hours_per_day || 8;
  const added = pending.filter((p) => p.action === "add");
  const existing = links.filter(
    (l) => l.pred_task_id === activity.task_id || l.task_id === activity.task_id,
  );

  /**
   * Links on one side of this activity. Asking for predecessors means the
   * links where *this* activity is the successor, which reads backwards and
   * is worth naming rather than inlining.
   */
  const rows = (asPredecessor: boolean): Row[] => {
    const onThisSide = (l: Link) =>
      asPredecessor
        ? l.task_id === activity.task_id
        : l.pred_task_id === activity.task_id;
    return [
      ...existing.filter(onThisSide).map((l): Row => ({ link: l })),
      ...added.filter(onThisSide).map((p): Row => ({ link: p, pendingAdd: p })),
    ];
  };

  const chosen = byCode.get(other.trim());
  const canAdd =
    chosen !== undefined && chosen.task_id !== activity.task_id && !busy;

  function submit() {
    if (!chosen) return;
    const pred = direction === "pred" ? chosen : activity;
    const succ = direction === "pred" ? activity : chosen;
    onAdd({
      pred_task_id: pred.task_id,
      task_id: succ.task_id,
      pred_code: pred.task_code,
      task_code: succ.task_code,
      pred_type: type,
      lag_hr_cnt: (Number(lagDays) || 0) * perDay,
      hoursPerDay: perDay,
      action: "add",
    });
    setOther("");
    setLagDays("0");
  }

  function list(asPredecessor: boolean, label: string) {
    const shown = rows(asPredecessor);
    return (
      <div className="logic-list">
        <h3>
          {label} <span className="muted">({shown.length})</span>
        </h3>
        {shown.length === 0 && <p className="empty">None.</p>}
        <ul>
          {shown.map(({ link, pendingAdd }) => {
            const otherId = asPredecessor ? link.pred_task_id : link.task_id;
            const otherActivity = byId.get(otherId);
            const isCut = cut.has(keyOf(link));
            return (
              <li
                key={keyOf(link)}
                className={[isCut ? "cut" : "", pendingAdd ? "added" : ""]
                  .filter(Boolean)
                  .join(" ")}
              >
                <span className="type">
                  {LINK_TYPE_LABELS[link.pred_type] ?? link.pred_type}
                </span>
                <span className="mono code">
                  {otherActivity?.task_code ?? otherId}
                </span>
                <span className="gantt-name">{otherActivity?.task_name}</span>
                {link.lag_hr_cnt !== 0 && (
                  <span className="muted lag">
                    {formatDays(link.lag_hr_cnt, perDay)} lag
                  </span>
                )}
                {pendingAdd ? (
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => onUndo(pendingAdd)}
                  >
                    Undo
                  </button>
                ) : isCut ? (
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() =>
                      onUndo(pending.find((p) => keyOf(p) === keyOf(link))!)
                    }
                  >
                    Restore
                  </button>
                ) : (
                  <button className="link" disabled={busy} onClick={() => onCut(link)}>
                    Cut
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>Logic</h2>
      </header>

      {list(true, "Waits on")}
      {list(false, "Drives")}

      <form
        className="logic-add"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h3>Add a link</h3>
        <fieldset>
          <label>
            <input
              type="radio"
              checked={direction === "pred"}
              onChange={() => setDirection("pred")}
            />
            Waits on
          </label>
          <label>
            <input
              type="radio"
              checked={direction === "succ"}
              onChange={() => setDirection("succ")}
            />
            Drives
          </label>
        </fieldset>

        <label className="field">
          <span>Activity</span>
          <input
            list="activity-codes"
            value={other}
            placeholder="Code"
            onChange={(e) => setOther(e.target.value)}
          />
        </label>
        <datalist id="activity-codes">
          {activities.map((a) => (
            <option key={a.task_id} value={a.task_code}>
              {a.task_name}
            </option>
          ))}
        </datalist>

        <label className="field">
          <span>Type</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {LINK_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <span>Lag</span>
          <input
            type="number"
            step="0.5"
            value={lagDays}
            onChange={(e) => setLagDays(e.target.value)}
            aria-label="Lag in days"
          />
          <span className="muted">days</span>
        </label>

        <button type="submit" disabled={!canAdd}>
          Add link
        </button>
        {other.trim() && !chosen && (
          <p className="hint">No activity with that code.</p>
        )}
      </form>
    </section>
  );
}
