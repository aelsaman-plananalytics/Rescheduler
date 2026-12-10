/**
 * How wide the side column is: dragged by the user, remembered between visits.
 *
 * The column holds the activity details and the change panels, and on a
 * laptop its fixed 380px took a third of the screen from the table and the
 * Gantt. Dragged narrower it gives that space back; dragged right down it
 * folds away entirely, leaving a tab to bring it back.
 */

export const DEFAULT_SIDE_PX = 380;
export const MIN_SIDE_PX = 260;
/** Dragged narrower than this, it folds away rather than stopping at the minimum. */
export const FOLD_BELOW_PX = 160;
const KEY = "rescheduler.sideWidth";

/** The width a drag asks for, made one the layout can use. 0 means folded. */
export function clampSide(px: number, windowWidth: number): number {
  if (!Number.isFinite(px) || px < FOLD_BELOW_PX) return 0;
  // Never so wide that the programme is left with less than half the window.
  const max = Math.max(MIN_SIDE_PX, Math.floor(windowWidth * 0.5));
  return Math.round(Math.min(max, Math.max(MIN_SIDE_PX, px)));
}

export function loadSide(storage: Pick<Storage, "getItem"> = localStorage): number {
  try {
    const stored = Number(storage.getItem(KEY));
    // Stored values are user-writable; anything odd falls back to the default.
    return storage.getItem(KEY) !== null && Number.isFinite(stored) && stored >= 0 && stored <= 4000
      ? stored
      : DEFAULT_SIDE_PX;
  } catch {
    return DEFAULT_SIDE_PX;
  }
}

export function saveSide(px: number, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(KEY, String(px));
  } catch {
    // Private browsing and the like: the width simply is not remembered.
  }
}
