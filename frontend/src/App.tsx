import { useMemo, useRef, useState } from "react";

import { ProgrammeView } from "./components/ProgrammeView";
import { ActivityPanel } from "./components/ActivityPanel";
import { SideSplitter } from "./components/SideSplitter";
import { DEFAULT_SIDE_PX, loadSide, saveSide } from "./sideWidth";
import { CriticalForcePanel } from "./components/CriticalForcePanel";
import { CriticalForceView } from "./components/CriticalForceView";
import { ChangeSetPanel } from "./components/ChangeSetPanel";
import { DiffPanel } from "./components/DiffPanel";
import { LimitationsPanel } from "./components/LimitationsPanel";
import { LogicPanel } from "./components/LogicPanel";
import { MovePanel, type Secondary } from "./components/MovePanel";
import { ReportView } from "./components/ReportView";
import {
  applyChanges,
  importBaseline,
  importProgramme,
  removeBaseline,
  cancelCriticalForce,
  runCriticalForce,
} from "./api";
import { addDays, formatDateTime, toInputDate } from "./format";
import { constraintSide, dragConstraint, isDated, type ConstraintType } from "./constraints";
import type { ConstraintChange } from "./components/ConstraintPicker";
import { rescheduled } from "./rescheduled";
import type {
  Baseline,
  CriticalForce,
  Diff,
  Link,
  PendingEdit,
  PendingLink,
  Programme,
} from "./types";

