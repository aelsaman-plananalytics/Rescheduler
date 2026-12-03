import { formatDate, formatDateTime } from "../format";
import type { PendingMove } from "../types";

interface Props {
  moves: PendingMove[];
  busy: boolean;
  selectedId: string | null;
  onSelect: (taskId: string) => void;
  onRemove: (taskId: string) => void;
  onClear: () => void;
}

/**
 * The change set being proposed.
 *
 * It is listed rather than implied, because once there is more than one move
 * the impact figures below stop being attributable to any single drag - and a
 * number whose cause you cannot see is the thing this tool spends most of its
 * effort avoiding.
 */
export function ChangeSetPanel({
  moves,
  busy,
  selectedId,
  onSelect,
  onRemove,
  onClear,
}: Props) {
  if (moves.length === 0) return null;

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>
          {moves.length} change{moves.length === 1 ? "" : "s"}
        </h2>
        <button className="link" onClick={onClear} disabled={busy}>
          Clear all
        </button>
      </header>

      <ul className="changeset">
        {moves.map((m) => (
          <li
            key={m.task_id}
            className={m.task_id === selectedId ? "selected" : ""}
            onClick={() => onSelect(m.task_id)}
          >
            <div className="changeset-what">
              <span className="mono code">{m.task_code}</span>
              <span className="gantt-name">{m.task_name}</span>
            </div>
            <div className="changeset-when muted">
              {m.anchor === "start" ? "Start" : "Finish"}{" "}
              <span className="mono">{formatDateTime(m.from)}</span> &rarr;{" "}
              <span className="mono">{formatDate(`${m.to}T00:00:00`)}</span>
              {m.hard && <strong className="mandatory"> mandatory</strong>}
            </div>
            <button
              className="link remove"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(m.task_id);
              }}
              aria-label={`Remove the change to ${m.task_code}`}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
