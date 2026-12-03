import { describe, expect, it } from "vitest";
import { buildCsv, exportFilename } from "./csv";
import { SCHEDULE_COLUMNS } from "../table/columns";
import type { FlatRow } from "../table/flattenTree";
import type { Activity, GroupNode } from "../grouping/types";

function activity(overrides: Partial<Activity> = {}): Activity {
  return {
    activityId: "A1000",
    activityName: "Excavate footings",
    start: "2026-03-02 08:00",
    finish: "2026-03-09 17:00",
    baselineStart: null,
    baselineFinish: null,
    startVarianceDays: null,
    finishVarianceDays: null,
    totalFloat: 4,
    percentComplete: 50,
    originalDuration: 5,
    remainingDuration: 2,
    ...overrides,
  } as Activity;
}

function activityRow(overrides: Partial<Activity> = {}, depth = 1): FlatRow {
  return { kind: "activity", activity: activity(overrides), depth };
}

function groupRow(label: string, depth = 0): FlatRow {
  return {
    kind: "group",
    node: { id: label, label, parentId: null, childIds: [], summaryStart: null, summaryFinish: null } as unknown as GroupNode,
    depth,
    hasChildren: true,
    collapsed: false,
  };
}

const columnsBy = (...names: string[]) =>
  names.map((name) => {
    const column = SCHEDULE_COLUMNS.find((c) => c.name === name);
    if (!column) throw new Error(`no column named ${name}`);
    return column;
  });

