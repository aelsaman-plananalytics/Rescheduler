import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ReportView } from "./ReportView";
import type {
  Activity,
  Diff,
  Limitation,
  PendingEdit,
  PendingLink,
  Programme,
} from "../types";

/**
 * The report is the thing that leaves the tool, so it has to stand on its own
 * in front of someone who does not have the programme open. These cover what
 * the browser cannot easily show: a change that breaks the programme, and a
 * programme the tool cannot fully account for.
 */

const activity: Activity = {
  task_id: "1",
  task_code: "PA-3530",
  task_name: "Review of survey data",
  task_type: "TT_Task",
  status: "TK_NotStart",
  wbs_id: "w1",
  remaining_hours: 40,
  hours_per_day: 8,
  early_start: "2027-11-15T08:00:00",
  early_finish: "2027-11-19T16:00:00",
  total_float: 0,
  is_critical: true,
  constraint: null,
  constraint_date: null,
};

function programme(limitations: Limitation[] = []): Programme {
  return {
    id: "p",
    name: "programme-a.xer",
    data_date: "2026-12-01T00:00:00",
    completion: "2027-11-19T16:00:00",
    hours_per_day: 8,
    activity_count: 432,
    relationship_count: 569,
    critical_count: 2,
    critical_by: "total float",
    limitations,
    activities: [activity],
    wbs: [],
    links: [],
  };
}

function diff(over: Partial<Diff> = {}): Diff {
  return {
    completion_before: "2027-11-19T16:00:00",
    completion_after: "2027-11-26T16:00:00",
    slip_hours: 40,
    slip_days: 5,
    replaced_constraints: [],
    moved_count: 1,
    unchanged_count: 189,
    changes: [
      {
        task_id: "1",
        task_code: "PA-3530",
        task_name: "Review of survey data",
        early_start_before: "2027-11-15T08:00:00",
        early_start_after: "2027-11-22T08:00:00",
        early_finish_before: "2027-11-19T16:00:00",
        early_finish_after: "2027-11-26T16:00:00",
        total_float_before: 0,
        total_float_after: 0,
        float_lost: 0,
        critical_before: true,
        critical_after: true,
        moved: true,
        became_critical: false,
        went_negative: false,
      },
    ],
    newly_critical: [],
    newly_negative: [],
    ...over,
  };
}

const move: PendingEdit = {
  task_id: activity.task_id,
  task_code: activity.task_code,
  task_name: activity.task_name,
  to: "2027-11-22",
  anchor: "start",
  hard: false,
  from: activity.early_start,
  durationHours: null,
  fromDurationHours: 40,
  hoursPerDay: 8,
};

function show(
  p = programme(),
  d = diff(),
  e: PendingEdit[] = [move],
  l: PendingLink[] = [],
) {
  return render(
    <ReportView programme={p} edits={e} links={l} diff={d} onClose={() => {}} />,
  );
}

describe("the document stands on its own", () => {
  it("names the programme, the data date and when it was prepared", () => {
    show();
    expect(screen.getByText("programme-a.xer")).toBeDefined();
    expect(screen.getByText("01 Dec 2026 00:00")).toBeDefined();
  });

  it("describes the change, not only its consequences", () => {
    show();
    // Once in the table of changes, once in the table of what moved.
    expect(screen.getAllByText("PA-3530")).toHaveLength(2);
    expect(screen.getByText("The change")).toBeDefined();
  });

  it("states the basis the figures rest on", () => {
    show();
    expect(screen.getByText(/reproducing Primavera P6/)).toBeDefined();
    expect(screen.getByText(/Criticality is taken from/)).toBeDefined();
  });

  it("says the programme of record is untouched", () => {
    show();
    expect(
      screen.getByText(/no schedule file has been modified/),
    ).toBeDefined();
  });

  it("says which kind of constraint was applied", () => {
    show();
    expect(screen.getByText(/on-or-after constraints/)).toBeDefined();

    render(
      <ReportView
        programme={programme()}
        edits={[{ ...move, hard: true }]}
        links={[]}
        diff={diff()}
        onClose={() => {}}
      />,
    );
    expect(screen.getAllByText(/Mandatory dates override the logic/).length).toBeGreaterThan(0);
  });
});

