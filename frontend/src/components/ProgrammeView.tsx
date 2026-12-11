import { useEffect, useMemo, useRef, useState } from "react";

import { FilterPanel, type FilterPanelState } from "../FilterPanel";
import { GroupByBuilder } from "../GroupByBuilder";
import { SortBuilder } from "../SortBuilder";
import {
  COLOUR_PALETTE,
  assignColour,
  clearColour,
  loadColours,
  persistColours,
  type ColourMap,
} from "../activityColours";
import { toActivities, toWbsNodes } from "../adapt";
import { BUILT_IN_DIMENSION_NAMES, usefulBuiltInDimensions } from "../grouping/builtInDimensions";
import { buildGroupTree } from "../grouping/engine";
import type { Activity as ViewActivity, WbsNode } from "../grouping/types";
import { applyFilters, type FilterConfig } from "../table/filters";
import { ScheduleTable } from "../table/ScheduleTable";
import { EMPTY_SELECTION, type Selection } from "../table/selection";
import { buildComparator, buildGroupComparator, type SortKey } from "../table/sortKeys";
import { ZOOM_LEVELS } from "../table/zoomLevels";
import { SORT_FIELDS } from "../table/sortKeys";
import { detectDisciplines, disciplineViewName, type DetectedDiscipline } from "../views/disciplines";
import { deleteView, loadViews, sameConfig, saveView, type SavedView, type ViewConfig } from "../views/savedViews";
import { ViewsMenu } from "./ViewsMenu";
import type { Activity as Row, Baseline, Diff, PendingEdit, Programme } from "../types";

interface Props {
  programme: Programme;
  /** The rescheduled rows: the baseline with the change set applied. */
  rows: Row[];
  diff: Diff | null;
  /** An imported P6 baseline, measured against `rows`. */
  baseline?: Baseline | null;
  /** Changes asked for but not yet run; each draws a hollow bar. */
  unrunEdits: PendingEdit[];
  /**
   * What the change set is doing to these dates, for the printed sheet.
   *
   * A printed Gantt of a rescheduled programme that does not say so is a
   * schedule that looks real and is not - the paper outlives the screen it
   * was read on, and nothing on it would ever say otherwise.
   */
  changeNote: string | null;
  onSelect: (taskId: string) => void;
  onPush: (taskId: string, days: number) => void;
}

/** Everything above the grid: header, controls, the panel's own chrome. */
const CHROME_PX = 250;

/** Below this the grid is not usable; the page gives it at least this much. */
const MIN_GRID_PX = 240;

function available(): number {
  return Math.max(320, window.innerHeight - CHROME_PX);
}

const NO_FILTERS: FilterPanelState = {
  search: "",
  status: "incomplete",
  criticality: "",
  milestonesOnly: false,
  weeks: "",
  floatUnder: "",
  overdue: false,
  startFrom: "",
  startTo: "",
  finishFrom: "",
  finishTo: "",
  wbsIds: [],
  codes: {},
  activityIds: [],
};

/** What the programme opens with, and what the menu's Default puts back. */
const DEFAULT_VIEW: ViewConfig = { groupBy: ["WBS"], sort: [], filters: NO_FILTERS, zoom: "Months" };

/**
 * Selecting a branch has to mean the branch and everything under it.
 *
 * Activities hang from leaf nodes, so a bare "Detailed Design" would match
 * nothing at all. The filter module has no WBS tree knowledge by design, so
 * the expansion belongs to whoever owns the tree, which is here.
 */
function withDescendants(ids: string[], nodes: WbsNode[]): string[] {
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
  }
  const out = new Set<string>();
  const walk = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    for (const child of children.get(id) ?? []) walk(child);
  };
  ids.forEach(walk);
  return [...out];
}

