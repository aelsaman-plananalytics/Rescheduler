import { useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

import { formatDate, formatDateTime, formatDays, formatSlip } from "../format";
import type { Diff, PendingEdit, PendingLink, Programme } from "../types";
import { LINK_TYPE_LABELS } from "../types";

interface Props {
  programme: Programme;
  edits: PendingEdit[];
  links: PendingLink[];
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
export function ReportView({ programme, edits, links, diff, onClose }: Props) {
  /**
   * The preview exists because print-only output cannot be looked at.
   *
   * These rules used to live in `@media print`, which meant the Preview
   * button next to it could only ever show the Gantt sheet - and meant a
   * print that clipped the document to one screen, losing the float table
   * and the basis and the limitations, went unnoticed until someone printed
   * one and read it. viewer.css made the same argument about the Gantt and
   * acted on it; the report had not.
   */
  const [preview, setPreview] = useState(false);
  const [printEventActive, setPrintEventActive] = useState(false);

  /** One flag for both routes, so the preview cannot quietly diverge from
   * what actually prints - which would make it worse than no preview. */
  const printing = preview || printEventActive;

  useEffect(() => {
    // flushSync, because the class has to be on <html> before the browser
    // paginates; a passive update lands a frame too late, which is how the
    // Gantt shipped a blank sheet twice.
    const before = () => flushSync(() => setPrintEventActive(true));
    const after = () => flushSync(() => setPrintEventActive(false));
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
    // Never during a real print: the exit control must not reach the paper.
    root.classList.toggle("gv-preview", preview && !printEventActive);
    return () => {
      root.classList.remove("gv-report-printing");
      root.classList.remove("gv-preview");
    };
  }, [printing, preview, printEventActive]);

  const slip = diff.slip_hours ?? 0;
  const eroded = diff.changes
    .filter((c) => (c.float_lost ?? 0) > 0)
    .sort((a, b) => (b.float_lost ?? 0) - (a.float_lost ?? 0));
  const moved = diff.changes.filter((c) => c.moved);
  const wrong = programme.limitations.filter((l) => l.severity === "unsupported");
  const unproven = programme.limitations.filter((l) => l.severity === "unverified");
  const anyMandatory = edits.some((e) => e.hard && e.to);
  const anyMoved = edits.some((e) => e.to);
  const one = edits.length + links.length === 1;

  return (
    <div className="report-overlay">
      <div className="report-actions">
        <button onClick={() => window.print()}>Save as PDF or print</button>
        <button className="link" onClick={() => setPreview(true)}>
          Preview
        </button>
        <button className="link" onClick={onClose}>
          Back to the programme
        </button>
      </div>

      <div className="report-preview-bar">
        <span>
          This is the printed document, at page width. Page breaks are the
          printer's to place.
        </span>
        <button className="link" onClick={() => setPreview(false)}>
          Leave preview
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
                if (e.to) {
                  rows.push(
                    <tr key={`${e.task_id}-date`}>
                      <td className="mono">{e.task_code}</td>
                      <td>{e.task_name}</td>
                      <td>
                        {e.anchor === "start" ? "Start" : "Finish"}
                        {e.hard ? " (mandatory)" : ""}
                      </td>
                      <td className="mono">{formatDateTime(e.from)}</td>
                      <td className="mono">{formatDate(`${e.to}T00:00:00`)}</td>
                    </tr>,
                  );
                }
                if (e.durationHours !== null) {
                  rows.push(
                    <tr key={`${e.task_id}-duration`}>
                      <td className="mono">{e.to ? "" : e.task_code}</td>
                      <td>{e.to ? "" : e.task_name}</td>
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
            {anyMandatory
              ? "Mandatory dates override the logic: an activity will sit on its date even if its predecessors have not finished, and the float can go negative. Other dates are applied as on-or-after constraints, which hold the logic intact."
              : anyMoved
                ? "Dates are applied as on-or-after constraints, which hold the logic intact."
                : "Durations are changed in place; no constraint was added."}{" "}
            {one
              ? "The programme was then rescheduled in full."
              : "All of them were applied together and the programme was rescheduled once, so the figures below are the effect of the set rather than of any single change."}
          </p>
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
                </tr>
              </thead>
              <tbody>
                {moved.slice(0, 60).map((c) => (
                  <tr key={c.task_id}>
                    <td className="mono">{c.task_code}</td>
                    <td>{c.task_name}</td>
                    <td className="mono">{formatDateTime(c.early_start_before)}</td>
                    <td className="mono">{formatDateTime(c.early_start_after)}</td>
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
