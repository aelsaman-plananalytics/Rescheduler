import { describe, expect, it } from "vitest";
import type { Activity, GroupNode } from "../grouping/types";
import type { FlatRow } from "./flattenTree";
import {
  DEFAULT_HIDDEN_COLUMNS,
  LABEL_COLUMN_PRINT_PCT,
  LEADING_COLUMN_ID,
  SCHEDULE_COLUMNS,
  printLayout,
  printTimelinePct,
  splitLeading,
} from "./columns";

describe("splitLeading", () => {
  const by = (...names: string[]) =>
    names.map((n) => {
      const c = SCHEDULE_COLUMNS.find((x) => x.name === n);
      if (!c) throw new Error(`no column ${n}`);
      return c;
    });

  it("pulls the identifier out wherever the user has dragged it", () => {
    // The grid, the sheet and the export all read this, so "first" has to
    // mean first regardless of where the column sits in the list.
    const { leading, trailing } = splitLeading(by("Start", "Finish", "Activity ID"));
    expect(leading?.id).toBe(LEADING_COLUMN_ID);
    expect(trailing.map((c) => c.name)).toEqual(["Start", "Finish"]);
  });

  it("reports no leading column when the user has hidden it", () => {
    // Hiding it is a real thing on a narrow screen; the label falls back to
    // "ID - Name" in that case, which is why this must be nullable rather
    // than forced.
    const { leading, trailing } = splitLeading(by("Start", "Finish"));
    expect(leading).toBeNull();
    expect(trailing.map((c) => c.name)).toEqual(["Start", "Finish"]);
  });

  it("keeps the remaining columns in the user's order", () => {
    const { trailing } = splitLeading(by("Float", "Activity ID", "Start"));
    expect(trailing.map((c) => c.name)).toEqual(["Float", "Start"]);
  });

  it("never leaves the identifier in both halves", () => {
    // The duplication this guards against is what showed up on paper: the id
    // printed in its own column and again prefixed to the label.
    const { leading, trailing } = splitLeading(by("Activity ID"));
    expect(leading?.id).toBe(LEADING_COLUMN_ID);
    expect(trailing).toHaveLength(0);
  });
});

function activityRow(activity: Partial<Activity>): FlatRow {
  return { kind: "activity", depth: 1, activity: { activityId: "A1", ...activity } };
}

function groupRow(node: Partial<GroupNode>): FlatRow {
  return {
    kind: "group",
    depth: 0,
    hasChildren: true,
    collapsed: false,
    node: {
      id: "g1",
      label: "Civil",
      type: "group",
      groupedBy: "WBS",
      parentId: null,
      depth: 0,
      childIds: [],
      expanded: true,
      summaryStart: null,
      summaryFinish: null,
      summaryBars: [],
      ...node,
    },
  };
}

const byId = Object.fromEntries(SCHEDULE_COLUMNS.map((c) => [c.id, c]));

describe("column values", () => {
  it("formats durations and float with a unit, and progress with a percent", () => {
    const row = activityRow({ totalFloat: 12, percentComplete: 40, originalDuration: 10, remainingDuration: 6 });
    expect(byId.float.value(row)).toBe("12d");
    expect(byId.percentComplete.value(row)).toBe("40%");
    expect(byId.originalDuration.value(row)).toBe("10d");
    expect(byId.remainingDuration.value(row)).toBe("6d");
  });

  it("renders zero rather than treating it as absent", () => {
    // Zero float is the single most important value on the column - it means
    // critical - so it must never be blanked by a falsy check.
    const row = activityRow({ totalFloat: 0, percentComplete: 0 });
    expect(byId.float.value(row)).toBe("0d");
    expect(byId.percentComplete.value(row)).toBe("0%");
  });

  it("renders negative float, which is a real state, not an error", () => {
    expect(byId.float.value(activityRow({ totalFloat: -5 }))).toBe("-5d");
  });

  it("leaves a missing value blank rather than printing 0 or undefined", () => {
    // Activity ID is excluded: it is the one column that is never missing,
    // because an activity without an id is not an activity.
    const row = activityRow({});
    for (const column of SCHEDULE_COLUMNS.filter((c) => c.id !== "activityId")) {
      expect(column.value(row)).toBe("");
    }
  });

  it("shows the activity id, which is what the row is called in P6", () => {
    expect(byId.activityId.value(activityRow({ activityId: "A1000" }))).toBe("A1000");
  });

  it("leaves the activity id blank on a group row", () => {
    // A group's own generated id is an internal detail that means nothing to
    // a reader.
    expect(byId.activityId.value(groupRow({}))).toBe("");
  });

  it("gives group rows a rolled-up start and finish", () => {
    const row = groupRow({ summaryStart: "2026-01-01", summaryFinish: "2026-06-30" });
    // Displayed in UK order; the underlying value stays ISO, which is what
    // sorting and the Gantt geometry still read.
    expect(byId.start.value(row)).toBe("01-01-2026");
    expect(byId.finish.value(row)).toBe("30-06-2026");
  });

  it("writes every date column in UK order", () => {
    // 7 August, not 8 July - the ambiguity the format exists to remove.
    const row = activityRow({ start: "2026-08-07", finish: "2026-08-07" });
    expect(byId.start.value(row)).toBe("07-08-2026");
    expect(byId.finish.value(row)).toBe("07-08-2026");
  });

  it("leaves float and progress blank on group rows", () => {
    // There is no correct aggregate: a mean is nonsense across different
    // durations, and a min or max presents one child's value as the group's.
    const row = groupRow({ summaryStart: "2026-01-01", summaryFinish: "2026-06-30" });
    expect(byId.float.value(row)).toBe("");
    expect(byId.percentComplete.value(row)).toBe("");
    expect(byId.originalDuration.value(row)).toBe("");
    expect(byId.remainingDuration.value(row)).toBe("");
  });
});

