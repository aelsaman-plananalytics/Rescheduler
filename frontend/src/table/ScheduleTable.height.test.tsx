import { render } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";

import { ScheduleTable } from "./ScheduleTable";
import type { Activity, GroupNode } from "../grouping/types";

/**
 * The chart is as tall as the table beside it.
 *
 * `heightPx` arrived when the window became the frame, and reached the box
 * around both panes - while the chart's own pane, the relationship-line
 * window and the wheel's scroll clamp went on reading the 600px constant it
 * replaced. The table then ran to the bottom of a tall window with the chart
 * stopping part way down it, which is a defect that only appears at a height
 * nothing tested at.
 *
 * Measuring the rendered pane is the only honest check: every one of those
 * three readers looked correct in isolation.
 */

/** jsdom has no ResizeObserver; the component measures its own width with one. */
beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const activities: Activity[] = Array.from({ length: 40 }, (_, i) => ({
  activityId: `A-${100 + i}`,
  activityName: `Activity ${i}`,
  start: "2027-01-04T08:00:00",
  finish: "2027-01-08T16:00:00",
  status: "Not Started",
  bars: [{ role: "current", start: "2027-01-04T08:00:00", finish: "2027-01-08T16:00:00" }],
}));

const groups: GroupNode[] = [
  {
    id: "g1",
    label: "Everything",
    type: "group",
    groupedBy: "WBS",
    parentId: null,
    depth: 0,
    childIds: activities.map((a) => a.activityId),
    expanded: true,
    summaryStart: "2027-01-04T08:00:00",
    summaryFinish: "2027-01-08T16:00:00",
    summaryBars: [{ role: "current", start: "2027-01-04T08:00:00", finish: "2027-01-08T16:00:00" }],
  },
];

/** The chart's scroll box, which is the pane whose height is in question. */
function chartPane(container: HTMLElement): HTMLElement {
  const pane = container.querySelector<HTMLElement>(".gv-gantt-scroll");
  if (!pane) throw new Error("the chart pane did not render");
  return pane;
}

describe("the chart follows the height it is given", () => {
  it("is as tall as the grid box when a height is passed", () => {
    const { container } = render(
      <ScheduleTable groups={groups} activities={activities} heightPx={900} />,
    );
    expect(chartPane(container).style.height).toBe("900px");
  });

  it("falls back to the viewer's own height when none is passed", () => {
    const { container } = render(<ScheduleTable groups={groups} activities={activities} />);
    expect(chartPane(container).style.height).toBe("600px");
  });

  it("keeps both panes the same height, whatever that height is", () => {
    for (const height of [400, 600, 1200]) {
      const { container, unmount } = render(
        <ScheduleTable groups={groups} activities={activities} heightPx={height} />,
      );
      const box = container.querySelector<HTMLElement>("[data-gv-scroll-top]");
      expect(box?.style.height).toBe(`${height}px`);
      expect(chartPane(container).style.height).toBe(`${height}px`);
      unmount();
    }
  });
});
