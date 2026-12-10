import { describe, expect, it } from "vitest";

import { DEFAULT_SIDE_PX, MIN_SIDE_PX, clampSide, loadSide, saveSide } from "./sideWidth";

describe("the side column's width", () => {
  it("keeps a dragged width that fits", () => {
    expect(clampSide(300, 1600)).toBe(300);
  });

  it("stops at its minimum rather than becoming unusable", () => {
    expect(clampSide(200, 1600)).toBe(MIN_SIDE_PX);
  });

  it("folds away when dragged right down", () => {
    expect(clampSide(100, 1600)).toBe(0);
  });

  it("never takes more than half the window from the programme", () => {
    expect(clampSide(1200, 1600)).toBe(800);
  });

  it("is remembered between visits", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(loadSide(storage)).toBe(DEFAULT_SIDE_PX);
    saveSide(0, storage);
    expect(loadSide(storage)).toBe(0);
    saveSide(520, storage);
    expect(loadSide(storage)).toBe(520);
  });

  it("ignores a stored value that is not a width", () => {
    expect(loadSide({ getItem: () => "wide" })).toBe(DEFAULT_SIDE_PX);
    expect(loadSide({ getItem: () => "-40" })).toBe(DEFAULT_SIDE_PX);
  });
});