describe("printTimelinePct", () => {
  it("leaves the timeline whatever the text columns do not use", () => {
    const textPct = LABEL_COLUMN_PRINT_PCT + SCHEDULE_COLUMNS.reduce((s, c) => s + c.printWidthPct, 0);
    expect(printTimelinePct(new Set())).toBe(100 - textPct);
  });

  it("widens the chart when columns are hidden - the user's main lever on paper", () => {
    const all = printTimelinePct(new Set());
    const fewer = printTimelinePct(new Set(["Float", "% Comp", "Orig Dur", "Rem Dur"]));
    expect(fewer).toBeGreaterThan(all);
  });

  it("never exceeds the page even with every column hidden", () => {
    const hidden = new Set(SCHEDULE_COLUMNS.map((c) => c.name));
    expect(printTimelinePct(hidden) + LABEL_COLUMN_PRINT_PCT).toBeLessThanOrEqual(100);
  });

  it("leaves a generous chart with the columns shown by default", () => {
    // The guarantee is about the *default* sheet, not about every possible
    // combination: the baseline columns are hidden until something is being
    // compared, and ten text columns plus a chart genuinely do not fit on
    // one page.
    expect(printTimelinePct(DEFAULT_HIDDEN_COLUMNS)).toBeGreaterThanOrEqual(25);
  });

  it("has default columns that fit the page with room for a chart", () => {
    const textPct =
      LABEL_COLUMN_PRINT_PCT +
      SCHEDULE_COLUMNS.filter((c) => !DEFAULT_HIDDEN_COLUMNS.has(c.name)).reduce(
        (s, c) => s + c.printWidthPct,
        0,
      );
    expect(textPct).toBeLessThan(75);
  });

  it("never overflows the page, even with every column shown", () => {
    // The bug the old 25% floor hid: it guaranteed a readable chart by
    // making the sheet wider than the paper once the baseline columns
    // existed. Overflow is worse than a cramped chart, because nothing on
    // screen says the right-hand edge has been cut off.
    const textPct =
      LABEL_COLUMN_PRINT_PCT + SCHEDULE_COLUMNS.reduce((s, c) => s + c.printWidthPct, 0);
    expect(textPct + printTimelinePct(new Set())).toBeLessThanOrEqual(100);
  });

  it("still shows a chart when every column is visible, just a small one", () => {
    expect(printTimelinePct(new Set())).toBeGreaterThan(0);
  });
});