describe("a set of changes rather than one", () => {
  const second: PendingEdit = {
    ...move,
    task_id: "2",
    task_code: "PA-0100",
    task_name: "Another activity",
    to: "2027-06-01",
  };

  it("lists every change and counts them", () => {
    show(programme(), diff(), [move, second]);
    expect(screen.getByText("The changes (2)")).toBeDefined();
    expect(screen.getByText("PA-0100")).toBeDefined();
  });

  it("says the figures are the effect of the set, not of any one change", () => {
    show(programme(), diff(), [move, second]);
    expect(
      screen.getByText(/the effect of the set rather than of any single change/),
    ).toBeDefined();
  });

  it("counts the changes apart from what they moved", () => {
    show(programme(), diff(), [move, second]);
    expect(screen.getByText("Activities changed directly")).toBeDefined();
  });

  it("names every constraint the set displaced", () => {
    show(
      programme(),
      diff({
        replaced_constraints: ["PA-3530: CS_MSOA 2027-01-04 08:00", "PA-0100: CS_MEOA 2027-02-01 16:00"],
      }),
      [move, second],
    );
    expect(screen.getByText(/These replaced existing constraints/)).toBeDefined();
    expect(screen.getByText(/PA-0100: CS_MEOA/)).toBeDefined();
  });
});

describe("a change that breaks the programme", () => {
  const broken = diff({
    completion_after: "2027-11-15T08:00:00",
    slip_hours: -40,
    slip_days: -5,
    newly_negative: ["PA-3460", "PA-3530"],
  });

  it("does not let an earlier finish read as good news", () => {
    show(programme(), broken, [{ ...move, hard: true }]);
    expect(screen.getByText(/5 days earlier/)).toBeDefined();
    expect(
      screen.getByText(/the programme as shown cannot be built/),
    ).toBeDefined();
  });

  it("names the activities that went negative", () => {
    show(programme(), broken, [{ ...move, hard: true }]);
    expect(screen.getByText("PA-3460, PA-3530")).toBeDefined();
  });
});

describe("a programme the tool cannot fully account for", () => {
  const unsupported: Limitation = {
    code: "suspend_resume",
    severity: "unsupported",
    message: "3 activities are suspended and resumed.",
    count: 3,
  };
  const unverified: Limitation = {
    code: "derived_calendars",
    severity: "unverified",
    message: "This programme uses 2 calendars.",
    count: 2,
  };

  it("carries what it could not account for into the document", () => {
    show(programme([unsupported]));
    expect(screen.getByText("Not accounted for")).toBeDefined();
    expect(screen.getByText(unsupported.message)).toBeDefined();
    expect(screen.getByText(/should not be relied/)).toBeDefined();
  });

  it("keeps unverified separate from wrong", () => {
    show(programme([unsupported, unverified]));
    expect(screen.getByText("Not accounted for")).toBeDefined();
    expect(screen.getByText("Implemented but unverified")).toBeDefined();
    expect(screen.getByText(unverified.message)).toBeDefined();
  });

  it("says nothing when there is nothing to say", () => {
    show();
    expect(screen.queryByText("Not accounted for")).toBeNull();
    expect(screen.queryByText("Implemented but unverified")).toBeNull();
  });
});

describe("a change to how long something takes", () => {
  const shorten: PendingEdit = {
    ...move,
    to: null,
    durationHours: 16,
    fromDurationHours: 40,
  };

  it("states the duration rather than a date", () => {
    show(programme(), diff(), [shorten]);
    expect(screen.getByText("Duration")).toBeDefined();
    expect(screen.getByText("5d")).toBeDefined();
    expect(screen.getByText("2d")).toBeDefined();
  });

  it("does not claim a constraint was added", () => {
    show(programme(), diff(), [shorten]);
    expect(
      screen.getByText(/Durations are changed in place; no constraint was added/),
    ).toBeDefined();
  });

  it("gives a date and a duration on one activity a row each", () => {
    show(programme(), diff(), [{ ...shorten, to: "2027-11-22" }]);
    expect(screen.getByText("Start")).toBeDefined();
    expect(screen.getByText("Duration")).toBeDefined();
    // The code is named once, on the first of the two rows.
    expect(screen.getAllByText("PA-3530")).toHaveLength(2);
  });
});

