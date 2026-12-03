/**
 * Geometry for dependency lines drawn between Gantt bars.
 *
 * Pure function over already-flattened rows - no DOM, no AG Grid, no
 * knowledge of scrolling. The renderer positions whatever this returns;
 * this decides only *what* connects to *where* in timeline coordinates.
 *
 * Only relationships whose BOTH ends are present in `rows` produce a line.
 * That single rule covers three cases at once without special-casing any of
 * them: an endpoint inside a collapsed group (flattenTree omits it), an
 * endpoint filtered out of the current view, and a cross-project
 * relationship whose far end was never in the file (relationships.py
 * already dropped it). A line to a row that isn't there would have nothing
 * to point at.
 */

import type { FlatRow } from "./flattenTree";
import { dateToX, type DateDomain } from "./dateScale";

export interface RelationshipLine {
  fromActivityId: string;
  toActivityId: string;
  type: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Which end of each bar a relationship type connects, per P6 semantics:
 * FS runs predecessor-finish to successor-start, SS start-to-start, FF
 * finish-to-finish, SF start-to-finish. Getting this wrong would draw
 * plausible-looking lines that misrepresent the actual logic, which is
 * worse than drawing none. */
function endpointDates(
  type: string,
  pred: { start?: string | null; finish?: string | null },
  succ: { start?: string | null; finish?: string | null }
): { fromDate: string | null | undefined; toDate: string | null | undefined } {
  switch (type) {
    case "SS":
      return { fromDate: pred.start, toDate: succ.start };
    case "FF":
      return { fromDate: pred.finish, toDate: succ.finish };
    case "SF":
      return { fromDate: pred.start, toDate: succ.finish };
    // FS is P6's default and the fallback for an unrecognized type - an
    // "Unknown" type still represents a real dependency worth drawing, and
    // finish-to-start is the least surprising assumption for one.
    default:
      return { fromDate: pred.finish, toDate: succ.start };
  }
}

export function computeRelationshipLines(
  rows: FlatRow[],
  domain: DateDomain,
  pixelWidth: number,
  rowHeight: number
): RelationshipLine[] {
  const rowIndexByActivityId = new Map<string, number>();
  rows.forEach((row, i) => {
    if (row.kind === "activity") rowIndexByActivityId.set(row.activity.activityId, i);
  });

  // Vertical centre of the row rather than of a specific bar: with a
  // comparison loaded a row carries two stacked bars, so there is no single
  // bar centre to aim at, and the row centre reads correctly against both.
  const centreOffset = rowHeight / 2;
  const lines: RelationshipLine[] = [];

  for (const row of rows) {
    if (row.kind !== "activity") continue;
    const predIndex = rowIndexByActivityId.get(row.activity.activityId);
    if (predIndex === undefined) continue;

    // Successors only - each relationship is stored on both ends
    // (relationships.py), so walking both would draw every line twice.
    for (const rel of row.activity.successors ?? []) {
      const succIndex = rowIndexByActivityId.get(rel.activityId);
      if (succIndex === undefined) continue;

      const succRow = rows[succIndex];
      if (succRow.kind !== "activity") continue;

      const { fromDate, toDate } = endpointDates(rel.type, row.activity, succRow.activity);
      const x1 = dateToX(fromDate, domain, pixelWidth);
      const x2 = dateToX(toDate, domain, pixelWidth);
      if (x1 === null || x2 === null) continue;

      lines.push({
        fromActivityId: row.activity.activityId,
        toActivityId: rel.activityId,
        type: rel.type,
        x1,
        y1: predIndex * rowHeight + centreOffset,
        x2,
        y2: succIndex * rowHeight + centreOffset,
      });
    }
  }

  return lines;
}

/** Only lines that could actually appear in the visible vertical band are
 * worth rendering - at 20,000 activities the full set is far larger than
 * the ~30 rows on screen, and an SVG carrying all of it would negate the
 * virtualization the rest of the table depends on. A line is kept when
 * either endpoint is in view, so a connection running off-screen still
 * renders its visible portion rather than vanishing entirely. */
export function visibleLines(lines: RelationshipLine[], scrollTop: number, viewportHeight: number, buffer = 200): RelationshipLine[] {
  const top = scrollTop - buffer;
  const bottom = scrollTop + viewportHeight + buffer;
  return lines.filter((l) => (l.y1 >= top && l.y1 <= bottom) || (l.y2 >= top && l.y2 <= bottom));
}
