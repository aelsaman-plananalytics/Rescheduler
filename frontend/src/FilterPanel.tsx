import { useEffect, useRef, useState } from "react";

/** Mirrors App.tsx's FilterUiState - raw input values, translated into a
 * FilterConfig only at filtering time. Declared there and passed in rather
 * than owned here, so the quick-filter presets and this panel are editing
 * one piece of state, not two that have to be kept in step. */
export interface FilterPanelState {
  search: string;
  status: "" | "incomplete" | "complete" | "notStarted" | "inProgress";
  criticality: "" | "critical" | "nonCritical";
  milestonesOnly: boolean;
  weeks: string;
  floatUnder: string;
  overdue: boolean;
  startFrom: string;
  startTo: string;
  finishFrom: string;
  finishTo: string;
  /** Selected WBS node ids. Multi-select rather than a single value: a user
   * reviewing "Drainage and Structures" shouldn't have to filter twice. */
  wbsIds: string[];
  /** { "Discipline": ["Civil"] } - values within a type OR, types AND. */
  codes: Record<string, string[]>;
  /** Hand-picked Activity IDs - set from the ticks in the Views panel
   * ("Show only ticked"), not from this panel. Empty = no constraint. */
  activityIds: string[];
}

/** One selectable WBS node, pre-flattened with an indent depth by the
 * caller. The panel deliberately receives a flat list rather than the WBS
 * tree: it has no business walking parent pointers (architecture.md's
 * separation rule), it just needs labels to show and ids to report. */
export interface WbsFilterOption {
  id: string;
  name: string;
  depth: number;
}

interface FilterPanelProps {
  filters: FilterPanelState;
  activeCount: number;
  wbsOptions: WbsFilterOption[];
  /** { "Discipline": ["Civil", "MEP", ...] } - every code type present on
   * the loaded activities, with the values actually in use. */
  codeOptions: Record<string, string[]>;
  onChange: (next: FilterPanelState) => void;
  onClear: () => void;
}

function Label({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 11, color: "var(--gv-text-secondary)", marginBottom: 4 }}>{children}</div>;
}

function Row({ children }: { children: React.ReactNode }) {
  return <div style={{ marginBottom: 12 }}>{children}</div>;
}

/** The full filter set (brief section 16) in a popover rather than inline:
 * eleven criteria laid out across the toolbar would crowd out the schedule,
 * which is the thing actually being read. The trigger carries an active
 * count so a filtered view is never silently filtered. */
