import { describe, expect, it } from "vitest";

import {
  DEFAULT_MIN_GANTT_PANE,
  GANTT_SNAP_PX,
  MIN_GANTT_PANE,
  MIN_TABLE_PANE,
  clampTablePaneWidth,
  defaultTablePaneWidth,
} from "./paneWidths";

/**
 * The split decides what the screen is for, so these are stated as widths
 * rather than as a formula: the numbers are the behaviour.
 */

const SPLITTER = 6;
const chart = (container: number, table: number) => container - table - SPLITTER;

describe("the width the table opens at", () => {
  it("leaves the chart a readable share of a real window", () => {
    // The case this rule exists for: seven columns on a 1,178px pane used to
    // open with 955 for the table and 222 for the chart.
    const table = defaultTablePaneWidth(955, 1178, SPLITTER);
    expect(chart(1178, table)).toBeGreaterThanOrEqual(1178 * 0.4);
    expect(table).toBeGreaterThan(MIN_TABLE_PANE);
  });

  it("gives the table no more than its columns need", () => {
    // Two narrow columns on a wide screen: the table asks for little, and the
    // chart gets everything else rather than being held to its share.
    const table = defaultTablePaneWidth(400, 2000, SPLITTER);
    expect(table).toBe(400);
    expect(chart(2000, table)).toBe(1594);
  });

  it("gives the table everything it asks for when both fit", () => {
    const table = defaultTablePaneWidth(955, 2400, SPLITTER);
    expect(table).toBe(955);
  });

  it("falls back to the chart's minimum on a pane too narrow to share", () => {
    // 40% of 500 is 200, which is the chart's minimum anyway - so there is no
    // share left to take and the table keeps everything else, rather than
    // both panes being squeezed towards their floors.
    const table = defaultTablePaneWidth(955, 500, SPLITTER);
    expect(table).toBe(294);
    expect(chart(500, table)).toBe(DEFAULT_MIN_GANTT_PANE);
  });

  it("holds the table at its own minimum when even that will not fit", () => {
    const table = defaultTablePaneWidth(955, 300, SPLITTER);
    expect(table).toBe(MIN_TABLE_PANE);
  });

  it("never starts the chart below its default minimum", () => {
    for (const container of [300, 700, 1178, 1920, 3000]) {
      const table = defaultTablePaneWidth(2000, container, SPLITTER);
      expect(chart(container, table)).toBeGreaterThanOrEqual(
        Math.min(DEFAULT_MIN_GANTT_PANE, container - MIN_TABLE_PANE - SPLITTER),
      );
    }
  });
});

describe("the width the user dragged to", () => {
  it("is honoured between the two minimums", () => {
    expect(clampTablePaneWidth(700, 1178, SPLITTER)).toBe(700);
  });

  it("will not drag the chart away entirely", () => {
    expect(clampTablePaneWidth(1178, 1178, SPLITTER)).toBe(1178 - MIN_GANTT_PANE - SPLITTER);
  });

  it("will not drag the table away entirely", () => {
    expect(clampTablePaneWidth(0, 1178, SPLITTER)).toBe(MIN_TABLE_PANE);
  });

  it("outranks the default: a dragged width is not re-shared", () => {
    // Dragging the table wider than the share is allowed. Only the two
    // minimums limit it - otherwise the splitter would spring back whenever
    // it was pulled past 60%.
    expect(clampTablePaneWidth(1000, 1600, SPLITTER)).toBe(1000);
    expect(defaultTablePaneWidth(1000, 1600, SPLITTER)).toBe(954);
  });

  it("lets a dragged table cover the chart completely", () => {
    expect(MIN_GANTT_PANE).toBe(0);
    expect(clampTablePaneWidth(5000, 1178, SPLITTER)).toBe(1178 - SPLITTER);
  });

  it("snaps the chart shut when dragged nearly closed, so no sliver is left", () => {
    const most = 1178 - SPLITTER;
    expect(clampTablePaneWidth(most - GANTT_SNAP_PX + 1, 1178, SPLITTER)).toBe(most);
    expect(clampTablePaneWidth(most - GANTT_SNAP_PX - 1, 1178, SPLITTER)).toBe(most - GANTT_SNAP_PX - 1);
  });
});
