import { useMemo, useState } from "react";

import { ActivityPanel } from "./components/ActivityPanel";
import { DiffPanel } from "./components/DiffPanel";
import { LimitationsPanel } from "./components/LimitationsPanel";
import { MovePanel } from "./components/MovePanel";
import { ReportView } from "./components/ReportView";
import type { AppliedMove } from "./components/ReportView";
import { importProgramme, moveActivity } from "./api";
import { formatDateTime } from "./format";
import { rescheduled } from "./rescheduled";
import type { Diff, Programme } from "./types";

export default function App() {
  const [programme, setProgramme] = useState<Programme | null>(null);
  // The selection is held by id, not as an object. An activity object goes
  // stale the moment a change is run, and a stale copy of a date is exactly
  // the kind of thing this tool exists to stop people reading.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [diff, setDiff] = useState<Diff | null>(null);
  // What the diff is a diff of. The report has to describe the change, not
  // just its consequences, and the selection can move on afterwards.
  const [applied, setApplied] = useState<AppliedMove | null>(null);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** What the programme looks like now: the baseline with the change applied. */
  const current = useMemo(
    () => (programme ? rescheduled(programme.activities, diff) : []),
    [programme, diff],
  );

  /**
   * The move is always applied to the baseline on the server, so the panel
   * that defines it works from baseline dates. The views show `current`.
   */
  const baselineSelected =
    programme?.activities.find((a) => a.task_id === selectedId) ?? null;

  async function onFile(file: File) {
    setBusy(true);
    setError(null);
    try {
      const loaded = await importProgramme(file);
      setProgramme(loaded);
      setSelectedId(null);
      setDiff(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That file could not be read.");
    } finally {
      setBusy(false);
    }
  }

  async function onMove(
    day: string,
    anchor: "start" | "finish",
    hard: boolean,
  ) {
    if (!programme || !baselineSelected) return;
    setBusy(true);
    setError(null);
    try {
      setDiff(
        await moveActivity(
          programme.id,
          baselineSelected.task_id,
          day,
          anchor,
          hard ? (anchor === "start" ? "CS_MANDSTART" : "CS_MANDFIN") : null,
        ),
      );
      setApplied({ activity: baselineSelected, anchor, hard });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That move could not be run.");
    } finally {
      setBusy(false);
    }
  }

  if (reporting && programme && applied && diff) {
    return (
      <div className="app">
        <ReportView
          programme={programme}
          move={applied}
          diff={diff}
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
          </div>
        ) : (
          <p className="muted">
            A what-if rescheduler for Primavera P6 programmes.
          </p>
        )}
        <label className="import">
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
        <main>
          <ActivityPanel
            activities={current}
            hoursPerDay={programme.hours_per_day}
            dataDate={programme.data_date}
            diff={diff}
            selectedId={selectedId}
            // The diff survives changing the selection. It is what the before
            // and after bars are drawn from, and wanting to look at another
            // activity is exactly when you want to keep the comparison. A new
            // move replaces it outright, because the server applies one change
            // to the baseline rather than stacking them.
            onSelect={(a) => setSelectedId(a.task_id)}
          />
          <div className="side">
            {baselineSelected ? (
              <MovePanel
                activity={baselineSelected}
                hoursPerDay={programme.hours_per_day}
                busy={busy}
                onMove={onMove}
                onReset={() => {
                  setSelectedId(null);
                  setDiff(null);
                }}
              />
            ) : (
              <section className="panel">
                <p className="empty">
                  Pick an activity to move it and see what that does.
                </p>
              </section>
            )}
            {diff && (
              <DiffPanel
                diff={diff}
                hoursPerDay={programme.hours_per_day}
                onReport={applied ? () => setReporting(true) : undefined}
              />
            )}
          </div>
        </main>
      )}
    </div>
  );
}
