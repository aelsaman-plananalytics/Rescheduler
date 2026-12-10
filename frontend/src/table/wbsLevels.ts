/**
 * A colour for each WBS level, as P6 bands them.
 *
 * In a deep WBS every band looked the same, so telling a level-3 heading from
 * the level-2 one above it meant reading the indent. Each level now has its
 * own tint, with a stronger shade of it for the band's edge and its summary
 * bar, so the hierarchy reads at a glance on screen and on paper.
 *
 * Light enough that black text stays readable on every one. Deeper than the
 * palette, the colours come round again - by then the indent is doing the
 * work anyway.
 */

export interface LevelColours {
  /** The band's background. */
  band: string;
  /** Its edge, and the summary bar drawn across it. */
  edge: string;
}

const LEVELS: LevelColours[] = [
  { band: "#dce8f7", edge: "#3f6fae" },
  { band: "#e1f0dc", edge: "#4f8a42" },
  { band: "#fbf0d2", edge: "#b8891f" },
  { band: "#f4e0ee", edge: "#a6528c" },
  { band: "#ddf0f2", edge: "#2f8b96" },
  { band: "#ebe4f7", edge: "#6d55a8" },
];

export function wbsLevelColours(depth: number): LevelColours {
  const n = LEVELS.length;
  return LEVELS[((Math.max(0, Math.floor(depth)) % n) + n) % n];
}
