import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LimitationsPanel } from "./LimitationsPanel";
import type { Limitation } from "../types";

afterEach(cleanup);

const unproven: Limitation = {
  code: "expected_finish",
  severity: "unverified",
  message: "1 activity carries an expected finish date.",
  count: 1,
};
const wrong: Limitation = {
  code: "external_links",
  severity: "unsupported",
  message: "2 relationships reach in from another project.",
  count: 2,
};

describe("the limitations panel", () => {
  it("starts folded when nothing in it will be scheduled wrong", () => {
    render(<LimitationsPanel limitations={[unproven]} />);
    expect(screen.getByText(/1 thing here have not been checked/)).toBeDefined();
    expect(screen.queryByText(unproven.message)).toBeNull();
    fireEvent.click(screen.getByText("Show"));
    expect(screen.getByText(unproven.message)).toBeDefined();
  });

  it("starts open when something will be scheduled wrong", () => {
    render(<LimitationsPanel limitations={[wrong, unproven]} />);
    expect(screen.getByText(wrong.message)).toBeDefined();
  });

  it("shows nothing when there is nothing to say", () => {
    const { container } = render(<LimitationsPanel limitations={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
