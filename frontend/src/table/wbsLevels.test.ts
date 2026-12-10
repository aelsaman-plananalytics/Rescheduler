import { describe, expect, test } from "vitest";

import { wbsLevelColours } from "./wbsLevels";

describe("WBS level colours", () => {
  test("each of the first six levels has its own band", () => {
    const bands = [0, 1, 2, 3, 4, 5].map((d) => wbsLevelColours(d).band);
    expect(new Set(bands).size).toBe(6);
  });

  test("deeper levels come round again rather than running out", () => {
    expect(wbsLevelColours(6)).toEqual(wbsLevelColours(0));
    expect(wbsLevelColours(13)).toEqual(wbsLevelColours(1));
  });

  test("every band is light enough for black text", () => {
    // Relative luminance well above the midpoint keeps the labels readable.
    for (let d = 0; d < 6; d++) {
      const hex = wbsLevelColours(d).band.slice(1);
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeGreaterThan(0.8);
    }
  });
});