describe("a change to the logic", () => {
  const cut: PendingLink = {
    pred_task_id: "1",
    task_id: "2",
    pred_type: "PR_FS",
    lag_hr_cnt: 0,
    action: "remove",
    pred_code: "PA-3530",
    task_code: "PA-0100",
  };

  it("names both ends and the type", () => {
    show(programme(), diff(), [], [cut]);
    expect(screen.getByText("Logic (FS)")).toBeDefined();
    expect(screen.getByText(/Unlinked from PA-0100/)).toBeDefined();
  });

  it("says whether a link was added or cut", () => {
    show(programme(), diff(), [], [{ ...cut, action: "add" }]);
    expect(screen.getByText(/Linked to PA-0100/)).toBeDefined();
  });

  it("counts logic changes apart from activity changes", () => {
    show(programme(), diff(), [move], [cut]);
    expect(screen.getByText("Relationships added or cut")).toBeDefined();
    expect(screen.getByText("The changes (2)")).toBeDefined();
  });

  it("is a change on its own, with no activity edited", () => {
    show(programme(), diff(), [], [cut]);
    expect(screen.getByText("The change")).toBeDefined();
  });
});

describe("the summary and the tables have to agree", () => {
  /**
   * The row read "Activities whose float changed" and showed the count of
   * activities that changed *without* their dates moving - so a report whose
   * float table listed three activities losing 146 days each announced, four
   * inches above it, that none had changed.
   *
   * The number is the one that makes moved + this + unaffected tally to the
   * programme, so the label is what was wrong.
   */
  const movedAndLostFloat = diff({
    moved_count: 1,
    changes: [
      {
        task_id: "1",
        task_code: "PA-3530",
        task_name: "Review of survey data",
        early_start_before: "2027-11-15T08:00:00",
        early_start_after: "2027-11-22T08:00:00",
        early_finish_before: "2027-11-19T16:00:00",
        early_finish_after: "2027-11-26T16:00:00",
        total_float_before: 1168,
        total_float_after: 256,
        float_lost: 912,
        critical_before: false,
        critical_after: false,
        moved: true,
        became_critical: false,
        went_negative: false,
      },
    ],
  });

  it("says what the row actually counts", () => {
    show(programme(), movedAndLostFloat, [move]);
    expect(
      screen.getByText("Activities whose float changed but dates did not")
    ).toBeDefined();
    expect(screen.queryByText("Activities whose float changed")).toBeNull();
  });

  it("still shows the float that was lost", () => {
    show(programme(), movedAndLostFloat, [move]);
    expect(screen.getByText("Float eroded")).toBeDefined();
  });
});

describe("the preview shows the report, not the Gantt", () => {
  /**
   * The report's print rules lived in `@media print`, so the only Preview in
   * the application - the Gantt's - could never show this document, and a
   * print that clipped it to one screen went unnoticed until someone printed
   * one and read it. The rules now hang off a class, the way viewer.css
   * argued they should for the Gantt, and the report drives that class
   * itself.
   */
  afterEach(() => {
    document.documentElement.className = "";
  });

  it("offers a preview at all", () => {
    show(programme(), diff(), [move]);
    expect(screen.getByRole("button", { name: "Preview" })).toBeDefined();
  });

  it("puts the document into the printed layout", () => {
    show(programme(), diff(), [move]);
    expect(document.documentElement.classList.contains("gv-report-printing")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(document.documentElement.classList.contains("gv-report-printing")).toBe(true);
    expect(document.documentElement.classList.contains("gv-preview")).toBe(true);
  });

  it("uses the same stylesheet the printer will, so the two cannot diverge", () => {
    show(programme(), diff(), [move]);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    // gv-preview is what adds the exit bar and the page-width sheet;
    // gv-report-printing is the print layout itself, and a real print sets
    // it without the former.
    fireEvent.click(screen.getByRole("button", { name: "Leave preview" }));
    expect(document.documentElement.classList.contains("gv-report-printing")).toBe(false);
    expect(document.documentElement.classList.contains("gv-preview")).toBe(false);
  });

  it("does not leave the print layout behind when the report closes", () => {
    const { unmount } = show(programme(), diff(), [move]);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    unmount();
    expect(document.documentElement.classList.contains("gv-report-printing")).toBe(false);
  });
});
