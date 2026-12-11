import { useEffect, useRef, useState } from "react";

import { disciplineViewName, type DetectedDiscipline } from "../views/disciplines";
import type { SavedView } from "../views/savedViews";
import { describeFilters } from "../views/viewSummary";

interface Props {
  /** The views saved for this project, in the order they were made. */
  views: SavedView[];
  /** The view last opened, or null for the built-in default. */
  activeName: string | null;
  /** True when the arrangement on screen no longer matches that view. */
  modified: boolean;
  /** What the views are kept against: P6's Project ID, or the file name. */
  projectLabel: string;
  onApplyDefault: () => void;
  onApply: (view: SavedView) => void;
  onSave: (name: string) => void;
  onDelete: (name: string) => void;
  /** Worked out only while the menu is open - a full pass over every
   * activity and WBS name is not worth doing for a closed menu. */
  detectDisciplines: () => DetectedDiscipline[];
  onCreateDisciplineViews: (chosen: DetectedDiscipline[]) => void;
}

/**
 * Views, like layouts in P6: open a saved arrangement of the programme, or
 * save the one on screen under a name.
 *
 * Ported from the Gantt Viewer's Views panel, without its colouring section
 * (Rescheduler paints from the Select button). A menu rather than a panel:
 * here nothing in it has to stay open while the table is clicked.
 *
 * It sits in the panel heading, not the toolbar. The toolbar is full at the
 * widths people use, and a view is a different kind of control: it sets
 * all the toolbar's controls at once.
 */
export function ViewsMenu({
  views,
  activeName,
  modified,
  projectLabel,
  onApplyDefault,
  onApply,
  onSave,
  onDelete,
  detectDisciplines,
  onCreateDisciplineViews,
}: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  function save() {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (views.some((v) => v.name === trimmed) && !window.confirm(`Replace the view "${trimmed}"?`)) return;
    onSave(trimmed);
    setName("");
  }

  const label = activeName ?? "Default";

  return (
    <div className="views-menu" ref={box}>
      <button
        className="views-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Open or save a view"
        onClick={() => {
          setOpen((o) => !o);
          // Prefilled with the open view's name, so saving changes to it is
          // one click; a new name makes a new view.
          setName(activeName ?? "");
        }}
      >
        <span className="views-trigger-label">View:</span> {label}
        {modified && <span className="views-modified" title="Changed since this view was opened">*</span>}
        <span aria-hidden="true"> ▾</span>
      </button>

      {open && (
        <div className="views-pop" role="dialog" aria-label="Views">
          <div className="views-save">
            <input
              className="gv-input"
              placeholder="Save what is on screen as..."
              aria-label="View name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") save();
              }}
            />
            <button className="gv-button gv-button-primary" onClick={save} disabled={!name.trim()}>
              Save
            </button>
          </div>
          <p className="views-note">
            A view keeps grouping, sort, filters and zoom - not changes, colours or columns. Views are kept in this
            browser for {projectLabel}, so they are there for its next update too.
          </p>

          <ul className="views-list">
            <li>
              <button
                className={`views-item${activeName === null ? " is-active" : ""}`}
                onClick={() => {
                  onApplyDefault();
                  setOpen(false);
                }}
              >
                <span className="views-name">Default</span>
                <span className="views-what">WBS, incomplete activities</span>
              </button>
            </li>
            {views.map((view) => {
              const filters = describeFilters(view.filters as Record<string, unknown>);
              return (
                <li key={view.name}>
                  <button
                    className={`views-item${view.name === activeName ? " is-active" : ""}`}
                    onClick={() => {
                      onApply(view);
                      setOpen(false);
                    }}
                  >
                    <span className="views-name">{view.name}</span>
                    {/* The filters are shown because they are what hides
                        rows - the thing to know before opening a view. */}
                    <span className="views-what">
                      {view.groupBy.join(" → ")}
                      {filters && <span className="views-filters"> · {filters}</span>}
                    </span>
                  </button>
                  <button
                    className="views-delete"
                    aria-label={`Delete view ${view.name}`}
                    title="Delete this view"
                    onClick={() => {
                      if (window.confirm(`Delete the view "${view.name}"?`)) onDelete(view.name);
                    }}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>

          <DisciplineSuggestions
            detect={detectDisciplines}
            existing={new Set(views.map((v) => v.name))}
            onCreate={onCreateDisciplineViews}
          />
        </div>
      )}
    </div>
  );
}

/**
 * One view per discipline found in the programme, for the user to confirm.
 *
 * A suggestion, never made automatically: half of the detection reads
 * free-text WBS names (views/disciplines.ts), so now and then it proposes
 * something that is not a discipline. Folded until asked for: it is a
 * one-off setup step, not something to read every time the menu opens.
 */
function DisciplineSuggestions({
  detect,
  existing,
  onCreate,
}: {
  detect: () => DetectedDiscipline[];
  existing: Set<string>;
  onCreate: (chosen: DetectedDiscipline[]) => void;
}) {
  const [found, setFound] = useState<DetectedDiscipline[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  if (found === null) {
    return (
      <button
        className="gv-button gv-button-secondary views-suggest"
        onClick={() => {
          const list = detect();
          setFound(list);
          // A discipline that already has its view starts unticked, so
          // creating more does not rewrite the ones already there.
          setChosen(new Set(list.map(disciplineViewName).filter((n) => !existing.has(n))));
        }}
      >
        Suggest views by discipline
      </button>
    );
  }

  if (found.length === 0) {
    return (
      <p className="views-note">
        No disciplines found. They are read from an activity code named Discipline or Trade, or from discipline
        words in WBS names (Civil, Structural, MEP...).
      </p>
    );
  }

  const toggle = (key: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="views-disciplines">
      <p className="views-note">
        Found in this programme, from its activity codes and WBS names. Each one becomes a view that shows only that
        discipline. Check them before you create them.
      </p>
      <div className="views-discipline-list">
        {found.map((d) => {
          const key = disciplineViewName(d);
          return (
            <label key={key} className="views-discipline">
              <input type="checkbox" checked={chosen.has(key)} onChange={() => toggle(key)} />
              <span className="views-discipline-name">{d.name}</span>
              <span
                className={`views-source views-source-${d.source}`}
                title={d.source === "code" ? `From the "${d.codeType}" activity code` : "Found in WBS names"}
              >
                {d.source === "code" ? "code" : "wbs"}
              </span>
              <span className="views-count">{d.activityCount.toLocaleString()} acts</span>
              {existing.has(key) && <span className="views-count">exists</span>}
            </label>
          );
        })}
      </div>
      <div className="views-save">
        <button
          className="gv-button gv-button-primary"
          disabled={chosen.size === 0}
          onClick={() => {
            onCreate(found.filter((d) => chosen.has(disciplineViewName(d))));
            setFound(null);
          }}
        >
          Create {chosen.size} view{chosen.size === 1 ? "" : "s"}
        </button>
        <button className="gv-button gv-button-secondary" onClick={() => setFound(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
