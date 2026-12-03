import { describe, expect, test } from "vitest";
import { isCritical, isIncomplete, statusOf } from "./activityStatus";
import type { Activity } from "./grouping/types";

function activity(overrides: Partial<Activity>): Activity {
  return { activityId: "A1", ...overrides };
}

describe("isCritical", () => {
  test("zero float is critical - no slack at all", () => {
    expect(isCritical(activity({ totalFloat: 0 }))).toBe(true);
  });

  test("negative float is critical - an already-late activity, not excluded by a strict === 0 check", () => {
    expect(isCritical(activity({ totalFloat: -5 }))).toBe(true);
  });

  test("positive float is not critical", () => {
    expect(isCritical(activity({ totalFloat: 15 }))).toBe(false);
  });

  test("missing float is not critical - absent data is not evidence of criticality", () => {
    expect(isCritical(activity({ totalFloat: null }))).toBe(false);
    expect(isCritical(activity({}))).toBe(false);
  });
});

describe("statusOf", () => {
  test("P6's own status_code wins over percent complete when present", () => {
    // The real case this exists for: a duration-based activity part-way
    // through can still carry phys_complete_pct 0, so trusting percent
    // alone would call an active activity Not Started.
    expect(statusOf(activity({ status: "In Progress", percentComplete: 0 }))).toBe("In Progress");
    expect(statusOf(activity({ status: "Complete", percentComplete: 0 }))).toBe("Complete");
  });

  test("an actual start with no actual finish is In Progress, even with no status or percent", () => {
    // "Started but didn't finish" read from dates alone - the fallback when
    // an export omits status_code entirely.
    expect(statusOf(activity({ actualStart: "2026-01-01" }))).toBe("In Progress");
  });

  test("an actual finish means Complete when no status_code is given", () => {
    expect(statusOf(activity({ actualStart: "2026-01-01", actualFinish: "2026-01-10" }))).toBe("Complete");
  });

  test("0% is Not Started", () => {
    expect(statusOf(activity({ percentComplete: 0 }))).toBe("Not Started");
  });

  test("100% is Complete", () => {
    expect(statusOf(activity({ percentComplete: 100 }))).toBe("Complete");
  });

  test("anything between is In Progress", () => {
    expect(statusOf(activity({ percentComplete: 35 }))).toBe("In Progress");
    expect(statusOf(activity({ percentComplete: 99.9 }))).toBe("In Progress");
  });

  test("missing percentComplete has no derivable status, rather than defaulting to Not Started", () => {
    // A blank phys_complete_pct is a normal case in real exports (parser.py
    // returns None) and means "unknown", which is different from a real 0.
    expect(statusOf(activity({ percentComplete: null }))).toBeNull();
    expect(statusOf(activity({}))).toBeNull();
  });
});

describe("isIncomplete", () => {
  test("an In Progress activity counts as incomplete, not as done", () => {
    // The filter bug this fixes: "incomplete only" must include work that
    // has started but not finished, not just work that hasn't begun.
    expect(isIncomplete(activity({ status: "In Progress", percentComplete: 100 }))).toBe(true);
  });

  test("Not Started counts as incomplete", () => {
    expect(isIncomplete(activity({ status: "Not Started" }))).toBe(true);
  });

  test("Complete does not count as incomplete", () => {
    expect(isIncomplete(activity({ status: "Complete" }))).toBe(false);
  });

  test("falls back to percent complete when no status is derivable", () => {
    expect(isIncomplete(activity({ percentComplete: 40 }))).toBe(true);
    expect(isIncomplete(activity({ percentComplete: 100 }))).toBe(false);
    expect(isIncomplete(activity({}))).toBe(true);
  });
});
