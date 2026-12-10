import { formatDate, formatDateTime, formatDays } from "../format";
import type { CriticalForce, Force, Programme } from "../types";

interface Props {
  programme: Programme;
  result: CriticalForce;
  onClose: () => void;
}

/**
 * The critical force report: which activities can bring a milestone in, by
 * how much, and - for those that cannot on their own - what is stopping them.
 * A zero with no reason would tell a PM nothing can be done when two
 * co-driving activities, cut together, are the whole of the problem.
 */
export function CriticalForceView({ programme, result, onClose }: Props) {
  const byId = new Map(programme.activities.map((a) => [a.task_id, a]));
  // Pull is measured on the milestone's own calendar.
  const perDay = byId.get(result.milestone_id)?.hours_per_day ?? programme.hours_per_day;
  const tested = result.forces.filter((f) => f.pull_hours !== null);
  const pulling = tested.filter((f) => (f.pull_hours ?? 0) > 0);
  const stuck = tested.filter((f) => (f.pull_hours ?? 0) <= 0);
  const untested = result.forces.filter((f) => f.pull_hours === null);

  const ownDays = (f: Force) =>
    formatDays(f.remaining_hours, byId.get(f.task_id)?.hours_per_day ?? programme.hours_per_day);
  const pullOf = new Map(tested.map((f) => [f.task_code, f.pull_hours]));
  const why = (f: Force) => specialCase(f, (code) => formatDays(pullOf.get(code) ?? null, perDay));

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
          <h1>Critical force report</h1>
          <dl className="meta">
            <div>
              <dt>Milestone</dt>
              <dd>
                {result.milestone_code} {result.milestone_name}
              </dd>
            </div>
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
          <h2>Biggest impact</h2>
          <p className="report-headline">
            {pulling.length === 0
              ? `Nothing on its own brings ${result.milestone_code} in`
              : `${pulling[0].task_code} ${pulling[0].task_name} brings ${result.milestone_code} in by ${formatDays(pulling[0].pull_hours, perDay)}`}
          </p>
          <p>
            {result.milestone_code} finishes{" "}
            <span className="mono">{formatDateTime(result.finish)}</span>,{" "}
            {holding(result.held_by, result.held_by_constraint)}.{" "}
            {pulling.length} of {tested.length} activities tested on its driving
            paths bring it in on their own.
            {stuck.length > 0 &&
              ` ${stuck.length} did not, and each is explained under Special cases.`}
          </p>
        </section>

        {pulling.length > 0 && (
          <section>
            <h2>What brings it in</h2>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Activity</th>
                  <th className="right">Rem dur</th>
                  <th className="right">Pulls in by</th>
                  <th>Milestone would finish</th>
                  <th>Then held by</th>
                </tr>
              </thead>
              <tbody>
                {pulling.map((f) => (
                  <tr key={f.task_id}>
                    <td className="mono">{f.task_code}</td>
                    <td>{f.task_name}</td>
                    <td className="right mono">{ownDays(f)}</td>
                    <td className="right mono">{formatDays(f.pull_hours, perDay)}</td>
                    <td className="mono">{formatDateTime(f.finish_after)}</td>
                    <td>{heldBy(f)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              <strong>These figures do not add up.</strong> Each one is that
              activity cut on its own, with everything else as it is. Cut two
              and the gain is usually less than the two figures together,
              because once the first is cut something else takes over holding
              the milestone - the activity named in the last column. That is
              the next thing to work on.
            </p>
          </section>
        )}

        {stuck.length > 0 && (
          <section>
            <h2>Special cases</h2>
            <p>
              These are on the driving path, so they look as if they should
              matter - but cut on their own, the milestone did not move. That
              is not the same as not mattering. Each row says what held the
              milestone instead.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Activity</th>
                  <th className="right">Rem dur</th>
                  <th>Why the milestone did not move</th>
                </tr>
              </thead>
              <tbody>
                {stuck.map((f) => (
                  <tr key={f.task_id}>
                    <td className="mono">{f.task_code}</td>
                    <td>{f.task_name}</td>
                    <td className="right mono">{ownDays(f)}</td>
                    <td>{why(f)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {untested.length > 0 && (
          <section>
            <h2>On the driving path, not tested</h2>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Activity</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {untested.map((f) => (
                  <tr key={f.task_id}>
                    <td className="mono">{f.task_code}</td>
                    <td>{f.task_name}</td>
                    <td>{capitalise(f.skipped ?? "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="basis-section">
          <h2>Basis of this report</h2>
          <p>
            Each activity on a driving path into {result.milestone_code} - the
            activities that drive it, the ones that drive those, and so on back
            to the data date - had its remaining duration set to zero, one at a
            time, and the programme was rescheduled from its data date. Every
            test started again from the programme as imported, so no result
            depends on another. The pull is how much earlier the milestone
            finishes, in working days on its own calendar.
          </p>
          <p>
            Taking an activity to zero is a best case, not a plan: no work is
            done in no time. Each figure is the most that activity could ever
            give back, which is what makes it the right measure for deciding
            where to look first.
          </p>
          <p>
            {result.off_path === 0
              ? "Every activity upstream of the milestone is on a driving path into it."
              : `${result.off_path} other activit${result.off_path === 1 ? "y sits" : "ies sit"} upstream of the milestone but on no driving path into it. Each has float to spare, and taking time out of it only adds to that float, so none of them can bring the milestone in and they were not tested.`}{" "}
            Proposed changes in the change set are not included.
          </p>
          <p className="footnote">
            This is an analysis. The programme of record is unchanged and no
            schedule file has been modified.
          </p>
        </section>
      </article>
    </div>
  );
}

function holding(held: string[], constraint: boolean): string {
  if (held.length) return `driven by ${held.join(" and ")}`;
  if (constraint) return "held by its own constraint";
  return "held at the data date";
}

function heldBy(f: Force): string {
  if (f.held_by.length) return f.held_by.join(", ");
  if (f.held_by_constraint) return "The milestone's constraint";
  return "The data date";
}

/** Why cutting an activity on the driving path left the milestone where it was. */
export function specialCase(f: Force, pullOf: (code: string) => string): string {
  const others = f.held_by.join(" and ");
  const parallel = `Runs in parallel with ${others}, which still ${f.held_by.length === 1 ? "holds" : "hold"} the milestone.`;
  const roots = f.meets_at.join(" and ");
  switch (f.case) {
    case "constraint":
      return "The milestone's own constraint holds it once this is cut - logic no longer sets its date.";
    case "shared_root":
      return `${parallel} Both chains run back to ${roots}: cut ${f.meets_at.length === 1 ? "that" : "those"} instead, which moves both at once (${f.meets_at.map((c) => `${c} brings it in by ${pullOf(c)}`).join(", ")}).`;
    case "uncuttable_root":
      return `${parallel} The chains meet at ${roots}, which has no duration to cut and nothing behind it driving it, so only cutting both together brings the milestone in.`;
    case "separate_chains":
      return `${parallel} The two chains never meet before the data date, so only cutting both together brings the milestone in.`;
    case "data_date":
      return "Nothing upstream holds the milestone once this is cut - it sits at the data date.";
    default:
      return others ? `${others} still holds it.` : "It did not move.";
  }
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}