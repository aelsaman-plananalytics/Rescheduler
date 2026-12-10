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
        This test sets the remaining duration of each activity on the driving
        paths to {milestone.task_code} to zero. It does this for one activity at
        a time. Then it measures how much earlier the milestone finishes.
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
              ? `Step 2: test activity ${running.done} of ${running.total}`
              : "Step 1: find the driving paths"}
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
