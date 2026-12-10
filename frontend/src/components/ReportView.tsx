import { useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

import { constraintLabel, isMandatory } from "../constraints";
import { formatDate, formatDateTime, formatDays, formatSlip, formatVariance } from "../format";
import { pulledBack } from "./DiffPanel";
import type { Baseline, Diff, PendingEdit, PendingLink, Programme } from "../types";
import { LINK_TYPE_LABELS } from "../types";

interface Props {
  programme: Programme;
  edits: PendingEdit[];
  links: PendingLink[];
  diff: Diff;
  /**
   * An imported P6 baseline, measured against the programme as imported.
   * The diff carries the same comparison against the rescheduled dates, so
   * together they say where the programme stood against the baseline before
   * the change and where it stands after.
   */
  baseline?: Baseline | null;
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
export function ReportView({
  programme,
  edits,
  links,
  diff,
  baseline = null,
  onClose,
}: Props) {
  /**
   * The print layout hangs off a class on `<html>` rather than living inside
   * `@media print`, for the reason viewer.css gives about the Gantt sheet:
   * print-only styles cannot be looked at, and a print that clipped this
   * document to one screen - losing the float table, the basis and the
   * limitations - went unnoticed until someone printed one and read it.
   * With a class it can be switched on in the browser and inspected.
   *
   * There is deliberately no preview mode. This screen *is* the document,
   * and now that it scrolls, reading it here is the preview; what a preview
   * mode could add is pagination, which only the browser's own print dialog
   * can actually show.
   */
  const [printing, setPrintingClass] = useState(false);

  useEffect(() => {
    // flushSync, because the class has to be on <html> before the browser
    // paginates; a passive update lands a frame too late, which is how the
    // Gantt shipped a blank sheet twice.
    const before = () => flushSync(() => setPrintingClass(true));
    const after = () => flushSync(() => setPrintingClass(false));
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("gv-report-printing", printing);
    return () => root.classList.remove("gv-report-printing");
  }, [printing]);

  const slip = diff.slip_hours ?? 0;
  const eroded = diff.changes
    .filter((c) => (c.float_lost ?? 0) > 0)
    .sort((a, b) => (b.float_lost ?? 0) - (a.float_lost ?? 0));
  const moved = diff.changes.filter((c) => c.moved);
  const wrong = programme.limitations.filter((l) => l.severity === "unsupported");
  const unproven = programme.limitations.filter((l) => l.severity === "unverified");
  const anyMandatory = edits.some((e) => isMandatory(e.constraint) && e.to);
  const anyConstrained = edits.some((e) => e.constraint);
  const anyUnheld = edits.some((e) => e.to && !e.constraint);
  const putBack = diff.pulled_back ?? [];
  const one = edits.length + links.length === 1;
  // Only while a baseline is loaded: a diff run before it was removed still
  // carries the comparison it was run with.
  const against = baseline ? (diff.baseline ?? null) : null;
  const planned = new Map((against?.activities ?? []).map((v) => [v.key, v]));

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
            {against && (
              <div>
                <dt>Baseline</dt>
                <dd>{against.name}</dd>
              </div>
            )}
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
          <h2>
            {one ? "The change" : `The changes (${edits.length + links.length})`}
          </h2>
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Activity</th>
                <th>Change</th>
                <th>From</th>
                <th>To</th>
              </tr>
            </thead>
            <tbody>
              {edits.flatMap((e) => {
                const rows = [];
                const secondary = e.constraint2
                  ? e.constraint2 === "CS_NONE"
                    ? "secondary constraint taken off"
                    : `secondary ${constraintLabel(e.constraint2)} ${e.to2 ? formatDate(`${e.to2}T00:00:00`) : ""}`.trim()
                  : null;
                const dated = !!(e.to || e.constraint);
                if (dated || secondary) {
                  rows.push(
                    <tr key={`${e.task_id}-date`}>
                      <td className="mono">{e.task_code}</td>
                      <td>{e.task_name}</td>
                      <td>
                        {dated
                          ? `${e.to ? (e.anchor === "start" ? "Start" : "Finish") : "Constraint"} (${constraintLabel(e.constraint)})`
                          : "Secondary constraint"}
                        {dated && secondary ? `; ${secondary}` : ""}
                      </td>
                      <td className="mono">{e.to ? formatDateTime(e.from) : ""}</td>
                      <td className="mono">
                        {e.to
                          ? formatDate(`${e.to}T00:00:00`)
                          : dated
                            ? constraintLabel(e.constraint)
                            : secondary}
                      </td>
                    </tr>,
                  );
                }
                if (e.durationHours !== null) {
                  rows.push(
                    <tr key={`${e.task_id}-duration`}>
                      <td className="mono">{dated || secondary ? "" : e.task_code}</td>
                      <td>{dated || secondary ? "" : e.task_name}</td>
                      <td>Duration</td>
                      <td className="mono">
                        {formatDays(e.fromDurationHours, e.hoursPerDay)}
                      </td>
                      <td className="mono">
                        {formatDays(e.durationHours, e.hoursPerDay)}
                      </td>
                    </tr>,
                  );
                }
                return rows;
              })}
              {links.map((l) => (
                <tr key={`${l.pred_task_id}|${l.task_id}|${l.pred_type}`}>
                  <td className="mono">{l.pred_code}</td>
                  <td>
                    {l.action === "add" ? "Linked to" : "Unlinked from"}{" "}
                    {l.task_code}
                  </td>
                  <td>
                    Logic ({LINK_TYPE_LABELS[l.pred_type] ?? l.pred_type})
                  </td>
                  <td className="mono">{l.action === "add" ? "none" : "linked"}</td>
                  <td className="mono">
                    {l.action === "add"
                      ? LINK_TYPE_LABELS[l.pred_type] ?? l.pred_type
                      : "none"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="basis">
            {anyConstrained
              ? "Each date is held by the P6 constraint named beside it, set on the activity in place of any it had before."
              : !anyUnheld
                ? "Durations are changed in place; no constraint was added."
                : ""}{" "}
            {anyMandatory
              ? "Mandatory dates override the logic: an activity will sit on its date even if its predecessors have not finished, and the float can go negative."
              : ""}{" "}
            {anyUnheld
              ? "A date asked for with no constraint does not hold: as in P6, the reschedule puts the activity back where its logic and the data date allow."
              : ""}{" "}
            {anyConstrained || anyUnheld
              ? "Nothing is scheduled before the data date, whatever its constraint."
              : ""}{" "}
            {one
              ? "The programme was then rescheduled in full."
              : "All of them were applied together and the programme was rescheduled once, so the figures below are the effect of the set rather than of any single change."}
          </p>
          {putBack.length > 0 && (
            <div className="basis">
              <p>Put back by the reschedule, with no constraint to hold them:</p>
              <ul>
                {putBack.map((p) => (
                  <li key={p.task_id}>{pulledBack(p)}</li>
                ))}
              </ul>
            </div>
          )}
          {diff.replaced_constraints.length > 0 && (
            <p className="basis">
              {diff.replaced_constraints.length === 1
                ? "This replaced an existing constraint: "
                : "These replaced existing constraints: "}
              {diff.replaced_constraints.join("; ")}.
            </p>
          )}
        </section>

        <section>
          <h2>Effect on completion</h2>
          <p className="report-headline">
            {formatSlip(diff.slip_hours, programme.hours_per_day)}
          </p>
          <p>
            Planned completion moves from{" "}
            <span className="mono">{formatDateTime(diff.completion_before)}</span> to{" "}
            <span className="mono">{formatDateTime(diff.completion_after)}</span>,
            measured in working time on the programme calendar.
          </p>
          {against && (
            <p>
              The baseline completion is{" "}
              <span className="mono">{formatDateTime(against.bl_completion)}</span>.
              Against it, the programme{" "}
              {baseline && (
                <>
                  stood at{" "}
                  <span className="mono">
                    {formatVariance(baseline.completion_variance_hours, programme.hours_per_day)}
                  </span>{" "}
                  before {one ? "this change" : "these changes"} and{" "}
                </>
              )}
              stands at{" "}
              <span className="mono">
                {formatVariance(against.completion_variance_hours, programme.hours_per_day)}
              </span>{" "}
              after.
            </p>
          )}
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
                <td>Activities changed directly</td>
                <td className="right">{edits.length}</td>
              </tr>
              <tr>
                <td>Relationships added or cut</td>
                <td className="right">{links.length}</td>
              </tr>
              <tr>
                <td>Activities whose dates moved</td>
                <td className="right">{diff.moved_count}</td>
              </tr>
              <tr>
                {/* Not "activities whose float changed": this counts the ones
                    that changed *without* their dates moving, so that it,
                    the row above and the row below tally to the programme.
                    Labelled as the whole figure it read as a contradiction
                    of the float table below, which listed three activities
                    losing 146 days each while this said none. */}
                <td>Activities whose float changed but dates did not</td>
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
                  {against && (
                    <>
                      <th>BL Start</th>
                      <th>BL Finish</th>
                      <th className="right">Finish var</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {moved.slice(0, 60).map((c) => (
                  <tr key={c.task_id}>
                    <td className="mono">{c.task_code}</td>
                    <td>{c.task_name}</td>
                    <td className="mono">{formatDateTime(c.early_start_before)}</td>
                    <td className="mono">{formatDateTime(c.early_start_after)}</td>
                    {against && (
                      <>
                        <td className="mono">
                          {formatDateTime(planned.get(c.task_id)?.bl_start ?? null)}
                        </td>
                        <td className="mono">
                          {formatDateTime(planned.get(c.task_id)?.bl_finish ?? null)}
                        </td>
                        <td className="right mono">
                          {formatVariance(
                            planned.get(c.task_id)?.finish_variance_hours ?? null,
                            programme.activities.find((a) => a.task_id === c.task_id)
                              ?.hours_per_day ?? programme.hours_per_day,
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {moved.length > 60 && (
              <p className="basis">
                Showing 60 of {moved.length} activities whose dates moved.
              </p>
            )}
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
          {against && (
            <p>
              Baseline dates are those stored in {against.name}, matched to this
              programme by Activity ID. Variance is baseline minus current, in
              working days on each activity's own calendar and on the programme
              calendar for completion, so a negative figure is behind the
              baseline.
              {against.added.length + against.deleted.length > 0 &&
                ` ${against.added.length} activit${against.added.length === 1 ? "y is" : "ies are"} not in the baseline and ${against.deleted.length} in the baseline ${against.deleted.length === 1 ? "is" : "are"} no longer in the programme.`}
            </p>
          )}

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
            This is an analysis of {one ? "a proposed change" : "proposed changes"}.
            The programme of record is unchanged and no schedule file has been
            modified.
          </p>
        </section>
      </article>
    </div>
  );
}
