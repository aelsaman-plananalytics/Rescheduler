import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SideSplitter } from "./SideSplitter";
import { DEFAULT_SIDE_PX } from "../sideWidth";

afterEach(cleanup);

describe("the side panel's handle", () => {
  it("widens the panel when dragged left", () => {
    const onChange = vi.fn();
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
    render(<SideSplitter width={380} onChange={onChange} />);
    fireEvent.mouseDown(screen.getByRole("separator"), { clientX: 1000 });
    fireEvent.mouseMove(window, { clientX: 900 });
    fireEvent.mouseUp(window);
    expect(onChange).toHaveBeenLastCalledWith(480);
  });

  it("folds and unfolds the panel in one click", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SideSplitter width={380} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("Hide the side panel"));
    expect(onChange).toHaveBeenLastCalledWith(0);
    rerender(<SideSplitter width={0} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("Show the side panel"));
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_SIDE_PX);
  });

  it("goes back to its usual width on a double-click", () => {
    const onChange = vi.fn();
    render(<SideSplitter width={600} onChange={onChange} />);
    fireEvent.doubleClick(screen.getByRole("separator"));
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_SIDE_PX);
  });
});