export function FilterPanel({ filters, activeCount, wbsOptions, codeOptions, onChange, onClear }: FilterPanelProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  const set = <K extends keyof FilterPanelState>(key: K, value: FilterPanelState[K]) =>
    onChange({ ...filters, [key]: value });

  const toggleWbs = (id: string) =>
    set("wbsIds", filters.wbsIds.includes(id) ? filters.wbsIds.filter((x) => x !== id) : [...filters.wbsIds, id]);

  const toggleCode = (type: string, value: string) => {
    const current = filters.codes[type] ?? [];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    const codes = { ...filters.codes };
    // Drop the key entirely when nothing is selected, rather than leaving an
    // empty array behind - an empty array reads as "no constraint" to
    // filters.ts either way, but this keeps the active-filter count honest.
    if (next.length === 0) delete codes[type];
    else codes[type] = next;
    set("codes", codes);
  };

  /** Shared scroll container for the two list filters - a real schedule can
   * have hundreds of WBS nodes, so these have to be bounded rather than
   * growing the popover past the viewport. */
  const listStyle: React.CSSProperties = {
    maxHeight: 132,
    overflowY: "auto",
    border: "1px solid var(--gv-border)",
    borderRadius: "var(--gv-radius-sm)",
    padding: 4,
  };

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <button className="gv-button gv-button-secondary" onClick={() => setOpen((o) => !o)}>
        Filters{activeCount > 0 ? ` (${activeCount})` : ""}
      </button>
      {open && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            left: 0,
            zIndex: 20,
            width: 300,
            background: "var(--gv-surface)",
            border: "1px solid var(--gv-border)",
            borderRadius: "var(--gv-radius-md)",
            boxShadow: "0 4px 16px rgba(16, 24, 40, 0.12)",
            padding: 12,
            // The WBS and code lists make this panel tall on a real file -
            // bounded to the viewport so the Clear button stays reachable
            // rather than being pushed off-screen.
            maxHeight: "70vh",
            overflowY: "auto",
          }}
        >
          <Row>
            <Label>Status</Label>
            <select
              className="gv-select"
              style={{ width: "100%" }}
              value={filters.status}
              onChange={(e) => set("status", e.target.value as FilterPanelState["status"])}
            >
              <option value="">Any status</option>
              <option value="incomplete">Incomplete (not finished)</option>
              <option value="notStarted">Not started</option>
              <option value="inProgress">In progress</option>
              <option value="complete">Complete</option>
            </select>
          </Row>

          <Row>
            <Label>Criticality</Label>
            <select
              className="gv-select"
              style={{ width: "100%" }}
              value={filters.criticality}
              onChange={(e) => set("criticality", e.target.value as FilterPanelState["criticality"])}
            >
              <option value="">Any float</option>
              <option value="critical">Critical (float &le; 0)</option>
              <option value="nonCritical">Non-critical</option>
            </select>
          </Row>

          <Row>
            <div style={{ display: "flex", gap: 12 }}>
              <div style={{ flex: 1 }}>
                <Label>Finishing within (weeks)</Label>
                <input
                  className="gv-input"
                  type="number"
                  min={0}
                  style={{ width: "100%" }}
                  value={filters.weeks}
                  onChange={(e) => set("weeks", e.target.value)}
                />
              </div>
              <div style={{ flex: 1 }}>
                <Label>Float under (days)</Label>
                <input
                  className="gv-input"
                  type="number"
                  min={0}
                  style={{ width: "100%" }}
                  value={filters.floatUnder}
                  onChange={(e) => set("floatUnder", e.target.value)}
                />
              </div>
            </div>
          </Row>

          <Row>
            <Label>Start date between</Label>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="gv-input" type="date" style={{ flex: 1 }} value={filters.startFrom} onChange={(e) => set("startFrom", e.target.value)} />
              <input className="gv-input" type="date" style={{ flex: 1 }} value={filters.startTo} onChange={(e) => set("startTo", e.target.value)} />
            </div>
          </Row>

          <Row>
            <Label>Finish date between</Label>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="gv-input" type="date" style={{ flex: 1 }} value={filters.finishFrom} onChange={(e) => set("finishFrom", e.target.value)} />
              <input className="gv-input" type="date" style={{ flex: 1 }} value={filters.finishTo} onChange={(e) => set("finishTo", e.target.value)} />
            </div>
          </Row>

          {wbsOptions.length > 0 && (
            <Row>
              <Label>
                WBS{filters.wbsIds.length > 0 ? ` (${filters.wbsIds.length} selected)` : ""}
              </Label>
              <div style={listStyle}>
                {wbsOptions.map((node) => (
                  <label
                    key={node.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "3px 4px",
                      fontSize: 12,
                      color: "var(--gv-text-primary)",
                      paddingLeft: 4 + node.depth * 12,
                    }}
                  >
                    <input type="checkbox" checked={filters.wbsIds.includes(node.id)} onChange={() => toggleWbs(node.id)} />
                    {node.name}
                  </label>
                ))}
              </div>
            </Row>
          )}

          {Object.entries(codeOptions).map(([type, values]) => (
            <Row key={type}>
              <Label>
                {type}
                {(filters.codes[type]?.length ?? 0) > 0 ? ` (${filters.codes[type].length} selected)` : ""}
              </Label>
              <div style={listStyle}>
                {values.map((value) => (
                  <label
                    key={value}
                    style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 4px", fontSize: 12, color: "var(--gv-text-primary)" }}
                  >
                    <input
                      type="checkbox"
                      checked={(filters.codes[type] ?? []).includes(value)}
                      onChange={() => toggleCode(type, value)}
                    />
                    {value}
                  </label>
                ))}
              </div>
            </Row>
          ))}

          <Row>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--gv-text-primary)" }}>
              <input type="checkbox" checked={filters.milestonesOnly} onChange={(e) => set("milestonesOnly", e.target.checked)} />
              Milestones only
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--gv-text-primary)", marginTop: 6 }}>
              <input type="checkbox" checked={filters.overdue} onChange={(e) => set("overdue", e.target.checked)} />
              Overdue (late and unfinished)
            </label>
          </Row>

          {(filters.activityIds?.length ?? 0) > 0 && (
            <Row>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--gv-text-primary)" }}>
                <span style={{ flex: 1 }}>
                  Only {filters.activityIds.length.toLocaleString()} picked{" "}
                  {filters.activityIds.length === 1 ? "activity" : "activities"} (ticked in Views)
                </span>
                <button className="gv-button gv-button-secondary" onClick={() => set("activityIds", [])}>
                  Remove
                </button>
              </div>
            </Row>
          )}

          <button className="gv-button gv-button-secondary" style={{ width: "100%" }} onClick={onClear} disabled={activeCount === 0}>
            Clear all filters
          </button>
        </div>
      )}
    </div>
  );
}
