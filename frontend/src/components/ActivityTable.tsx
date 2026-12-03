import { formatDateTime, formatDays, floatTone } from "../format";
import type { Activity } from "../types";
import { STATUS_LABELS, TASK_TYPE_LABELS } from "../types";

interface Props {
  shown: Activity[];
  hoursPerDay: number;
  changedIds: Set<string>;
  selectedId: string | null;
  onSelect: (activity: Activity) => void;
}

/** The programme as rows. Filtering lives in ActivityPanel, above both views. */
export function ActivityTable({
  shown,
  hoursPerDay,
  changedIds,
  selectedId,
  onSelect,
}: Props) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Code</th>
            <th>Name</th>
            <th>Start</th>
            <th>Finish</th>
            <th className="right">Float</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((a) => (
            <tr
              key={a.task_id}
              onClick={() => onSelect(a)}
              className={[
                a.task_id === selectedId ? "selected" : "",
                a.is_critical ? "is-critical" : "",
                changedIds.has(a.task_id) ? "is-changed" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              title={`${TASK_TYPE_LABELS[a.task_type] ?? a.task_type} - ${
                STATUS_LABELS[a.status] ?? a.status
              }`}
            >
              <td className="mono">
                {changedIds.has(a.task_id) && <span className="pin" aria-label="changed" />}
                {a.task_code}
              </td>
              <td className="name">{a.task_name}</td>
              <td className="mono">{formatDateTime(a.early_start)}</td>
              <td className="mono">{formatDateTime(a.early_finish)}</td>
              <td className={`right mono ${floatTone(a.total_float)}`}>
                {formatDays(a.total_float, hoursPerDay)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