export default function App() {
  const [programme, setProgramme] = useState<Programme | null>(null);
  // The selection is held by id, not as an object. An activity object goes
  // stale the moment a change is run, and a stale copy of a date is exactly
  // the kind of thing this tool exists to stop people reading.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The side column, scrolled back to its top when an activity is opened so
  // its details are what comes into view - not wherever the column was left.
  const sideRef = useRef<HTMLDivElement>(null);
  // Its width, dragged by the user and remembered; 0 is folded away.
  const [sideWidth, setSideWidth] = useState(loadSide);
  // Opened by hand with nothing in it yet (see shownSide).
  const [sideAsked, setSideAsked] = useState(false);
  function resizeSide(px: number) {
    setSideWidth(px);
    saveSide(px);
  }
  function openActivity(taskId: string) {
    setSelectedId(taskId);
    // Opening an activity is a request to see it, so a folded column opens.
    if (sideWidth === 0) resizeSide(DEFAULT_SIDE_PX);
    sideRef.current?.scrollTo?.({ top: 0 });
  }
  // Everything being proposed. The server takes the whole set each time and
  // applies it to the baseline, so this is the single source of truth for what
  // the diff below is a diff of.
  const [edits, setEdits] = useState<PendingEdit[]>([]);
  const [links, setLinks] = useState<PendingLink[]>([]);
  const [diff, setDiff] = useState<Diff | null>(null);
  // A signature of the set that produced `diff`. The programme reproduces F9,
  // so changes are collected and then run; this is how the screen can tell
  // that what it is showing is no longer the answer to what is proposed.
  const [ranAs, setRanAs] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An imported P6 baseline, measured against the programme as imported.
  // Once a change set has run, the diff carries the same comparison measured
  // against the rescheduled dates, and that is the one on screen.
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  // Critical force on the selected milestone: its report, while one is open.
  const [force, setForce] = useState<CriticalForce | null>(null);
  const [forcing, setForcing] = useState<{ done: number; total: number } | null>(null);
  // The run in progress, if any. Each run holds its own handle, so one that
  // has been stopped or replaced knows it is no longer the one being watched.
  const forceRun = useRef<{ jobId: string | null } | null>(null);
  const [forceError, setForceError] = useState<string | null>(null);

  /** What the programme looks like now: the baseline with the changes applied. */
  const current = useMemo(
    () => (programme ? rescheduled(programme.activities, diff) : []),
    [programme, diff],
  );

  /**
   * The changes are applied to the baseline on the server, so the panel that
   * defines them works from baseline dates. The views show `current`.
   */
  const baselineSelected =
    programme?.activities.find((a) => a.task_id === selectedId) ?? null;
  /** The comparison that matches the dates on screen, if a baseline is loaded. */
  const comparison = baseline ? (diff?.baseline ?? baseline) : null;
  const pending = edits.find((e) => e.task_id === selectedId);
  // What critical force can be asked of: every milestone not yet reached,
  // offered in the header so the feature can be found without first knowing
  // to click a milestone.
  const openMilestones = useMemo(
    () =>
      (programme?.activities ?? [])
        .filter((a) => MILESTONES.includes(a.task_type) && a.status !== "TK_Complete")
        .sort((a, b) => a.task_code.localeCompare(b.task_code, undefined, { numeric: true })),
    [programme],
  );

  async function onFile(file: File) {
    setBusy(true);
    setError(null);
    try {
      const loaded = await importProgramme(file);
      setProgramme(loaded);
      setSelectedId(null);
      setEdits([]);
      setLinks([]);
      setDiff(null);
      setRanAs(null);
      setBaseline(null);
      onStopCriticalForce();
      setForce(null);
      setForceError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That file could not be read.");
    } finally {
      setBusy(false);
    }
  }

  async function onBaselineFile(file: File) {
    if (!programme) return;
    setBusy(true);
    setError(null);
    try {
      setBaseline(await importBaseline(programme.id, file));
      // Dates already rescheduled were measured without it; run the same set
      // again so the comparison on screen is against the dates on screen.
      if (diff && !unrun) setDiff(await applyChanges(programme.id, edits, links));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That baseline could not be read.");
    } finally {
      setBusy(false);
    }
  }

  async function onCriticalForce(milestoneId: string) {
    if (!programme) return;
    // This run's own handle. Stopping it, or starting another, swaps the ref
    // to something else, and from then on this run leaves the panel alone.
    const run: { jobId: string | null } = { jobId: null };
    const current = () => forceRun.current === run;
    forceRun.current = run;
    setForcing({ done: 0, total: 0 });
    setForceError(null);
    try {
      const result = await runCriticalForce(programme.id, milestoneId, {
        onStart: (jobId) => {
          run.jobId = jobId;
          // Stopped while the server was still starting it.
          if (!current()) cancelCriticalForce(jobId).catch(() => {});
        },
        onProgress: (done, total) => {
          if (current()) setForcing({ done, total });
        },
        isStopped: () => !current(),
      });
      if (result && current()) setForce(result);
    } catch (e) {
      if (current()) {
        setForceError(e instanceof Error ? e.message : "Critical force could not be run.");
      }
    } finally {
      if (current()) {
        forceRun.current = null;
        setForcing(null);
      }
    }
  }

  function onStopCriticalForce() {
    const run = forceRun.current;
    forceRun.current = null;
    setForcing(null);
    // Best effort: if the server has already finished or forgotten it, there
    // is nothing left to stop.
    if (run?.jobId) cancelCriticalForce(run.jobId).catch(() => {});
  }

  async function onRemoveBaseline() {
    if (!programme) return;
    setBusy(true);
    setError(null);
    try {
      await removeBaseline(programme.id);
      setBaseline(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The baseline could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  const signature = (e: PendingEdit[], l: PendingLink[]) => JSON.stringify([e, l]);
  /** True when the set has changed since it was last scheduled. */
  const unrun = signature(edits, links) !== ranAs;

  /**
   * What the change set is doing to the dates on screen, in a line.
   *
   * Printed on every page. A sheet of rescheduled dates that does not say it
   * is a proposal is the worst thing this tool could put on paper: it outlives
   * the screen it was read on, and nothing on it would ever correct the
   * reader.
   */
  const changes = edits.length + links.length;
  // The side column only takes room when it has something to show: an open
  // activity, changes, or a critical force run. Before that it was 380px of
  // "Pick an activity" beside a table squeezed to two columns (Finley). It
  // keeps the width the user gave it for when it comes back, and opening it
  // by hand keeps it open.
  const sideNeeded = selectedId !== null || changes > 0 || forcing !== null || sideAsked;
  const shownSide = sideNeeded ? sideWidth : 0;
  const changeNote =
    changes === 0
      ? null
      : unrun
        ? `${changes} change${changes === 1 ? "" : "s"} proposed, NOT YET RESCHEDULED - dates are as imported`
        : `PROPOSED: dates include ${changes} change${changes === 1 ? "" : "s"}, not the programme of record`;

  /** Collect a change. Nothing is scheduled until Reschedule is pressed. */
  function propose(nextEdits: PendingEdit[], nextLinks: PendingLink[]) {
    setEdits(nextEdits);
    setLinks(nextLinks);
    // Cleared up front: undoing the change that failed should not leave an
    // error on screen saying the tool is still broken when it is not.
    setError(null);
    if (nextEdits.length === 0 && nextLinks.length === 0) {
      setDiff(null);
      setRanAs(null);
    }
  }

  /** Run the whole set against the baseline, in one pass. */
  async function reschedule() {
    if (!programme) return;
    if (edits.length === 0 && links.length === 0) {
      setDiff(null);
      setRanAs(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setDiff(await applyChanges(programme.id, edits, links));
      setRanAs(signature(edits, links));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Those changes could not be run.");
    } finally {
      setBusy(false);
    }
  }

  function onApply(
    day: string | null,
    anchor: "start" | "finish",
    constraint: ConstraintType | null,
    durationHours: number | null,
    secondary?: Secondary,
  ) {
    if (!baselineSelected) return;
    const edit: PendingEdit = {
      task_id: baselineSelected.task_id,
      task_code: baselineSelected.task_code,
      task_name: baselineSelected.task_name,
      to: day,
      anchor,
      constraint,
      from:
        anchor === "start"
          ? baselineSelected.early_start
          : baselineSelected.early_finish,
      durationHours,
      fromDurationHours: baselineSelected.remaining_hours,
      hoursPerDay: baselineSelected.hours_per_day,
      ...(secondary ? { constraint2: secondary.constraint2, to2: secondary.day2 } : {}),
    };
    // One change per activity: editing replaces, it never stacks. The server
    // refuses two edits on one activity, and so should the thing that builds
    // the set.
    propose([...edits.filter((e) => e.task_id !== edit.task_id), edit], links);
  }

  const remove = (taskId: string) =>
    propose(edits.filter((e) => e.task_id !== taskId), links);

  /**
   * Push or pull an activity by whole days, from a drag on its bar.
   *
   * Measured from where the activity already stands in the change set, not
   * from the baseline, so a second drag carries on from the first instead of
   * starting over. Any duration change already proposed for it is kept.
   */
  function push(taskId: string, days: number) {
    if (!programme) return;
    const baseline = programme.activities.find((a) => a.task_id === taskId);
    if (!baseline || baseline.status === "TK_Complete") return;

    const existing = edits.find((e) => e.task_id === taskId);
    const anchor = existing?.anchor ?? "start";
    // A drag is a date, and a date only sticks with a constraint holding it,
    // so a bar dragged with none gets on-or-after at the end being dragged.
    // One already chosen is kept - including none, which the panel set on
    // purpose - except as late as possible, which has no date to drag.
    const constraint =
      existing && existing.constraint !== "CS_ALAP"
        ? existing.constraint
        : dragConstraint(anchor);
    const standing =
      existing?.to ??
      toInputDate(anchor === "start" ? baseline.early_start : baseline.early_finish);
    if (!standing) return;

    setSelectedId(taskId);
    propose(
      [
        ...edits.filter((e) => e.task_id !== taskId),
        {
          task_id: taskId,
          task_code: baseline.task_code,
          task_name: baseline.task_name,
          to: addDays(standing, days),
          anchor,
          constraint,
          from:
            anchor === "start" ? baseline.early_start : baseline.early_finish,
          durationHours: existing?.durationHours ?? null,
          fromDurationHours: baseline.remaining_hours,
          hoursPerDay: baseline.hours_per_day,
          // A drag moves the primary date only; a secondary already
          // proposed stays as it was.
          ...(existing?.constraint2 !== undefined
            ? { constraint2: existing.constraint2, to2: existing.to2 }
            : {}),
        },
      ],
      links,
    );
  }

  /**
   * A change's constraint, or its date, adjusted in the change list.
   *
   * Keeps whatever else the change does - its duration in particular. A new
   * dated constraint takes its date from what is already proposed at that
   * end, then from the constraint the activity has, then from where the
   * activity sits now. A change left doing nothing at all is dropped.
   */
  function changeConstraint(taskId: string, change: ConstraintChange) {
    if (!programme) return;
    const baseline = programme.activities.find((a) => a.task_id === taskId);
    const existing = edits.find((e) => e.task_id === taskId);
    if (!baseline || !existing) return;

    const own = baseline.constraint as ConstraintType | null;
    const constraint = "constraint" in change ? change.constraint : existing.constraint;
    const anchor = constraintSide(constraint) ?? existing.anchor;
    const now = anchor === "start" ? baseline.early_start : baseline.early_finish;

    let to: string | null;
    if ("day" in change) to = change.day;
    else if (constraint === null) to = existing.to;
    else if (!isDated(constraint)) to = null;
    else
      to =
        (existing.anchor === anchor ? existing.to : null) ??
        (constraintSide(own) === anchor ? toInputDate(baseline.constraint_date) || null : null) ??
        (toInputDate(now) || null);

    const next: PendingEdit = { ...existing, constraint, anchor, to, from: now };
    const doesSomething = next.to !== null || next.constraint !== null || next.durationHours !== null;
    // In place, so the list does not reorder under the user's pointer.
    propose(
      doesSomething
        ? edits.map((e) => (e.task_id === taskId ? next : e))
        : edits.filter((e) => e.task_id !== taskId),
      links,
    );
  }

  const keyOf = (l: { pred_task_id: string; task_id: string; pred_type: string }) =>
    `${l.pred_task_id}|${l.task_id}|${l.pred_type}`;

  const addLink = (link: PendingLink) =>
    propose(edits, [...links.filter((l) => keyOf(l) !== keyOf(link)), link]);

  function cutLink(link: Link) {
    if (!programme) return;
    const codeOf = (id: string) =>
      programme.activities.find((a) => a.task_id === id)?.task_code ?? id;
    propose(edits, [
      ...links.filter((l) => keyOf(l) !== keyOf(link)),
      {
        ...link,
        action: "remove",
        pred_code: codeOf(link.pred_task_id),
        task_code: codeOf(link.task_id),
      },
    ]);
  }

  const undoLink = (link: PendingLink) =>
    propose(edits, links.filter((l) => keyOf(l) !== keyOf(link)));

  if (force && programme) {
    return (
      <div className="app">
        <CriticalForceView programme={programme} result={force} onClose={() => setForce(null)} />
      </div>
    );
  }

  // Never report a set that has not been scheduled: the figures would be
  // the answer to a different question than the changes listed beside them.
  if (reporting && programme && diff && !unrun) {
    return (
      <div className="app">
        <ReportView
          programme={programme}
          edits={edits}
          links={links}
          diff={diff}
          baseline={baseline}
          onClose={() => setReporting(false)}
        />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="top">
        <h1>Rescheduler</h1>
        {programme ? (
          <div className="summary">
            <span className="mono">{programme.name}</span>
            <span className="muted">
              Data date {formatDateTime(programme.data_date)}
            </span>
            <span className="muted">
              Completion {formatDateTime(programme.completion)}
            </span>
            <span className="muted">
              {programme.activity_count} activities, {programme.critical_count}{" "}
              critical by {programme.critical_by}
            </span>
            {comparison && (
              <span className="muted">
                Baseline <span className="mono">{comparison.name}</span>: finish{" "}
                {formatDateTime(comparison.bl_completion)}
                {comparison.completion_variance_hours !== null &&
                  ` (${signedDays(comparison.completion_variance_hours / programme.hours_per_day)})`}
                {comparison.added.length + comparison.deleted.length > 0 &&
                  `, ${comparison.added.length} added, ${comparison.deleted.length} deleted since`}
              </span>
            )}
          </div>
        ) : (
          <p className="muted">
            A what-if rescheduler for Primavera P6 programmes.
          </p>
        )}
        <div className="import">
          {programme && openMilestones.length > 0 && (
            <select
              className="force-pick"
              aria-label="Critical force"
              value=""
              disabled={busy || forcing !== null}
              onChange={(e) => {
                const id = e.target.value;
                if (!id) return;
                openActivity(id);
                onCriticalForce(id);
              }}
            >
              <option value="">
                {forcing ? `Critical force: ${forcing.done} of ${forcing.total}` : "Critical force..."}
              </option>
              {openMilestones.map((m) => (
                <option key={m.task_id} value={m.task_id}>
                  {m.task_code} {m.task_name}
                </option>
              ))}
            </select>
          )}
          <label>
            <input
              type="file"
              accept=".xer"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onFile(file);
                e.target.value = "";
              }}
            />
            <span>{programme ? "Import another" : "Import an XER"}</span>
          </label>
          {programme && (
            <label>
              <input
                type="file"
                accept=".xer"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onBaselineFile(file);
                  e.target.value = "";
                }}
              />
              <span>{baseline ? "Replace baseline" : "Import baseline"}</span>
            </label>
          )}
          {baseline && (
            <button
              className="gv-button gv-button-secondary"
              disabled={busy}
              onClick={onRemoveBaseline}
            >
              Remove baseline
            </button>
          )}
        </div>
      </header>

      {error && <p className="error">{error}</p>}

      {!programme && !busy && (
        <div className="placeholder">
          <p>Import an XER export to begin.</p>
          <p className="muted">
            Nothing is uploaded anywhere or written to disk. The programme is
            held in memory for this session only.
          </p>
        </div>
      )}

      {busy && !programme && <p className="placeholder">Reading the file...</p>}

      {programme && <LimitationsPanel limitations={programme.limitations} />}

      {programme && (
        <main
          className={shownSide === 0 ? "side-folded" : undefined}
          style={{ "--side-width": `${shownSide}px` } as React.CSSProperties}
        >
          <ProgrammeView
            programme={programme}
            rows={current}
            diff={diff}
            baseline={comparison}
            unrunEdits={unrun ? edits : []}
            changeNote={changeNote}
            onSelect={openActivity}
            onPush={push}
          />
          <SideSplitter
            width={shownSide}
            onChange={(px) => {
              setSideAsked(px > 0);
              resizeSide(px);
            }}
          />
          <div className="side" ref={sideRef} hidden={shownSide === 0}>
            {/* What was clicked comes first: a click on an activity, in the
                table or the chart, is a request to see it. */}
            {baselineSelected && (
              <ActivityPanel
                imported={baselineSelected}
                now={current.find((a) => a.task_id === baselineSelected.task_id) ?? baselineSelected}
                wbs={programme.wbs}
                baseline={comparison?.activities.find((v) => v.key === baselineSelected.task_id) ?? null}
                predecessorCount={programme.links.filter((l) => l.task_id === baselineSelected.task_id).length}
                successorCount={programme.links.filter((l) => l.pred_task_id === baselineSelected.task_id).length}
                onClose={() => setSelectedId(null)}
              />
            )}

            {/* Straight under the milestone it is asked of - further down, it
                sat below the change and logic panels, off the bottom of the
                column, where nobody found it. */}
            {baselineSelected &&
              MILESTONES.includes(baselineSelected.task_type) &&
              baselineSelected.status !== "TK_Complete" && (
                <CriticalForcePanel
                  milestone={baselineSelected}
                  running={forcing}
                  error={forceError}
                  onRun={() => onCriticalForce(baselineSelected.task_id)}
                  onCancel={onStopCriticalForce}
                />
              )}

            {/* The change set leads the rest of the column. It holds Reschedule, which is
                what a drag has just made necessary - below two other panels it
                was off the bottom of the screen at the moment it was wanted. */}
            <ChangeSetPanel
              edits={edits}
              links={links}
              busy={busy}
              unrun={unrun}
              onReschedule={reschedule}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onRemove={remove}
              onRemoveLink={undoLink}
              onClear={() => propose([], [])}
              onConstraintChange={changeConstraint}
              hasOwnConstraint={(taskId) =>
                !!programme.activities.find((a) => a.task_id === taskId)?.constraint
              }
            />

            {baselineSelected ? (
              <MovePanel
                activity={baselineSelected}
                pending={pending}
                busy={busy}
                onApply={onApply}
                onRemove={() => remove(baselineSelected.task_id)}
                onReset={() => setSelectedId(null)}
              />
            ) : (
              <section className="panel">
                <p className="empty">
                  Pick an activity to move it and see what that does.
                </p>
              </section>
            )}

            {baselineSelected && (
              <LogicPanel
                activity={baselineSelected}
                activities={programme.activities}
                links={programme.links}
                pending={links}
                busy={busy}
                onAdd={addLink}
                onCut={cutLink}
                onUndo={undoLink}
              />
            )}


            {diff && (
              <DiffPanel
                diff={diff}
                hoursPerDay={programme.hours_per_day}
                stale={unrun}
                onReport={() => setReporting(true)}
              />
            )}
          </div>
        </main>
      )}
    </div>
  );
}

/** Critical force is asked of a milestone: the point a PM wants brought in. */
const MILESTONES = ["TT_FinMile", "TT_Mile"];

/** Days with P6's sign: negative is behind the baseline. */
function signedDays(days: number): string {
  const d = Math.round(days * 10) / 10;
  if (d === 0) return "0d";
  return d > 0 ? `+${d}d` : `${d}d`;
}
