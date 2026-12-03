import { useState } from "react";

import { ActivityTable } from "./components/ActivityTable";
import { DiffPanel } from "./components/DiffPanel";
import { LimitationsPanel } from "./components/LimitationsPanel";
import { MovePanel } from "./components/MovePanel";
import { ReportView } from "./components/ReportView";
import type { AppliedMove } from "./components/ReportView";
import { importProgramme, moveActivity } from "./api";
import { formatDateTime } from "./format";
import type { Activity, Diff, Programme } from "./types";

export default function App() {
  const [programme, setProgramme] = useState<Programme | null>(null);
  const [selected, setSelected] = useState<Activity | null>(null);
  const [diff, setDiff] = useState<Diff | null>(null);
  // What the diff is a diff of. The report has to describe the change, not
  // just its consequences, and the selection can move on afterwards.
  const [applied, setApplied] = useState<AppliedMove | null>(null);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File) {
    setBusy(true);
    setError(null);
    try {
      const loaded = await importProgramme(file);
      setProgramme(loaded);
      setSelected(null);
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
    if (!programme || !selected) return;
    setBusy(true);
    setError(null);
    try {
      setDiff(
        await moveActivity(
          programme.id,
          selected.task_id,
          day,
          anchor,
          hard ? (anchor === "start" ? "CS_MANDSTART" : "CS_MANDFIN") : null,
        ),
      );
      setApplied({ activity: selected, anchor, hard });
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
          <ActivityTable
            activities={programme.activities}
            hoursPerDay={programme.hours_per_day}
            selectedId={selected?.task_id ?? null}
            onSelect={(a) => {
              setSelected(a);
              setDiff(null);
            }}
          />
          <div className="side">
            {selected ? (
              <MovePanel
                activity={selected}
                hoursPerDay={programme.hours_per_day}
                busy={busy}
                onMove={onMove}
                onReset={() => {
                  setSelected(null);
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