/** The WBS as a list in tree order, with a depth, so it reads as a hierarchy. */
function wbsOptions(nodes: WbsNode[]) {
  const ids = new Set(nodes.map((n) => n.id));
  const childrenOf = new Map<string | null, WbsNode[]>();
  for (const node of nodes) {
    const key = node.parentId && ids.has(node.parentId) ? node.parentId : null;
    childrenOf.set(key, [...(childrenOf.get(key) ?? []), node]);
  }
  const out: Array<{ id: string; name: string; depth: number }> = [];
  const walk = (key: string | null, depth: number) => {
    for (const node of childrenOf.get(key) ?? []) {
      out.push({ id: node.id, name: node.name, depth });
      walk(node.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/**
 * The programme, as the viewer shows it.
 *
 * This is the orchestration the reference project does in its workspace -
 * turning panel state into a filter config, building the group tree, handing
 * both to the grid - with the parts that belong to a multi-user app left out.
 */
export function ProgrammeView({
  programme,
  rows,
  diff,
  baseline = null,
  unrunEdits,
  changeNote,
  onSelect,
  onPush,
}: Props) {
  const [filters, setFilters] = useState<FilterPanelState>(NO_FILTERS);
  const [sort, setSort] = useState<SortKey[]>([]);
  const [groupBy, setGroupBy] = useState<string[]>(["WBS"]);
  const [zoom, setZoom] = useState(DEFAULT_VIEW.zoom);

  // Saved views, kept against P6's Project ID so the next update of the same
  // project opens with them (views/savedViews.ts).
  const projectKey = programme.project_code || programme.name;
  const [views, setViews] = useState<SavedView[]>(() => loadViews(projectKey));
  const [activeView, setActiveView] = useState<string | null>(null);
  useEffect(() => {
    setViews(loadViews(projectKey));
    setActiveView(null);
  }, [projectKey]);
  const [printPreview, setPrintPreview] = useState(false);

  // Colour is an annotation on particular activities, so it is loaded from
  // and written back to its own storage key rather than living and dying
  // with this component - the same eight activities stay marked across a
  // reload and across next month's update of the same programme.
  const [colours, setColours] = useState<ColourMap>(() => loadColours());
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  const [selecting, setSelecting] = useState(false);

  function repaint(next: ColourMap) {
    setColours(next);
    persistColours(next);
  }

  // The grid fills the space actually left to it, measured, rather than the
  // window minus a guess at everything above it. The guess was fine until
  // something else took a share of the screen: with the limitations panel
  // open above the programme, the grid kept its old height, ran off the
  // bottom of a page that does not scroll, and the end of the programme
  // could not be reached at all.
  const gridBox = useRef<HTMLDivElement>(null);
  // The table's own controls (expand/collapse, export, columns) are drawn
  // into this slot so the whole toolbar is one row rather than two.
  const [outlineSlot, setOutlineSlot] = useState<HTMLDivElement | null>(null);
  const [columnsSlot, setColumnsSlot] = useState<HTMLDivElement | null>(null);
  const [exportSlot, setExportSlot] = useState<HTMLDivElement | null>(null);
  const [gridHeight, setGridHeight] = useState(available);
  useEffect(() => {
    const box = gridBox.current;
    if (!box || typeof ResizeObserver === "undefined") {
      const onResize = () => setGridHeight(available());
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }
    // The table draws a strip of its own above the grid, so what it is given
    // is the box less that strip - read off the table rather than assumed.
    const measure = () => {
      const table = box.firstElementChild as HTMLElement | null;
      setGridHeight((current) => {
        const strip = table ? Math.max(0, table.offsetHeight - current) : 0;
        const next = Math.max(MIN_GRID_PX, Math.floor(box.clientHeight - strip));
        return Math.abs(next - current) < 1 ? current : next;
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, []);

  const wbsNodes = useMemo(
    () => toWbsNodes(programme.wbs, baseline, programme.hours_per_day),
    [programme.wbs, baseline, programme.hours_per_day],
  );
  const all = useMemo(
    () => toActivities(programme, rows, diff, unrunEdits, baseline),
    [programme, rows, diff, unrunEdits, baseline],
  );

  const referenceDate = programme.data_date?.slice(0, 10) ?? "";

  const config: FilterConfig = useMemo(() => {
    const c: FilterConfig = {};
    if (filters.search.trim()) c.search = filters.search;
    if (filters.status === "incomplete") c.incompleteOnly = true;
    if (filters.status === "complete") c.completeOnly = true;
    if (filters.status === "notStarted") c.notStartedOnly = true;
    if (filters.status === "inProgress") c.inProgressOnly = true;
    if (filters.criticality === "critical") c.criticalOnly = true;
    if (filters.criticality === "nonCritical") c.nonCriticalOnly = true;
    if (filters.milestonesOnly) c.milestonesOnly = true;
    if (filters.overdue && referenceDate) c.overdueOf = referenceDate;

    const weeks = Number(filters.weeks);
    if (filters.weeks !== "" && Number.isFinite(weeks) && referenceDate) {
      c.finishingWithinWeeksOf = { referenceDate, weeks };
    }
    const floatDays = Number(filters.floatUnder);
    if (filters.floatUnder !== "" && Number.isFinite(floatDays)) {
      c.totalFloatUnderDays = floatDays;
    }
    if (filters.startFrom || filters.startTo) {
      c.startsBetween = {
        from: filters.startFrom || undefined,
        to: filters.startTo || undefined,
      };
    }
    if (filters.finishFrom || filters.finishTo) {
      c.finishesBetween = {
        from: filters.finishFrom || undefined,
        to: filters.finishTo || undefined,
      };
    }
    if (filters.wbsIds.length > 0) c.wbsIds = withDescendants(filters.wbsIds, wbsNodes);
    const codes = Object.fromEntries(Object.entries(filters.codes).filter(([, v]) => v.length > 0));
    if (Object.keys(codes).length > 0) c.codes = codes;
    return c;
  }, [filters, referenceDate, wbsNodes]);

  const shown = useMemo(() => applyFilters(all, config), [all, config]);
  // The file's own activity code types, then the derived dimensions. A
  // planner reaches for their own code structure before "group by status".
  // Plenty of files carry no codes at all, so the derived ones stay.
  const codeTypeNames = useMemo(() => {
    const names = new Set<string>();
    for (const a of all) for (const k of Object.keys(a.codes ?? {})) names.add(k);
    return [...names].sort();
  }, [all]);
  const codeOptions = useMemo(() => {
    const byType: Record<string, Set<string>> = {};
    for (const a of all) {
      for (const [type, value] of Object.entries(a.codes ?? {})) (byType[type] ??= new Set()).add(value);
    }
    return Object.fromEntries(Object.entries(byType).map(([t, v]) => [t, [...v].sort()]));
  }, [all]);
  const dimensions = useMemo(
    () => [...codeTypeNames, ...usefulBuiltInDimensions(all).filter((d) => !codeTypeNames.includes(d))],
    [all, codeTypeNames],
  );
  const current: ViewConfig = { groupBy, sort, filters, zoom };
  const activeConfig = activeView === null ? DEFAULT_VIEW : (views.find((v) => v.name === activeView) ?? null);
  const viewModified = activeConfig !== null && !sameConfig(current, activeConfig, NO_FILTERS);

  /**
   * Puts a view on screen. Anything the view names that this programme does
   * not have is left out rather than applied: a dimension this file lacks
   * would put every activity under "(none)", and a WBS id it lacks would
   * filter to nothing.
   */
  function applyView(view: ViewConfig, name: string | null) {
    const dims = new Set(["WBS", ...dimensions]);
    const grouping = view.groupBy.filter((d) => dims.has(d));
    setGroupBy(grouping.length > 0 ? grouping : ["WBS"]);
    setSort(view.sort.filter((k) => SORT_FIELDS.includes(k.field)));
    const known = new Set(wbsNodes.map((n) => n.id));
    const next = { ...NO_FILTERS, ...view.filters };
    setFilters({ ...next, wbsIds: next.wbsIds.filter((id) => known.has(id)) });
    setZoom(view.zoom in ZOOM_LEVELS ? view.zoom : DEFAULT_VIEW.zoom);
    setActiveView(name);
  }

  function saveCurrentView(name: string) {
    setViews((list) => saveView(projectKey, list, { name, ...current, filters: { ...filters } }));
    setActiveView(name);
  }

  /** Each chosen discipline becomes a view that filters to it, grouped by WBS
   * so the structure inside the discipline is what shows. */
  function createDisciplineViews(chosen: DetectedDiscipline[]) {
    setViews((list) =>
      chosen.reduce(
        (acc, d) =>
          saveView(projectKey, acc, {
            name: disciplineViewName(d),
            groupBy: ["WBS"],
            sort: [{ field: "Start date", direction: "asc" }],
            filters: { ...NO_FILTERS, codes: d.filters.codes, wbsIds: d.filters.wbsIds },
            zoom: "Months",
          }),
        list,
      ),
    );
  }

  const groups = useMemo(
    () => buildGroupTree(shown, wbsNodes, groupBy, BUILT_IN_DIMENSION_NAMES),
    [shown, wbsNodes, groupBy],
  );

  const activeCount = useMemo(
    () =>
      Object.entries(filters).filter(([key, value]) => {
        if (key === "wbsIds" || key === "activityIds") return (value as string[]).length > 0;
        if (key === "codes") return Object.keys(value as object).length > 0;
        return value !== NO_FILTERS[key as keyof FilterPanelState];
      }).length,
    [filters],
  );

  const byCode = useMemo(
    () => new Map(rows.map((r) => [r.task_code, r.task_id])),
    [rows],
  );

  /**
   * Repeated at the top and foot of every printed page.
   *
   * Everything here is what the sheet cannot be read without: which
   * programme, as of when, how it was grouped and sorted, how much of it is
   * shown - and whether these dates are the imported ones or a proposal.
   */
  const printHeader = (
    <div className="print-head">
      <strong>{programme.name}</strong>
      <span>
        {programme.data_date
          ? `Data date ${programme.data_date.slice(0, 10)}`
          : "No data date in file"}
        {baseline && ` · Baseline ${baseline.name}`}
        {groupBy.length > 0 && ` · Grouped by ${groupBy.join(" → ")}`}
        {sort.length > 0 &&
          ` · Sorted by ${sort.map((k) => `${k.field} ${k.direction}`).join(", ")}`}
        {` · Showing ${shown.length} of ${all.length} activities`}
        {activeCount > 0 &&
          ` (${activeCount} filter${activeCount === 1 ? "" : "s"} applied)`}
      </span>
      {changeNote && <span className="print-change">{changeNote}</span>}
    </div>
  );

  const printFooter = (
    <div className="print-head">
      <span>
        {changeNote ?? "Dates as imported"} · Printed{" "}
        {new Date().toISOString().slice(0, 10)}
      </span>
    </div>
  );

  return (
    <section className="panel activities">
      <header className="panel-head">
        <div className="panel-title">
          <h2>Programme</h2>
          <ViewsMenu
            views={views}
            activeName={activeView}
            modified={viewModified}
            projectLabel={programme.project_code ? `project ${programme.project_code}` : programme.name}
            onApplyDefault={() => applyView(DEFAULT_VIEW, null)}
            onApply={(view) => applyView(view, view.name)}
            onSave={saveCurrentView}
            onDelete={(name) => {
              setViews((list) => deleteView(projectKey, list, name));
              if (activeView === name) setActiveView(null);
            }}
            detectDisciplines={() => detectDisciplines(all, wbsNodes)}
            onCreateDisciplineViews={createDisciplineViews}
          />
        </div>
        <span className="muted">
          {shown.length} of {all.length}
        </span>
      </header>

      {/* Grouped by what each control does, and each group has its own
          colour: what rows show (blue), how the outline is folded (grey),
          how the table and Gantt look (violet), and what leaves the app
          (green). A planner finds a control by its group first. */}
      <div className="view-controls">
        <div className="tb-group tb-data" role="group" aria-label="Rows">
        <FilterPanel
          filters={filters}
          activeCount={activeCount}
          wbsOptions={wbsOptions(wbsNodes)}
          codeOptions={codeOptions}
          onChange={setFilters}
          onClear={() => setFilters({ ...NO_FILTERS, status: "" })}
        />
        <SortBuilder keys={sort} onChange={setSort} />

        {/* A dropdown could only ever pick one dimension. The engine has
            taken an ordered subset since Phase 2, and a planner asking for
            "stage, then discipline, then WBS" was the point of it. */}
        <GroupByBuilder
          available={["WBS", ...dimensions]}
          selected={groupBy}
          onChange={setGroupBy}
        />
        </div>

        <div className="tb-group tb-outline" role="group" aria-label="Outline" ref={setOutlineSlot} />

        {/* The paint colours open under Select rather than in the row, so
            starting a selection does not rewrap the toolbar and push the
            table down under the user's pointer. */}
        <div className="tb-select-wrap">
        <button
          className="gv-button gv-button-secondary tb-select"
          aria-pressed={selecting}
          onClick={() => {
            setSelecting((on) => {
              // Leaving selection mode drops the set rather than keeping it
              // invisible: a hidden selection that a later paint acts on is
              // the surprising thing to build.
              if (on) setSelection(EMPTY_SELECTION);
              return !on;
            });
          }}
        >
          {selecting ? `Selecting (${selection.size})` : "Select"}
        </button>

        {selecting && (
          <div className="field tb-paint" role="group" aria-label="Paint selected activities">
            <span>Paint</span>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {COLOUR_PALETTE.map((entry) => (
                <button
                  key={entry.id}
                  title={entry.label}
                  aria-label={`Paint ${entry.label}`}
                  disabled={selection.size === 0}
                  onClick={() => repaint(assignColour(selection, entry.id, colours))}
                  style={{
                    width: 18,
                    height: 18,
                    padding: 0,
                    borderRadius: "50%",
                    border: "1px solid var(--gv-border)",
                    background: entry.hex,
                    cursor: selection.size === 0 ? "default" : "pointer",
                    opacity: selection.size === 0 ? 0.4 : 1,
                  }}
                />
              ))}
              <button
                className="gv-button gv-button-secondary"
                disabled={selection.size === 0}
                onClick={() => repaint(clearColour(selection, colours))}
              >
                Clear
              </button>
            </div>
          </div>
        )}
        </div>

        <span className="tb-spacer" aria-hidden="true" />

        <div className="tb-group tb-view" role="group" aria-label="View">
          <div ref={setColumnsSlot} style={{ display: "contents" }} />
          <label className="field" title="Timescale zoom">
            <select className="gv-select" aria-label="Zoom" value={zoom} onChange={(e) => setZoom(e.target.value)}>
              {Object.keys(ZOOM_LEVELS).map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="tb-group tb-output" role="group" aria-label="Output">
          <div ref={setExportSlot} style={{ display: "contents" }} />
          <button className="gv-button gv-button-secondary" onClick={() => window.print()}>
            Print
          </button>
          <button className="gv-button gv-button-secondary" onClick={() => setPrintPreview(true)}>
            Preview
          </button>
        </div>
      </div>

      <div className="grid-box" ref={gridBox}>
      <ScheduleTable
        toolbarSlots={{ outline: outlineSlot, columns: columnsSlot, export: exportSlot }}
        // Remounted when a baseline loads or goes, so its columns appear
        // without being dug out of the Columns menu.
        key={baseline ? `baseline:${baseline.name}` : "no-baseline"}
        printHeader={printHeader}
        printFooter={printFooter}
        printPreview={printPreview}
        onExitPrintPreview={() => setPrintPreview(false)}
        groups={groups}
        activities={shown}
        dataDate={programme.data_date}
        zoomLevel={zoom}
        sortActivities={sort.length ? buildComparator(sort) : undefined}
        sortGroups={sort.length ? buildGroupComparator(sort) : undefined}
        showBaselineColumns={!!diff || !!baseline}
        colours={colours}
        selection={selection}
        onSelectionChange={setSelection}
        selectionEnabled={selecting}
        heightPx={gridHeight}
        exportTitle={programme.name}
        onActivityClick={(a: ViewActivity) => {
          const id = byCode.get(a.activityId);
          if (id) onSelect(id);
        }}
        // The chart speaks in activity codes; everything else here speaks in
        // task ids, which is what the API keys on.
        onPush={(activityId, days) => {
          const id = byCode.get(activityId);
          if (id) onPush(id, days);
        }}
      />
      </div>
    </section>
  );
}
