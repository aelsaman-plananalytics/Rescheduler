import { formatDateTime, formatDays, formatSlip, floatTone } from "../format";
import type { Diff, PulledBack } from "../types";

interface Props {
  diff: Diff;
  hoursPerDay: number;
  stale: boolean;
  onReport?: () => void;
}

export function DiffPanel({ diff, hoursPerDay, stale, onReport }: Props) {
  const slip = diff.slip_hours ?? 0;
  // An earlier completion date bought with negative float is not an
  // improvement, and must not be coloured as one. A mandatory constraint can
  // pull the last activity in front of its own predecessors, which shortens
  // the programme on paper and makes it unbuildable in fact.
  const broken = diff.newly_negative.length > 0;
  const tone = broken || slip > 0 ? "worse" : slip < 0 ? "better" : "flat";
  const eroded = diff.changes
    .filter((c) => (c.float_lost ?? 0) > 0)
    .sort((a, b) => (b.float_lost ?? 0) - (a.float_lost ?? 0));

  return (
    <section className={`panel ${stale ? "stale" : ""}`}>
      <header className="panel-head">
        <h2>Impact{stale ? " (out of date)" : ""}</h2>
        {onReport && !stale && (
          <button className="link" onClick={onReport}>
            Report
          </button>
        )}
      </header>

      <div className={`headline ${tone}`}>
        <p className="slip">{formatSlip(diff.slip_hours, hoursPerDay)}</p>
        <p className="muted mono">
          {formatDateTime(diff.completion_before)} &rarr;{" "}
          {formatDateTime(diff.completion_after)}
        </p>
      </div>

      {diff.newly_negative.length > 0 && (
        <div className="alarm">
          <strong>
            {diff.newly_negative.length} activit
            {diff.newly_negative.length === 1 ? "y has" : "ies have"} gone negative.
          </strong>
          {slip <= 0 && (
            <p>
              The completion date has not slipped, but that is not good news - a
              mandatory date has pushed work in front of its own predecessors, so
              the programme as shown cannot be built.
            </p>
          )}
          <p className="mono">{diff.newly_negative.join(", ")}</p>
        </div>
      )}

      {(diff.pulled_back ?? []).length > 0 && (
        <div className="note">
          <p>
            <strong>Put back by the reschedule:</strong> no constraint held{" "}
            {diff.pulled_back!.length === 1 ? "this date" : "these dates"}, so each
            activity went where its logic and the data date allow, as in P6.
          </p>
          <ul className="pulled-back">
            {diff.pulled_back!.map((p) => (
              <li key={p.task_id}>{pulledBack(p)}</li>
            ))}
          </ul>
        </div>
      )}

      {diff.replaced_constraints.length > 0 && (
        <p className="note">
          {diff.replaced_constraints.length === 1
            ? "This replaced an existing constraint: "
            : "These replaced existing constraints: "}
          {diff.replaced_constraints.join("; ")}.
        </p>
      )}

      <dl className="counts">
        <div>
          <dt>Moved</dt>
          <dd>{diff.moved_count}</dd>
        </div>
        <div>
          <dt>Float changed</dt>
          <dd>{diff.changes.length - diff.moved_count}</dd>
        </div>
        <div>
          <dt>Untouched</dt>
          <dd>{diff.unchanged_count}</dd>
        </div>
        <div>
          <dt>Newly critical</dt>
          <dd>{diff.newly_critical.length}</dd>
        </div>
      </dl>

      {diff.changes.length === 0 && (
        <p className="empty">Nothing changed anywhere in the programme.</p>
      )}

      {diff.moved_count > 0 && (
        <>
          <h3>What moved</h3>
          <div className="table-scroll short">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Was</th>
                  <th>Now</th>
                </tr>
              </thead>
              <tbody>
                {diff.changes
                  .filter((c) => c.moved)
                  .map((c) => (
                    <tr key={c.task_id} title={c.task_name}>
                      <td className="mono">{c.task_code}</td>
                      <td className="mono">
                        {formatDateTime(c.early_start_before)}
                      </td>
                      <td className="mono">{formatDateTime(c.early_start_after)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {eroded.length > 0 && (
        <>
          <h3>Float eroded</h3>
          <div className="table-scroll short">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th className="right">Lost</th>
                  <th className="right">Left</th>
                </tr>
              </thead>
              <tbody>
                {eroded.map((c) => (
                  <tr
                    key={c.task_id}
                    title={c.task_name}
                    className={c.became_critical ? "is-critical" : ""}
                  >
                    <td className="mono">{c.task_code}</td>
                    <td className="right mono">
                      {formatDays(c.float_lost, hoursPerDay)}
                    </td>
                    <td
                      className={`right mono ${floatTone(c.total_float_after)}`}
                    >
                      {formatDays(c.total_float_after, hoursPerDay)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

/** One date that did not stick, and what put it where it went. */
export function pulledBack(p: PulledBack): string {
  const end = p.anchor === "start" ? "start" : "finish";
  const by = p.held_by.length ? `driven by ${p.held_by.join(" and ")}` : "held at the data date";
  return `${p.task_code}: asked to ${end} ${formatDateTime(p.asked)}, scheduled ${formatDateTime(p.scheduled)} - ${by}.`;
}
