import { describe, expect, it } from "vitest";
import type { Activity } from "../grouping/types";
import { computeDateDomain } from "../table/dateScale";
import type { FlatRow } from "../table/flattenTree";
import { MAX_PRINTED_LINES, computePrintLines, type PrintLineSegment } from "./printLines";

const DOMAIN = computeDateDomain(["2026-01-01", "2026-12-31"])!;

function activityRow(activity: Activity): FlatRow {
  return { kind: "activity", depth: 1, activity };
}

function groupRow(id: string): FlatRow {
  return {
    kind: "group",
    depth: 0,
    hasChildren: true,
    collapsed: false,
    node: {
      id,
      label: id,
      type: "group",
      groupedBy: "WBS",
      parentId: null,
      depth: 0,
      childIds: [],
      expanded: true,
      summaryStart: null,
      summaryFinish: null,
      summaryBars: [],
    },
  };
}

/** A -> B (FS), three rows apart, so there is a genuine vertical run with
 * rows in between - the case an SVG overlay cannot paginate. */
function threeRowChain(): FlatRow[] {
  return [
    activityRow({
      activityId: "A",
      start: "2026-01-01",
      finish: "2026-03-01",
      successors: [{ activityId: "D", type: "FS" }],
    }),
    activityRow({ activityId: "B", start: "2026-02-01", finish: "2026-04-01" }),
    activityRow({ activityId: "C", start: "2026-03-01", finish: "2026-05-01" }),
    activityRow({ activityId: "D", start: "2026-06-01", finish: "2026-08-01" }),
  ];
}

const verticals = (segments: PrintLineSegment[]) => segments.filter((s) => s.kind === "v");
const horizontals = (segments: PrintLineSegment[]) => segments.filter((s) => s.kind === "h");

