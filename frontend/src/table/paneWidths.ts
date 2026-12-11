/**
 * How the table and the chart divide the width between them.
 *
 * The table is pinned to a pixel width and the chart takes the rest, so this
 * one number decides what the screen is for. The splitter moves it; these are
 * only the widths you get before anyone touches it.
 */

/** Neither pane is useful below these, however the other one is dragged. */
export const MIN_TABLE_PANE = 240;
// The table may be dragged right over the Gantt, all the way: on a laptop a
// planner reading columns would rather lose the chart for a moment than
// scroll a two-column table sideways (Finley). Double-clicking the splitter
// brings the chart back.
export const MIN_GANTT_PANE = 0;

/**
 * The share of the pane the chart starts with, at least.
 *
 * `MIN_GANTT_PANE` is a floor for a dragged splitter, not a starting point,
 * and it was doing both jobs: the table opened at whatever its columns summed
 * to - on a real schedule with seven columns showing, near enough a thousand
 * pixels - and the chart opened with whatever survived that, which on a
 * 1,178px pane was 222. A Gantt you cannot read is the wrong first thing to
 * show in a tool whose whole subject is where the bars move to.
 *
 * Two fifths, because the table still has to be readable without scrolling
 * sideways to find the dates, and because the columns' own widths keep their
 * say: this only ever takes width away from a table that wanted more than
 * three fifths, and on a wide enough screen both get everything they asked
 * for.
 */
export const PREFERRED_GANTT_SHARE = 0.4;
/** A chart narrower than this, while dragging, closes completely. */
export const GANTT_SNAP_PX = 80;
/** What the default split keeps for the chart, whatever the screen. */
export const DEFAULT_MIN_GANTT_PANE = 200;

/**
 * The table's width before the splitter is touched.
 *
 * `columnsWidth` is what the visible columns sum to - what the table would
 * need to show them all without scrolling.
 */
export function defaultTablePaneWidth(
  columnsWidth: number,
  containerWidth: number,
  splitterWidth: number,
): number {
  // What the chart would like, and what it must have. The share is a wish and
  // the minimum is a rule, so the share never squeezes the table below its own
  // minimum on a narrow screen.
  const wanted = Math.max(DEFAULT_MIN_GANTT_PANE, containerWidth * PREFERRED_GANTT_SHARE);
  const spare = Math.max(MIN_TABLE_PANE, containerWidth - wanted - splitterWidth);
  return clampTablePaneWidth(Math.min(columnsWidth, spare), containerWidth, splitterWidth, false);
}

/**
 * A width - a default, or one the user dragged to - held inside what the
 * container can actually give both panes.
 */
export function clampTablePaneWidth(
  width: number,
  containerWidth: number,
  splitterWidth: number,
  /** Off for the opening split, which is meant to leave the chart showing. */
  snap = true,
): number {
  const most = Math.max(MIN_TABLE_PANE, containerWidth - MIN_GANTT_PANE - splitterWidth);
  const clamped = Math.max(MIN_TABLE_PANE, Math.min(width, most));
  // Dragged nearly to the edge means "hide the chart": a sliver of Gantt a
  // few dozen pixels wide shows nothing readable, so it snaps shut.
  return snap && most - clamped < GANTT_SNAP_PX ? most : clamped;
}
