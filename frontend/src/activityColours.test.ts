import { describe, expect, it } from "vitest";
import {
  COLOUR_PALETTE,
  assignColour,
  clearColour,
  colourCounts,
  colourHex,
  loadColours,
  persistColours,
  type ColourMap,
} from "./activityColours";

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    raw: data,
  };
}

const KEY = "gantt-viewer.activityColours.v1";

describe("colourHex", () => {
  it("resolves a known palette id", () => {
    expect(colourHex("blue")).toBe("#2563eb");
  });

  it("returns null for an unknown id or no id, rather than a default colour", () => {
    expect(colourHex("chartreuse")).toBeNull();
    expect(colourHex(undefined)).toBeNull();
    // The point of null over a fallback: a stale id must read as "not
    // coloured", never as some other activity's colour.
    expect(colourHex("")).toBeNull();
  });
});

describe("assignColour", () => {
  it("paints a whole selection in one call", () => {
    expect(assignColour(["A", "B", "C"], "teal", {})).toEqual({ A: "teal", B: "teal", C: "teal" });
  });

  it("overwrites an existing colour and leaves others alone", () => {
    const before: ColourMap = { A: "rose", B: "blue" };
    expect(assignColour(["A"], "green", before)).toEqual({ A: "green", B: "blue" });
  });

  it("does not mutate the map it was given", () => {
    const before: ColourMap = { A: "rose" };
    assignColour(["B"], "blue", before);
    expect(before).toEqual({ A: "rose" });
  });

  it("ignores an unknown palette id instead of storing it", () => {
    const before: ColourMap = { A: "rose" };
    expect(assignColour(["B"], "not-a-colour", before)).toBe(before);
  });

  it("accepts a Set, so a selection can be passed straight through", () => {
    expect(assignColour(new Set(["A", "B"]), "pink", {})).toEqual({ A: "pink", B: "pink" });
  });
});

describe("clearColour", () => {
  it("removes the key entirely rather than storing an empty value", () => {
    const cleared = clearColour(["A"], { A: "rose", B: "blue" });
    expect(cleared).toEqual({ B: "blue" });
    expect("A" in cleared).toBe(false);
  });

  it("is a no-op for activities that were never coloured", () => {
    expect(clearColour(["Z"], { A: "rose" })).toEqual({ A: "rose" });
  });
});

describe("colourCounts", () => {
  it("counts only colours in use, in palette order", () => {
    const counts = colourCounts({ A: "violet", B: "rose", C: "violet", D: "rose", E: "rose" });
    // rose precedes violet in the palette, even though violet was seen first.
    expect(counts.map((c) => [c.entry.id, c.count])).toEqual([
      ["rose", 3],
      ["violet", 2],
    ]);
  });

  it("returns nothing when no activity is coloured", () => {
    expect(colourCounts({})).toEqual([]);
  });
});

describe("loadColours / persistColours", () => {
  it("round-trips", () => {
    const storage = fakeStorage();
    persistColours({ A: "green", B: "yellow" }, storage);
    expect(loadColours(storage)).toEqual({ A: "green", B: "yellow" });
  });

  it("returns an empty map when nothing is stored", () => {
    expect(loadColours(fakeStorage())).toEqual({});
  });

  it("drops values that are not known palette ids", () => {
    // The security point of storing ids: localStorage is user-writable, and
    // an arbitrary string must never reach a style attribute.
    const storage = fakeStorage({
      [KEY]: JSON.stringify({ A: "blue", B: "red; background:url(x)", C: "#ff0000", D: 42 }),
    });
    expect(loadColours(storage)).toEqual({ A: "blue" });
  });

  it("survives malformed JSON, an array, and a bare string", () => {
    expect(loadColours(fakeStorage({ [KEY]: "{not json" }))).toEqual({});
    expect(loadColours(fakeStorage({ [KEY]: '["blue"]' }))).toEqual({});
    expect(loadColours(fakeStorage({ [KEY]: '"blue"' }))).toEqual({});
    expect(loadColours(fakeStorage({ [KEY]: "null" }))).toEqual({});
  });

  it("does not throw when storage refuses to write", () => {
    const failing = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(() => persistColours({ A: "blue" }, failing)).not.toThrow();
  });

  it("stores under its own key, so Saved Views are untouched", () => {
    const storage = fakeStorage({ "gantt-viewer.savedViews.v1": "[]" });
    persistColours({ A: "blue" }, storage);
    expect(storage.raw.get("gantt-viewer.savedViews.v1")).toBe("[]");
    expect(storage.raw.has(KEY)).toBe(true);
  });
});

describe("COLOUR_PALETTE", () => {
  it("has unique ids and unique hexes, so two entries can never be confused", () => {
    expect(new Set(COLOUR_PALETTE.map((e) => e.id)).size).toBe(COLOUR_PALETTE.length);
    expect(new Set(COLOUR_PALETTE.map((e) => e.hex)).size).toBe(COLOUR_PALETTE.length);
  });

  it("holds only literal hex colours, never a CSS expression", () => {
    for (const entry of COLOUR_PALETTE) expect(entry.hex).toMatch(/^#[0-9a-f]{6}$/);
  });
});