describe("computePrintLines", () => {
  it("splits one relationship across every row it passes through", () => {
    const { byRow, drawn } = computePrintLines(threeRowChain(), DOMAIN);
    expect(drawn).toBe(1);
    // Rows 0 and 3 are the endpoints; 1 and 2 are passed through. All four
    // own a piece, which is what lets the line survive a page break.
    expect([...byRow.keys()].sort()).toEqual([0, 1, 2, 3]);
  });

  it("gives the rows in between only a full-height vertical", () => {
    const { byRow } = computePrintLines(threeRowChain(), DOMAIN);
    for (const rowIndex of [1, 2]) {
      const segments = byRow.get(rowIndex)!;
      expect(segments).toHaveLength(1);
      expect(segments[0]).toMatchObject({ kind: "v", y1: 0, y2: 1 });
    }
  });

  it("leaves the predecessor row via a horizontal then turns toward the successor", () => {
    const { byRow } = computePrintLines(threeRowChain(), DOMAIN);
    const segments = byRow.get(0)!;
    expect(horizontals(segments)).toHaveLength(1);
    // Successor is below, so the turn runs from the row centre to its bottom.
    expect(verticals(segments)[0]).toMatchObject({ y1: 0.5, y2: 1 });
  });

  it("arrives at the successor row from above and ends with an arrow", () => {
    const { byRow } = computePrintLines(threeRowChain(), DOMAIN);
    const segments = byRow.get(3)!;
    expect(verticals(segments)[0]).toMatchObject({ y1: 0, y2: 0.5 });
    const arrowed = segments.filter((s) => s.arrow);
    expect(arrowed).toHaveLength(1);
    expect(arrowed[0].kind).toBe("h");
  });

  it("turns the other way when the successor is above the predecessor", () => {
    // Out-of-order rows are normal once sorting is applied.
    const rows = [
      activityRow({ activityId: "LATE", start: "2026-06-01", finish: "2026-08-01" }),
      activityRow({
        activityId: "EARLY",
        start: "2026-01-01",
        finish: "2026-03-01",
        successors: [{ activityId: "LATE", type: "FS" }],
      }),
    ];
    const { byRow } = computePrintLines(rows, DOMAIN);
    // Predecessor is row 1, successor row 0, so the line leaves upwards...
    expect(verticals(byRow.get(1)!)[0]).toMatchObject({ y1: 0, y2: 0.5 });
    // ...and arrives from below.
    expect(verticals(byRow.get(0)!)[0]).toMatchObject({ y1: 0.5, y2: 1 });
  });

  it("normalises coordinates so the renderer never sees a negative width", () => {
    const { byRow } = computePrintLines(threeRowChain(), DOMAIN);
    for (const segments of byRow.values()) {
      for (const s of segments) {
        expect(s.x2Pct).toBeGreaterThanOrEqual(s.x1Pct);
        expect(s.y2).toBeGreaterThanOrEqual(s.y1);
      }
    }
  });

  it("keeps every coordinate inside the cell", () => {
    const { byRow } = computePrintLines(threeRowChain(), DOMAIN);
    for (const segments of byRow.values()) {
      for (const s of segments) {
        expect(s.x1Pct).toBeGreaterThanOrEqual(0);
        expect(s.x2Pct).toBeLessThanOrEqual(100);
        expect(s.y1).toBeGreaterThanOrEqual(0);
        expect(s.y2).toBeLessThanOrEqual(1);
      }
    }
  });

  it("routes the vertical run clear of the bar it just left", () => {
    const { byRow } = computePrintLines(threeRowChain(), DOMAIN);
    const stub = horizontals(byRow.get(0)!)[0];
    // The channel sits to the right of the predecessor's finish, so the line
    // never doubles back through its own bar.
    expect(stub.x2Pct).toBeGreaterThan(stub.x1Pct);
    expect(verticals(byRow.get(0)!)[0].x1Pct).toBe(stub.x2Pct);
  });

  it("puts the channel at the same x in every row of one line", () => {
    // Otherwise the run would zig-zag between rows instead of reading as one
    // continuous vertical.
    const { byRow } = computePrintLines(threeRowChain(), DOMAIN);
    const channels = [0, 1, 2, 3].map((i) => verticals(byRow.get(i)!)[0].x1Pct);
    expect(new Set(channels).size).toBe(1);
  });

  it("skips a relationship whose ends landed on the same row", () => {
    const rows = [
      activityRow({
        activityId: "SELF",
        start: "2026-01-01",
        finish: "2026-03-01",
        successors: [{ activityId: "SELF", type: "FS" }],
      }),
    ];
    // No vertical run to draw; it would render as a stray horizontal tick.
    expect(computePrintLines(rows, DOMAIN).drawn).toBe(0);
  });

  it("draws nothing for a relationship whose far end is not on screen", () => {
    // Collapsed, filtered out, or a cross-project end that was never in the
    // file - all three land here, and a line to a row that is not there has
    // nothing to point at.
    const rows = [
      activityRow({
        activityId: "A",
        start: "2026-01-01",
        finish: "2026-03-01",
        successors: [{ activityId: "MISSING", type: "FS" }],
      }),
    ];
    expect(computePrintLines(rows, DOMAIN).drawn).toBe(0);
  });

  it("ignores group rows as endpoints", () => {
    const rows = [
      groupRow("g1"),
      activityRow({
        activityId: "A",
        start: "2026-01-01",
        finish: "2026-03-01",
        successors: [{ activityId: "g1", type: "FS" }],
      }),
    ];
    expect(computePrintLines(rows, DOMAIN).drawn).toBe(0);
  });

  it("skips a relationship with no usable dates rather than drawing it at zero", () => {
    const rows = [
      activityRow({ activityId: "A", start: null, finish: null, successors: [{ activityId: "B", type: "FS" }] }),
      activityRow({ activityId: "B", start: null, finish: null }),
    ];
    expect(computePrintLines(rows, DOMAIN).drawn).toBe(0);
  });

  it("reports nothing to draw when there are no relationships at all", () => {
    const rows = [activityRow({ activityId: "A", start: "2026-01-01", finish: "2026-03-01" })];
    const result = computePrintLines(rows, DOMAIN);
    expect(result).toMatchObject({ drawn: 0, capped: false, total: 0 });
    expect(result.byRow.size).toBe(0);
  });

  it("draws none and says so once past the legibility cap", () => {
    // Past a few thousand segments the chart is a grey wash. Drawing an
    // arbitrary subset would look complete and not be, so it draws nothing
    // and reports it - the caller can then say so on the sheet.
    const rows: FlatRow[] = [];
    const count = MAX_PRINTED_LINES + 10;
    for (let i = 0; i < count; i++) {
      rows.push(
        activityRow({
          activityId: `A${i}`,
          start: "2026-01-01",
          finish: "2026-03-01",
          // Every activity points at the last one, so each is a real
          // relationship spanning many rows.
          successors: i < count - 1 ? [{ activityId: `A${count - 1}`, type: "FS" }] : [],
        }),
      );
    }
    const result = computePrintLines(rows, DOMAIN);
    expect(result.capped).toBe(true);
    expect(result.drawn).toBe(0);
    expect(result.byRow.size).toBe(0);
    expect(result.total).toBeGreaterThan(MAX_PRINTED_LINES);
  });

  it("respects the relationship type when choosing which bar ends to join", () => {
    // SS joins start to start, so the line leaves the predecessor's start
    // rather than its finish - getting this wrong would draw plausible lines
    // that misstate the logic.
    const fs = computePrintLines(
      [
        activityRow({
          activityId: "A",
          start: "2026-01-01",
          finish: "2026-06-01",
          successors: [{ activityId: "B", type: "FS" }],
        }),
        activityRow({ activityId: "B", start: "2026-07-01", finish: "2026-09-01" }),
      ],
      DOMAIN,
    );
    const ss = computePrintLines(
      [
        activityRow({
          activityId: "A",
          start: "2026-01-01",
          finish: "2026-06-01",
          successors: [{ activityId: "B", type: "SS" }],
        }),
        activityRow({ activityId: "B", start: "2026-07-01", finish: "2026-09-01" }),
      ],
      DOMAIN,
    );
    const fsStart = horizontals(fs.byRow.get(0)!)[0].x1Pct;
    const ssStart = horizontals(ss.byRow.get(0)!)[0].x1Pct;
    expect(ssStart).toBeLessThan(fsStart);
  });
});