describe("buildCsv", () => {
  it("writes a header of the structural columns followed by the chosen ones, in order", () => {
    const csv = buildCsv([], { columns: columnsBy("Finish", "Activity ID") });
    // Activity ID is pulled to the front wherever it sits in the list - it
    // is the identifier, and it reads to the left of the name it identifies.
    expect(csv.split("\r\n")[0]).toBe("Level,Type,Activity ID,Activity / Group,Finish");
  });

  it("writes the columns in the order given, not the order they are declared", () => {
    // The whole point of reading the user's arrangement: Finish before
    // Activity ID here, which is the reverse of SCHEDULE_COLUMNS.
    const csv = buildCsv([activityRow()], { columns: columnsBy("Finish", "Activity ID") });
    const [, row] = csv.split("\r\n");
    expect(row).toBe("2,Activity,A1000,Excavate footings,09-03-2026");
  });

  it("omits columns the user has hidden", () => {
    const csv = buildCsv([activityRow()], { columns: columnsBy("Activity ID") });
    expect(csv).not.toContain("09-03-2026");
    expect(csv).toContain("A1000");
  });

  it("carries depth as a level number rather than indenting the label", () => {
    const csv = buildCsv([groupRow("Substructure"), activityRow({}, 2)], {
      columns: columnsBy("Activity ID"),
    });
    const [, group, act] = csv.split("\r\n");
    // A group has no activity id, so its leading cell is empty.
    expect(group).toBe("1,Group,,Substructure");
    expect(act).toBe("3,Activity,A1000,Excavate footings");
    // No leading whitespace smuggled into the label, which would make the
    // column unsortable in a spreadsheet.
    expect(csv).not.toContain(",  ");
  });

  it("writes dates in the same UK order as the screen", () => {
    const csv = buildCsv([activityRow()], { columns: columnsBy("Start") });
    expect(csv).toContain("02-03-2026");
    expect(csv).not.toContain("2026-03-02");
  });

  describe("values that would otherwise corrupt the file", () => {
    it("quotes a value containing a comma instead of letting it split the row", () => {
      const csv = buildCsv([activityRow({ activityName: "Pour slab, cure, strike" })], {
        columns: columnsBy("Activity ID"),
      });
      const row = csv.split("\r\n")[1];
      expect(row).toBe('2,Activity,A1000,"Pour slab, cure, strike"');
      // The structure before the quoted cell is intact: Level, Type, id.
      expect(row.split('"')[0]).toBe("2,Activity,A1000,");
    });

    it("doubles embedded quotes so the cell is not truncated at the first one", () => {
      const csv = buildCsv([activityRow({ activityName: 'Fit 6" valve' })], {
        columns: columnsBy("Activity ID"),
      });
      expect(csv.split("\r\n")[1]).toBe('2,Activity,A1000,"Fit 6"" valve"');
    });

    it("keeps a newline inside a cell from becoming a new row", () => {
      const csv = buildCsv([activityRow({ activityName: "Line one\nLine two" })], {
        columns: columnsBy("Activity ID"),
      });
      // Four lines of text, but only two CSV records - the quoted newline is
      // inside a cell.
      expect(csv.split("\r\n")).toHaveLength(2);
      expect(csv).toContain('"Line one\nLine two"');
    });
  });

  describe("formula injection", () => {
    // An activity name comes from an uploaded XER, so it is attacker-
    // influenced text. Excel executes a cell that starts with one of these.
    it.each(["=1+1", "+1", "-1", "@SUM(A1)"])("neutralises a cell starting with %s", (name) => {
      const csv = buildCsv([activityRow({ activityName: name })], { columns: columnsBy("Activity ID") });
      // Level, Type, Activity ID, then the label being tested.
      const cell = csv.split("\r\n")[1].split(",")[3];
      expect(cell.startsWith('"\t')).toBe(true);
      expect(cell).toContain(name);
    });

    it("neutralises the classic command-execution payload", () => {
      const csv = buildCsv([activityRow({ activityName: `=cmd|'/c calc'!A1` })], {
        columns: columnsBy("Activity ID"),
      });
      // The tab is what makes Excel read it as text. Without it this cell
      // runs a program when the file is opened.
      expect(csv).toContain('"\t=cmd');
      expect(csv).not.toMatch(/,=cmd/);
    });

    it("leaves ordinary values untouched", () => {
      const csv = buildCsv([activityRow()], { columns: columnsBy("Activity ID", "Float") });
      expect(csv).not.toContain("\t");
      expect(csv.split("\r\n")[1]).toBe("2,Activity,A1000,Excavate footings,4d");
    });

    it("does not mistake a negative variance for a formula it needs to quote away", () => {
      // "-3d" does start with a hyphen, so it is escaped - correctly, since
      // Excel would otherwise try to evaluate it. The value must survive.
      const csv = buildCsv([activityRow({ startVarianceDays: -3 })], {
        columns: columnsBy("Start Var"),
      });
      expect(csv).toContain("-3d");
    });
  });

  it("leaves a group row's activity-only columns empty rather than inventing an aggregate", () => {
    const csv = buildCsv([groupRow("Substructure")], { columns: columnsBy("Float", "% Comp") });
    expect(csv.split("\r\n")[1]).toBe("1,Group,Substructure,,");
  });

  it("writes one record per row and nothing else", () => {
    const rows = [groupRow("A"), activityRow(), activityRow(), groupRow("B")];
    const csv = buildCsv(rows, { columns: columnsBy("Activity ID") });
    expect(csv.split("\r\n")).toHaveLength(rows.length + 1);
  });
});

describe("exportFilename", () => {
  const march = new Date("2026-03-09T12:00:00Z");

  it("names the file after the project and the day it was taken", () => {
    expect(exportFilename("West Winch Phase 2", march)).toBe("West Winch Phase 2 2026-03-09.csv");
  });

  it("uses ISO order in the name so a folder of exports sorts chronologically", () => {
    // Deliberately not the UK order used inside the file: DD-MM sorts a
    // Downloads folder by day-of-month, which is useless.
    expect(exportFilename("P", march)).toMatch(/2026-03-09/);
  });

  it("strips characters a filesystem would reject", () => {
    expect(exportFilename("A/B:C*?D", march)).toBe("A B C D 2026-03-09.csv");
  });

  it("falls back to a usable name when the project has none", () => {
    expect(exportFilename(null, march)).toBe("schedule 2026-03-09.csv");
    expect(exportFilename("///", march)).toBe("schedule 2026-03-09.csv");
  });
});
