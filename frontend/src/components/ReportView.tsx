import { formatDate, formatDateTime, formatDays, formatSlip } from "../format";
import type { Activity, Diff, Programme } from "../types";

export interface AppliedMove {
  activity: Activity;
  anchor: "start" | "finish";
  hard: boolean;
}

interface Props {
  programme: Programme;
  move: AppliedMove;
  diff: Diff;
  onClose: () => void;
}

/**
 * The change report: the thing that leaves this tool and goes to someone else.
 *
 * It is a document rather than a screen, so it has to carry its own context -
 * which programme, which data date, what was changed and on what basis -
 * because the person reading it will not have the tool in front of them.
 *
 * The limitations are reproduced here deliberately. A report that goes into a
 * claim or a client meeting is a worse place for a silent error than a panel
 * on screen, so anything the tool could not account for is stated in the
 * document itself rather than left behind in the session that made it.
 */
export function ReportView({ programme, move, diff, onClose }: Props) {
  const slip = diff.slip_hours ?? 0;
  const eroded = diff.changes
    .filter((c) => (c.float_lost ?? 0) > 0)
    .sort((a, b) => (b.float_lost ?? 0) - (a.float_lost ?? 0));
  const moved = diff.changes.filter((c) => c.moved);
  const wrong = programme.limitations.filter((l) => l.severity === "unsupported");
  const unproven = programme.limitations.filter((l) => l.severity === "unverified");

  const was = move.anchor === "start"
    ? move.activity.early_start
    : move.activity.early_finish;
  const now = move.anchor === "start"
    ? moved.find((c) => c.task_id === move.activity.task_id)?.early_start_after
    : moved.find((c) => c.task_id === move.activity.task_id)?.early_finish_after;

  return (
    <div className="report-overlay">
      <div className="report-actions">
        <button onClick={() => window.print()}>Save as PDF or print</button>
        <button className="link" onClick={onClose}>
          Back to the programme
        </button>
      </div>

      <article className="report">
        <header>
          <h1>Change impact report</h1>
          <dl className="meta">
            <div>
              <dt>Programme</dt>
              <dd>{programme.name}</dd>
            </div>
            <div>
              <dt>Data date</dt>
              <dd>{formatDateTime(programme.data_date)}</dd>
            </div>
            <div>
              <dt>Prepared</dt>
              <dd>{formatDate(new Date().toISOString())}</dd>
            </div>
          </dl>
        </header>

        <section>
          <h2>The change</h2>
          <p className="change-line">
            <strong className="mono">{move.activity.task_code}</strong>{" "}
            {move.activity.task_name}
          </p>
          <p>
            {move.anchor === "start" ? "Start" : "Finish"} moved from{" "}
            <span className="mono">{formatDateTime(was)}</span> to{" "}
            <span className="mono">{formatDateTime(now ?? was)}</span>.
          </p>
          <p className="basis">
            Applied as{" "}
            {move.hard
              ? "a mandatory date, which overrides the logic and may drive float negative"
              : `a ${move.anchor === "start" ? "start" : "finish"}-on-or-after constraint, which holds the logic intact`}
            . The programme was then rescheduled in full.
          </p>
          {diff.replaced_constraint && (
            <p className="basis">
              This replaced an existing constraint on the activity:{" "}
              {diff.replaced_constraint}.
            </p>
          )}
        </section>

        <section>
          <h2>Effect on completion</h2>
          <p className="report-headline">{formatSlip(diff.slip_hours, programme.hours_per_day)}</p>
          <p>
            Planned completion moves from{" "}
            <span className="mono">{formatDateTime(diff.completion_before)}</span> to{" "}
            <span className="mono">{formatDateTime(diff.completion_after)}</span>,
            measured in working time on the programme calendar.
          </p>
          {diff.newly_negative.length > 0 && (
            <div className="report-alarm">
              <p>
                <strong>
                  {diff.newly_negative.length} activit
                  {diff.newly_negative.length === 1 ? "y has" : "ies have"} gone into
                  negative float.
                </strong>
              </p>
              {slip <= 0 && (
                <p>
                  The completion date has not slipped, but the programme as shown
                  cannot be built: a mandatory date has placed work ahead of its own
                  predecessors. The earlier finish is an artefact of that, not an
                  improvement.
                </p>
              )}
              <p className="mono">{diff.newly_negative.join(", ")}</p>
            </div>
          )}
        </section>

        <section>
          <h2>Summary</h2>
          <table className="summary-table">
            <tbody>
              <tr>
                <td>Activities whose dates moved</td>
                <td className="right">{diff.moved_count}</td>
              </tr>
              <tr>
                <td>Activities whose float changed</td>
                <td className="right">{diff.changes.length - diff.moved_count}</td>
              </tr>
              <tr>
                <td>Activities unaffected</td>
                <td className="right">{diff.unchanged_count}</td>
              </tr>
              <tr>
                <td>Newly critical</td>
                <td className="right">{diff.newly_critical.length}</td>
              </tr>
              <tr>
                <td>Newly negative</td>
                <td className="right">{diff.newly_negative.length}</td>
              </tr>
            </tbody>
          </table>
        </section>

        {moved.length > 0 && (
          <section>
            <h2>Activities that moved</h2>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Activity</th>
                  <th>Start was</th>
                  <th>Start now</th>
                </tr>
              </thead>
              <tbody>
                {moved.map((c) => (
                  <tr key={c.task_id}>
                    <td className="mono">{c.task_code}</td>
                    <td>{c.task_name}</td>
                    <td className="mono">{formatDateTime(c.early_start_before)}</td>
                    <td className="mono">{formatDateTime(c.early_start_after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {eroded.length > 0 && (
          <section>
            <h2>Float eroded</h2>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Activity</th>
                  <th className="right">Float lost</th>
                  <th className="right">Float left</th>
                </tr>
              </thead>
              <tbody>
                {eroded.slice(0, 40).map((c) => (
                  <tr key={c.task_id}>
                    <td className="mono">{c.task_code}</td>
                    <td>{c.task_name}</td>
                    <td className="right mono">
                      {formatDays(c.float_lost, programme.hours_per_day)}
                    </td>
                    <td className="right mono">
                      {formatDays(c.total_float_after, programme.hours_per_day)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {eroded.length > 40 && (
              <p className="basis">
                Showing the 40 largest of {eroded.length} activities that lost float.
              </p>
            )}
          </section>
        )}

        <section className="basis-section">
          <h2>Basis of this report</h2>
          <p>
            The programme was rescheduled from its data date using its own
            calendars, logic, lags, constraints and recorded progress, reproducing
            Primavera P6's scheduling. Criticality is taken from{" "}
            {programme.critical_by}, as the programme itself is configured.
            Durations and float are stated in working days on the programme
            calendar.
          </p>

          {wrong.length > 0 && (
            <>
              <h3>Not accounted for</h3>
              <p>
                This programme contains features the rescheduler does not
                implement. The figures above are affected and should not be relied
                on without checking them in P6:
              </p>
              <ul>
                {wrong.map((l) => (
                  <li key={l.code}>{l.message}</li>
                ))}
              </ul>
            </>
          )}

          {unproven.length > 0 && (
            <>
              <h3>Implemented but unverified</h3>
              <p>
                These are handled, but no programme using them has yet been checked
                against P6's own output:
              </p>
              <ul>
                {unproven.map((l) => (
                  <li key={l.code}>{l.message}</li>
                ))}
              </ul>
            </>
          )}

          <p className="footnote">
            This is an analysis of a proposed change. The programme of record is
            unchanged and no schedule file has been modified.
          </p>
        </section>
      </article>
    </div>
  );
}
