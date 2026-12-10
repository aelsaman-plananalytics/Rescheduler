import type { Activity } from "../types";

interface Props {
  milestone: Activity;
  /** How far a run has got, while one is going. */
  running: { done: number; total: number } | null;
  error: string | null;
  onRun: () => void;
  onCancel: () => void;
}

/**
 * Offered on an unfinished milestone: which activities upstream of it are
 * actually holding it back, found by taking each one on its driving paths
 * down to nothing in turn. On a big programme that takes a while, so a run
 * shows how far it has got and can be stopped.
 */
export function CriticalForcePanel({ milestone, running, error, onRun, onCancel }: Props) {
  return (
    <section className="panel">
      <header className="panel-head">
        <h2>Critical force</h2>
      </header>
      <p className="muted">
        Takes each activity on the driving paths into {milestone.task_code} down
        to zero, one at a time, and measures how far the milestone comes in.
      </p>
      {running ? (
        <div className="force-running">
          <progress
            className="force-progress"
            max={running.total || 1}
            value={running.total ? running.done : undefined}
          />
          <p className="muted">
            {running.total
              ? `Testing ${running.done} of ${running.total}`
              : "Finding the driving paths..."}
          </p>
          <button className="link" onClick={onCancel}>
            Stop
          </button>
        </div>
      ) : (
        <button onClick={onRun}>Run critical force</button>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}