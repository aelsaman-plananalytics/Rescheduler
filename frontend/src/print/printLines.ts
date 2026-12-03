/**
 * Relationship lines for the printed sheet, cut into per-row segments.
 *
 * On screen the logic lines are one SVG overlay sitting on top of the grid,
 * which works because the grid is a single scrolling surface. That approach
 * cannot survive printing: an overlay is one element, the browser paginates
 * the table underneath it, and the overlay does not fragment with it - so
 * every line lands on page one, pointing at rows that are three sheets away.
 *
 * So each line is decomposed into the pieces that belong to each row it
 * passes through, and each piece is drawn inside that row's own timeline
 * cell. Pagination then works for free: when the browser moves a row to the
 * next page, the line segments in that row go with it, and a dependency
 * spanning a page break renders as the two halves it actually is.
 *
 * The routing matches the screen's - out from the predecessor, across a
 * vertical channel, into the successor - because a diagonal across a dense
 * schedule is impossible to follow, which is the main reason logic views get
 * switched off in the first place.
 */

import type { DateDomain } from "../table/dateScale";
import type { FlatRow } from "../table/flattenTree";
import { computeRelationshipLines } from "../table/relationshipLines";

/**
 * How far the line runs horizontally before turning, as a percentage of the
 * timeline width.
 *
 * A stub exists so the line leaves the bar's end visibly rather than turning
 * on the spot, which at print resolution reads as a single thick tick. Small
 * because it is dead space: on a 110mm printed chart 0.8% is under a
 * millimetre, enough to see the corner and not enough to push the channel
 * away from the bar it belongs to.
 */
const STUB_PCT = 0.8;

/** Vertical middle of a row, as a fraction of row height. Lines aim at the
 * row centre rather than at a specific bar because with a comparison loaded a
 * row carries two stacked bars and there is no single bar centre to aim at. */
const CENTRE = 0.5;

/**
 * A ceiling on how many relationships are drawn.
 *
 * Not a performance guard - it is a legibility one. A real programme has
 * roughly as many relationships as activities, and past a few thousand
 * segments the printed chart stops being a Gantt with logic on it and becomes
 * a grey wash with bars somewhere underneath. P6 defaults logic lines off for
 * the same reason. When the cap bites, the honest thing is to draw nothing
 * rather than an arbitrary subset that looks complete and is not - so callers
 * are told (see `capped`) and can say so on the sheet.
 */
export const MAX_PRINTED_LINES = 1500;

export interface PrintLineSegment {
  /** Horizontal or vertical. Kept explicit rather than inferred from the
   * coordinates so a zero-length horizontal is not mistaken for a vertical. */
  kind: "h" | "v";
  /** Percentages across the timeline cell. For a vertical segment both are
   * the same value. */
  x1Pct: number;
  x2Pct: number;
  /** Fractions of row height, 0 = top, 1 = bottom. Always y1 <= y2, so the
   * renderer can use them as top and height without checking direction. */
  y1: number;
  y2: number;
  /** Draw an arrowhead at the (x2Pct, y2) end. Only ever on the final
   * horizontal segment, at the successor. */
  arrow?: "left" | "right";
}

export interface PrintLines {
  /** Row index -> the segments to draw inside that row's timeline cell. */
  byRow: Map<number, PrintLineSegment[]>;
  /** How many relationships were drawn. */
  drawn: number;
  /** True when the total exceeded MAX_PRINTED_LINES and none were drawn. */
  capped: boolean;
  total: number;
}

export function computePrintLines(
  rows: FlatRow[],
  domain: DateDomain,
  chartWidthPct: number = 100,
): PrintLines {
  // A pixelWidth expressed in percent makes every x a percentage; rowHeight 1
  // makes every y the row index plus a half. Reusing the screen's geometry
  // function rather than reimplementing it is deliberate - the FS/SS/FF/SF
  // endpoint semantics are the part that would be genuinely damaging to get
  // subtly different between the screen and the paper.
  //
  // chartWidthPct is the share of the cell the chart occupies, so the lines
  // land on the bars rather than on where the bars would be if the chart had
  // been stretched to fill the page (printGeometry.ts explains why it is not).
  const lines = computeRelationshipLines(rows, domain, chartWidthPct, 1);
  const byRow = new Map<number, PrintLineSegment[]>();

  if (lines.length > MAX_PRINTED_LINES) {
    return { byRow, drawn: 0, capped: true, total: lines.length };
  }

  const push = (rowIndex: number, segment: PrintLineSegment) => {
    const existing = byRow.get(rowIndex);
    if (existing) existing.push(segment);
    else byRow.set(rowIndex, [segment]);
  };

  let drawn = 0;
  for (const line of lines) {
    const fromRow = Math.floor(line.y1);
    const toRow = Math.floor(line.y2);
    // A relationship whose two ends landed on the same row has no vertical
    // run to draw and would render as a stray horizontal tick.
    if (fromRow === toRow) continue;

    // The vertical channel. Placed past the predecessor's stub, or short of
    // the successor's, whichever is further right - so the line never doubles
    // back through the bar it just left.
    const channelPct = clamp(Math.max(line.x1 + STUB_PCT, line.x2 - STUB_PCT));
    const downwards = toRow > fromRow;

    // Predecessor row: out from the bar, then turn toward the successor.
    push(fromRow, horizontal(line.x1, channelPct, CENTRE));
    push(fromRow, vertical(channelPct, CENTRE, downwards ? 1 : 0));

    // Every row in between carries only the channel passing through it. This
    // is what makes a line survive a page break - the rows own their pieces.
    const first = Math.min(fromRow, toRow) + 1;
    const last = Math.max(fromRow, toRow) - 1;
    for (let rowIndex = first; rowIndex <= last; rowIndex++) {
      push(rowIndex, vertical(channelPct, 0, 1));
    }

    // Successor row: arrive from the channel, then into the bar.
    push(toRow, vertical(channelPct, downwards ? 0 : 1, CENTRE));
    push(toRow, {
      ...horizontal(channelPct, line.x2, CENTRE),
      arrow: line.x2 >= channelPct ? "right" : "left",
    });
    drawn++;
  }

  return { byRow, drawn, capped: false, total: lines.length };
}

function clamp(pct: number): number {
  return Math.min(100, Math.max(0, pct));
}

function horizontal(fromPct: number, toPct: number, y: number): PrintLineSegment {
  // Normalised so x1 <= x2, letting the renderer treat them as left and
  // width without caring which way the line runs.
  return { kind: "h", x1Pct: clamp(Math.min(fromPct, toPct)), x2Pct: clamp(Math.max(fromPct, toPct)), y1: y, y2: y };
}

function vertical(xPct: number, fromY: number, toY: number): PrintLineSegment {
  return {
    kind: "v",
    x1Pct: clamp(xPct),
    x2Pct: clamp(xPct),
    y1: Math.min(fromY, toY),
    y2: Math.max(fromY, toY),
  };
}