describe("baseline and variance columns", () => {
  const column = (id: string) => SCHEDULE_COLUMNS.find((c) => c.id === id)!;

  it("reads the baseline dates an activity carries once a comparison is loaded", () => {
    const row = activityRow({ baselineStart: "2026-07-01", baselineFinish: "2026-09-30" });
    expect(column("baselineStart").value(row)).toBe("01-07-2026");
    expect(column("baselineFinish").value(row)).toBe("30-09-2026");
  });

  it("is blank when no comparison is loaded, rather than showing a placeholder", () => {
    const row = activityRow({ start: "2026-07-01" });
    expect(column("baselineStart").value(row)).toBe("");
    expect(column("startVariance").value(row)).toBe("");
  });

  it("signs variance, because the sign is the whole message", () => {
    // P6's sign: baseline minus current, so negative is behind - and an
    // unsigned "5d" is ambiguous in the one direction that matters.
    expect(column("finishVariance").value(activityRow({ finishVarianceDays: 5 }))).toBe("+5d");
    expect(column("finishVariance").value(activityRow({ finishVarianceDays: -3 }))).toBe("-3d");
  });

  it("writes on-plan as 0d rather than +0d", () => {
    expect(column("startVariance").value(activityRow({ startVarianceDays: 0 }))).toBe("0d");
  });

  it("distinguishes zero variance from no variance at all", () => {
    // "on plan" and "there is nothing to compare" are different facts and
    // must not render the same.
    expect(column("startVariance").value(activityRow({ startVarianceDays: 0 }))).toBe("0d");
    expect(column("startVariance").value(activityRow({}))).toBe("");
  });

  it("gives a WBS group its own baseline figures once a P6 baseline is loaded", () => {
    const row = groupRow({
      summaryBars: [{ role: "baseline", start: "2026-07-01", finish: "2026-09-30" }],
      baseline: {
        start: "2026-06-01",
        finish: "2026-10-30",
        startVarianceDays: 0,
        finishVarianceDays: -12.5,
      },
    });
    // The server's whole-branch figures win over the rolled-up bar.
    expect(column("baselineStart").value(row)).toBe("01-06-2026");
    expect(column("baselineFinish").value(row)).toBe("30-10-2026");
    expect(column("startVariance").value(row)).toBe("0d");
    expect(column("finishVariance").value(row)).toBe("-12.5d");
  });

  it("gives any other group no variance", () => {
    const row = groupRow({
      summaryBars: [{ role: "baseline", start: "2026-07-01", finish: "2026-09-30" }],
    });
    expect(column("finishVariance").value(row)).toBe("");
  });

  it("gives a group its rolled-up baseline span", () => {
    // The grouping engine already computes a summary bar per role, so a
    // group row shows the baseline span of everything under it.
    const row = groupRow({
      summaryBars: [
        { role: "current", start: "2026-07-10", finish: "2026-10-10" },
        { role: "baseline", start: "2026-07-01", finish: "2026-09-30" },
      ],
    });
    expect(column("baselineStart").value(row)).toBe("01-07-2026");
    expect(column("baselineFinish").value(row)).toBe("30-09-2026");
  });

  it("leaves a group's baseline blank when it has no baseline bar", () => {
    const row = groupRow({ summaryBars: [{ role: "current", start: "2026-07-10", finish: "2026-10-10" }] });
    expect(column("baselineStart").value(row)).toBe("");
  });

  it("leaves group variance blank - there is no honest aggregate", () => {
    // Summing is meaningless across activities and a mean presents a number
    // nobody can act on as though it were the group's own.
    const row = groupRow({ summaryBars: [] });
    expect(column("startVariance").value(row)).toBe("");
    expect(column("finishVariance").value(row)).toBe("");
  });
});


describe("printLayout - print follows the on-screen columns", () => {
  const start = SCHEDULE_COLUMNS.find((c) => c.id === "start")!;
  const finish = SCHEDULE_COLUMNS.find((c) => c.id === "finish")!;
  const visible = [start, finish];

  it("falls back to the constants when nothing has been measured", () => {
    // Printing before the grid has laid out must still produce a sheet.
    const layout = printLayout(visible);
    expect(layout.labelPct).toBe(LABEL_COLUMN_PRINT_PCT);
    expect(layout.columnPct.start).toBe(start.printWidthPct);
  });

  it("gives a widened column more of the page", () => {
    // The adjustment that used to be silently ignored on paper.
    const even = printLayout(visible, { start: 100, finish: 100 }, 200);
    const widened = printLayout(visible, { start: 300, finish: 100 }, 200);
    expect(widened.columnPct.start).toBeGreaterThan(even.columnPct.start);
    expect(widened.columnPct.finish).toBeLessThan(even.columnPct.finish);
  });

  it("gives a narrowed column less", () => {
    const even = printLayout(visible, { start: 100, finish: 100 }, 200);
    const narrowed = printLayout(visible, { start: 40, finish: 100 }, 200);
    expect(narrowed.columnPct.start).toBeLessThan(even.columnPct.start);
  });

  it("keeps the text block within its budget however the widths are dragged", () => {
    // The page is a fixed width; an overflowing sheet is worse than one that
    // keeps its proportions, because nothing says the edge was cut off.
    const layout = printLayout(visible, { start: 900, finish: 900 }, 900);
    const text = layout.labelPct + layout.columnPct.start + layout.columnPct.finish;
    expect(text + layout.timelinePct).toBeLessThanOrEqual(100.0001);
  });

  it("reflects the on-screen proportions exactly", () => {
    // label 200, start 100, finish 100 -> label takes half the text block.
    const layout = printLayout(visible, { start: 100, finish: 100 }, 200);
    const text = layout.labelPct + layout.columnPct.start + layout.columnPct.finish;
    expect(layout.labelPct / text).toBeCloseTo(0.5, 5);
    expect(layout.columnPct.start / text).toBeCloseTo(0.25, 5);
  });

  it("gives the chart more room when columns are hidden", () => {
    const few = printLayout([start], { start: 100 }, 200);
    const many = printLayout(SCHEDULE_COLUMNS, Object.fromEntries(SCHEDULE_COLUMNS.map((c) => [c.id, 100])), 200);
    expect(few.timelinePct).toBeGreaterThan(many.timelinePct);
  });

  it("only lays out the columns it was given, so hidden ones cannot reappear", () => {
    const layout = printLayout([start], { start: 100, finish: 100 }, 200);
    expect(Object.keys(layout.columnPct)).toEqual(["start"]);
  });
});

describe("the Float column", () => {
  it("shows whole days, as P6 does", () => {
    const column = SCHEDULE_COLUMNS.find((c) => c.id === "float")!;
    expect(column.value(activityRow({ totalFloat: 56.125 }))).toBe("56d");
    expect(column.value(activityRow({ totalFloat: 5 }))).toBe("5d");
  });
});
