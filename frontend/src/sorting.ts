/**
 * Sorting the activity grid.
 *
 * Pure comparators, no UI. The one rule worth stating is what happens to a
 * value that is not there.
 */

import type { Activity } from "./types";

export type Direction = "asc" | "desc";

export interface SortKey {
  field: SortField;
  direction: Direction;
}

export type SortField =
  | "code"
  | "name"
  | "start"
  | "finish"
  | "float"
  | "duration"
  | "status";

const VALUES: Record<SortField, (a: Activity) => string | number | null> = {
  code: (a) => a.task_code,
  name: (a) => a.task_name,
  start: (a) => a.early_start,
  finish: (a) => a.early_finish,
  float: (a) => a.total_float,
  duration: (a) => a.remaining_hours,
  status: (a) => a.status,
};

function missing(value: string | number | null | undefined): boolean {
  return value === null || value === undefined || value === "";
}

/**
 * Missing values sort last whichever way the column is pointing, and the
 * decision is made *before* the direction is applied.
 *
 * An activity with no float is unknown, not zero. Treating it as zero in an
 * ascending float sort files it among the most critical work in the
 * programme, which is the most misleading place it could possibly go. And
 * flipping the direction has to leave unknowns at the bottom rather than
 * sweeping them to the top, which is why the early return happens above the
 * sign flip rather than below it.
 */
function compare(
  a: string | number | null,
  b: string | number | null,
  direction: Direction,
): number {
  const aMissing = missing(a);
  const bMissing = missing(b);
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;

  const order = a! < b! ? -1 : a! > b! ? 1 : 0;
  return direction === "asc" ? order : -order;
}

/**
 * Order by each key in turn, falling back to the activity code.
 *
 * The fallback matters: without it, rows that tie on the sorted column come
 * back in whatever order the last sort left them, so clicking a header twice
 * can shuffle unrelated rows about.
 */
export function comparing(keys: SortKey[]): (a: Activity, b: Activity) => number {
  return (a, b) => {
    for (const key of keys) {
      const order = compare(VALUES[key.field](a), VALUES[key.field](b), key.direction);
      if (order !== 0) return order;
    }
    return a.task_code < b.task_code ? -1 : a.task_code > b.task_code ? 1 : 0;
  };
}

export function sortActivities(rows: Activity[], keys: SortKey[]): Activity[] {
  if (keys.length === 0) return rows;
  return [...rows].sort(comparing(keys));
}

/**
 * What clicking a header does: sort by it ascending, then flip, then clear.
 *
 * Three states rather than two, so a column can be put back to the
 * programme's own order without reloading.
 */
export function nextKeys(current: SortKey[], field: SortField): SortKey[] {
  const existing = current.find((k) => k.field === field);
  if (!existing) return [{ field, direction: "asc" }];
  if (existing.direction === "asc") return [{ field, direction: "desc" }];
  return [];
}
