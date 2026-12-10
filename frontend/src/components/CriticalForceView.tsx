import { formatDate, formatDateTime, formatDays } from "../format";
import type { CriticalForce, Force, Programme } from "../types";
import { useReportPrinting } from "./useReportPrinting";

interface Props {
  programme: Programme;
  result: CriticalForce;
  onClose: () => void;
}

/**
 * The report text follows ASD-STE100 (Simplified Technical English): short
 * sentences, one instruction or statement in each, active voice, simple
 * tenses, no phrasal verbs, and one word for one meaning. It is read by
 * people for whom English is not always the first language, and it must
 * mean one thing only. Keep new text to the same rules.
 *
 * The critical force report: which activities can bring a milestone in, by
 * how much, and - for those that cannot on their own - what is stopping them.
 * A zero with no reason would tell a PM nothing can be done when two
 * co-driving activities, cut together, are the whole of the problem.
 */
export function CriticalForceView({ programme, result, onClose }: Props) {
  useReportPrinting();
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
          Go back to the programme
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
          <h2>Largest effect</h2>
          <p className="report-headline">
            {pulling.length === 0
              ? `No single activity makes ${result.milestone_code} finish earlier.`
              : `${pulling[0].task_code} ${pulling[0].task_name}: ${result.milestone_code} finishes ${formatDays(pulling[0].pull_hours, perDay)} earlier.`}
          </p>
          <p>
            {result.milestone_code} finishes on{" "}
            <span className="mono">{formatDateTime(result.finish)}</span>.{" "}
            {holding(result.held_by, result.held_by_constraint)}{" "}
            The test examined {tested.length} activities on its driving paths.{" "}
            {pulling.length} of {tested.length} activities make it finish earlier.
            {stuck.length > 0 &&
              ` ${stuck.length} activities do not. The Special cases section gives the cause for each.`}
          </p>
        </section>

        {pulling.length > 0 && (
          <section>
            <h2>Activities that make the milestone finish earlier</h2>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Activity</th>
                  <th className="right">Rem dur</th>
                  <th className="right">Days earlier</th>
                  <th>New milestone finish</th>
                  <th>New driver</th>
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
              <strong>Do not add these values.</strong> Each value is for one
              activity only. All other activities stay as they are. If you set
              two activities to zero, the result is usually less than the sum
              of the two values. This occurs because a different activity then
              drives the milestone. The New driver column shows that activity.
              Examine that activity next.
            </p>
          </section>
        )}

        {stuck.length > 0 && (
          <section>
            <h2>Special cases</h2>
            <p>
              These activities are on the driving path. When the test set each
              activity to zero, the milestone did not move. This does not mean
              that the activity has no effect. Each row shows the cause.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Activity</th>
                  <th className="right">Rem dur</th>
                  <th>Cause</th>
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
            <h2>Activities on the driving path that the test did not examine</h2>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Activity</th>
                  <th>Cause</th>
                </tr>
              </thead>
              <tbody>
                {untested.map((f) => (
                  <tr key={f.task_id}>
                    <td className="mono">{f.task_code}</td>
                    <td>{f.task_name}</td>
                    <td>{sentence(f.skipped ?? "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="basis-section">
          <h2>Basis of this report</h2>
          <p>
            The test examined each activity on a driving path to{" "}
            {result.milestone_code}. These are the activities that drive the
            milestone, the activities that drive them, and so on back to the
            data date. For each activity, the test set the remaining duration
            to zero. Then it rescheduled the programme from the data date.
          </p>
          <p>
            Each test started from the programme as imported. No result
            depends on a different result. The Days earlier value is the
            number of working days that the milestone finishes earlier. The
            calendar of the milestone sets the working days.
          </p>
          <p>
            A remaining duration of zero is a best case. It is not a plan,
            because all work takes time. Each value is the maximum time that
            one activity can give. Use the values to find the activities to
            examine first.
          </p>
          <p>
            {result.off_path === 0
              ? "All activities before the milestone are on a driving path to it."
              : result.off_path === 1
                ? "1 other activity is before the milestone, but it is not on a driving path to it. This activity has float. If you decrease its duration, its float increases. The milestone does not move. For this reason, the test did not examine this activity."
                : `${result.off_path} other activities are before the milestone, but they are not on a driving path to it. Each of these activities has float. If you decrease the duration of one of them, its float increases. The milestone does not move. For this reason, the test did not examine these activities.`}{" "}
            The test does not include the proposed changes in the change set.
          </p>
          <p className="footnote">
            This report is an analysis only. The programme of record did not
            change. The test did not change a schedule file.
          </p>
        </section>
      </article>
    </div>
  );
}

function holding(held: string[], constraint: boolean): string {
  if (held.length) return `${held.join(" and ")} ${held.length === 1 ? "drives" : "drive"} it.`;
  if (constraint) return "Its constraint holds it.";
  return "The data date holds it.";
}

function heldBy(f: Force): string {
  if (f.held_by.length) return f.held_by.join(", ");
  if (f.held_by_constraint) return "The milestone constraint";
  return "The data date";
}

/** Why setting an activity on the driving path to zero did not move the milestone. */
export function specialCase(f: Force, pullOf: (code: string) => string): string {
  const others = f.held_by.join(" and ");
  const one = f.held_by.length === 1;
  const parallel = `This activity is parallel to ${others}. ${others} still ${one ? "holds" : "hold"} the milestone.`;
  const roots = f.meets_at.join(" and ");
  const rootsOne = f.meets_at.length === 1;
  switch (f.case) {
    case "constraint":
      return "When this activity is zero, the milestone constraint holds the milestone. The logic does not set its date.";
    case "shared_root":
      return `${parallel} These chains start from ${roots}. Set ${rootsOne ? "that activity" : "those activities"} to zero instead. This moves all the chains together. ${f.meets_at.map((c) => `${c}: the milestone finishes ${pullOf(c)} earlier.`).join(" ")}`;
    case "uncuttable_root":
      return `${parallel} These chains start from ${roots}. ${roots} ${rootsOne ? "has" : "have"} no duration to decrease and no predecessor that drives ${rootsOne ? "it" : "them"}. Decrease all the chains together to make the milestone finish earlier.`;
    case "separate_chains":
      return `${parallel} These chains do not meet before the data date. Decrease all the chains together to make the milestone finish earlier.`;
    case "data_date":
      return "When this activity is zero, no activity before the milestone holds it. The data date holds it.";
    default:
      return others ? `${others} still ${one ? "holds" : "hold"} the milestone.` : "The milestone did not move.";
  }
}

/** A reason from the server, written as a sentence. */
function sentence(s: string): string {
  if (!s) return s;
  const text = s.charAt(0).toUpperCase() + s.slice(1);
  return text.endsWith(".") ? text : `${text}.`;
}
