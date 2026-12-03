/**
 * Manual activity colouring: the user picks activities and paints them.
 *
 * Deliberately manual and per-activity rather than rule-based ("everything
 * with Discipline MEP is blue"). A rule can already be expressed by grouping
 * or filtering on that dimension, whereas the thing neither of those can do
 * is mark an arbitrary hand-picked set - the eight activities under
 * discussion in a meeting, the ones handed to a subcontractor - which is what
 * this is for.
 *
 * Stored as a palette *id* per activity, never a raw colour string. Two
 * reasons: the stored value comes back from localStorage, which is
 * user-writable, so resolving it through a fixed palette means a hand-edited
 * or hostile entry cannot inject arbitrary CSS into a style attribute; and
 * the palette can be restyled later without rewriting stored data.
 *
 * Keyed by Activity ID, in its own storage key, independent of Saved Views
 * (decisions.md #35 keeps those arrangement-only). Colour is not an
 * arrangement - it is an annotation on particular activities, and it should
 * survive switching between views and re-uploading next month's update of
 * the same programme, both of which a view-scoped colour would lose.
 */

const STORAGE_KEY = "gantt-viewer.activityColours.v1";

export interface PaletteEntry {
  id: string;
  label: string;
  hex: string;
}

/**
 * Eight hues, chosen to stay distinguishable from each other on the white
 * row background.
 *
 * They overlap in hue with colours that already carry meaning elsewhere -
 * green reads as "added since baseline", orange as "deleted", amber as a
 * milestone. That overlap is unavoidable once the user is given free choice,
 * so it is handled at the point of drawing rather than by banning hues:
 * a manually coloured bar keeps its comparison status as an outline, so the
 * two signals occupy different visual channels instead of competing for fill
 * (see ScheduleTable).
 */
export const COLOUR_PALETTE: PaletteEntry[] = [
  { id: "rose", label: "Rose", hex: "#e11d48" },
  { id: "orange", label: "Orange", hex: "#f97316" },
  { id: "yellow", label: "Yellow", hex: "#eab308" },
  { id: "green", label: "Green", hex: "#16a34a" },
  { id: "teal", label: "Teal", hex: "#0d9488" },
  { id: "blue", label: "Blue", hex: "#2563eb" },
  { id: "violet", label: "Violet", hex: "#7c3aed" },
  { id: "pink", label: "Pink", hex: "#db2777" },
];

const PALETTE_BY_ID = new Map(COLOUR_PALETTE.map((entry) => [entry.id, entry]));

/** Activity ID -> palette id. Absent means "no manual colour", which is
 * distinct from any palette entry and is what the default status-driven
 * colouring falls back to. */
export type ColourMap = Record<string, string>;

/** Resolves a palette id to a drawable colour, or null when the id is
 * unknown - callers treat null as "not coloured" rather than substituting a
 * default, so a stale id never silently paints the wrong colour. */
export function colourHex(paletteId: string | undefined): string | null {
  if (!paletteId) return null;
  return PALETTE_BY_ID.get(paletteId)?.hex ?? null;
}

/** Paints every given activity. One call for the whole selection rather than
 * one per activity, so a 500-activity bulk assignment is a single state
 * update and a single write. */
export function assignColour(activityIds: Iterable<string>, paletteId: string, existing: ColourMap): ColourMap {
  if (!PALETTE_BY_ID.has(paletteId)) return existing;
  const next = { ...existing };
  for (const id of activityIds) next[id] = paletteId;
  return next;
}

export function clearColour(activityIds: Iterable<string>, existing: ColourMap): ColourMap {
  const next = { ...existing };
  for (const id of activityIds) delete next[id];
  return next;
}

/** How many activities carry each colour, for the legend. Only colours
 * actually in use are returned, so the legend describes this schedule rather
 * than listing all eight palette entries whether used or not. */
export function colourCounts(colours: ColourMap): Array<{ entry: PaletteEntry; count: number }> {
  const counts = new Map<string, number>();
  for (const paletteId of Object.values(colours)) {
    counts.set(paletteId, (counts.get(paletteId) ?? 0) + 1);
  }
  // Palette order, not insertion or count order, so the legend does not
  // reshuffle itself as the user paints.
  return COLOUR_PALETTE.filter((entry) => counts.has(entry.id)).map((entry) => ({
    entry,
    count: counts.get(entry.id)!,
  }));
}

/**
 * Entries whose value is not a known palette id are dropped rather than
 * kept or repaired - see the module note on why the stored value is an id.
 * A corrupt or unreadable store yields an empty map instead of throwing,
 * matching savedViews.ts: colouring is an annotation, and losing it must
 * never stop the schedule from loading.
 */
export function loadColours(storage: Pick<Storage, "getItem" | "setItem"> = localStorage): ColourMap {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const clean: ColourMap = {};
    for (const [activityId, paletteId] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof paletteId === "string" && PALETTE_BY_ID.has(paletteId)) clean[activityId] = paletteId;
    }
    return clean;
  } catch {
    return {};
  }
}

export function persistColours(colours: ColourMap, storage: Pick<Storage, "getItem" | "setItem"> = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(colours));
  } catch {
    // Storage full or unavailable (private mode, quota). Not worth
    // interrupting the user over an annotation feature.
  }
}
