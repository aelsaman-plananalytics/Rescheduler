/**
 * Saved views: named arrangements of the programme, like layouts in P6.
 *
 * Ported from the Gantt Viewer, with one difference. There, views live on the
 * server and are shared with everyone on a project. Rescheduler has no
 * accounts and keeps nothing on the server between visits, so views are kept
 * in this browser. Moving them to the server later changes only this file.
 *
 * **Kept per project, not per file.** Views are stored against P6's Project
 * ID, which is the same in every update of one project. A view made on the
 * 04-Dec update is there when the 11-Dec update is imported. A view names WBS
 * ids and code values, and those belong to one project: restoring them onto a
 * different project would filter against ids it has never heard of.
 *
 * **What a view holds:** grouping, sort, filters and timescale zoom - the
 * same as in the Gantt Viewer. Not the change set, not colours, and not
 * column widths or order (those belong to the table).
 */

import type { FilterPanelState } from "../FilterPanel";
import type { SortKey } from "../table/sortKeys";

export interface ViewConfig {
  groupBy: string[];
  sort: SortKey[];
  /** The raw filter controls, so a loaded view refills them exactly. */
  filters: Partial<FilterPanelState>;
  zoom: string;
}

export interface SavedView extends ViewConfig {
  name: string;
}

type Store = Pick<Storage, "getItem" | "setItem">;

const KEY_PREFIX = "rescheduler.views.v1.";

function keyFor(project: string): string {
  return `${KEY_PREFIX}${project}`;
}

/** A stored entry in a shape this version does not expect is dropped, not
 * repaired into something the user never saved. */
function isView(value: unknown): value is SavedView {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<SavedView>;
  return (
    typeof v.name === "string" &&
    v.name.trim().length > 0 &&
    Array.isArray(v.groupBy) &&
    Array.isArray(v.sort) &&
    typeof v.filters === "object" &&
    v.filters !== null &&
    typeof v.zoom === "string"
  );
}

function defaultStore(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadViews(project: string, storage: Store | null = defaultStore()): SavedView[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(keyFor(project));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isView) : [];
  } catch {
    return [];
  }
}

function write(project: string, views: SavedView[], storage: Store | null): void {
  if (!storage) return;
  try {
    storage.setItem(keyFor(project), JSON.stringify(views));
  } catch {
    // Storage full or blocked (private mode): the views last for this visit
    // only. Not worth interrupting the user for.
  }
}

/** Saves by name: a view with the same name is replaced where it stands, so
 * the list keeps its order. Returns the new list. */
export function saveView(
  project: string,
  views: SavedView[],
  view: SavedView,
  storage: Store | null = defaultStore(),
): SavedView[] {
  const index = views.findIndex((v) => v.name === view.name);
  const next = index === -1 ? [...views, view] : views.map((v, i) => (i === index ? view : v));
  write(project, next, storage);
  return next;
}

export function deleteView(
  project: string,
  views: SavedView[],
  name: string,
  storage: Store | null = defaultStore(),
): SavedView[] {
  const next = views.filter((v) => v.name !== name);
  write(project, next, storage);
  return next;
}

/** Whether two arrangements are the same, so the menu can say a view has
 * been changed since it was opened. Filters compare after the defaults are
 * filled in, so a view saved before a new filter existed still matches. */
export function sameConfig(a: ViewConfig, b: ViewConfig, defaults: FilterPanelState): boolean {
  const norm = (c: ViewConfig) =>
    JSON.stringify({
      groupBy: c.groupBy,
      sort: c.sort,
      zoom: c.zoom,
      filters: Object.fromEntries(
        Object.entries({ ...defaults, ...c.filters }).sort(([x], [y]) => x.localeCompare(y)),
      ),
    });
  return norm(a) === norm(b);
}
