import { useEffect, useRef, useState } from "react";
import { SORT_FIELDS, type SortKey } from "./table/sortKeys";

interface SortBuilderProps {
  keys: SortKey[];
  onChange: (next: SortKey[]) => void;
}

/** Prioritised sort builder (brief section 10) - the same interaction model
 * as GroupByBuilder deliberately: a trigger button showing current state,
 * a popover of toggleable entries, up/down reordering. Two controls that
 * both build an ordered list should not behave differently. */
export function SortBuilder({ keys, onChange }: SortBuilderProps) {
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

  function toggle(field: string) {
    const existing = keys.find((k) => k.field === field);
    // Unlike group-by, removing every sort key is valid - it means "keep the
    // grouping engine's own order", which is a real choice, so there is no
    // last-item guard here.
    if (existing) onChange(keys.filter((k) => k.field !== field));
    else onChange([...keys, { field, direction: "asc" }]);
  }

  function setDirection(field: string, direction: SortKey["direction"]) {
    onChange(keys.map((k) => (k.field === field ? { ...k, direction } : k)));
  }

  function move(field: string, delta: number) {
    const i = keys.findIndex((k) => k.field === field);
    const j = i + delta;
    if (i === -1 || j < 0 || j >= keys.length) return;
    const next = [...keys];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  }

  const summary =
    keys.length === 0
      ? "Grouping order"
      : keys.map((k) => `${k.field}${k.direction === "desc" ? " ↓" : " ↑"}`).join(", ");

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      {/* With no sort of its own the table keeps the grouping order, which
          is what anyone expects - so the button says just "Sort" and keeps
          the toolbar short. A sort the user chose is always spelled out. */}
      <button
        className="gv-button gv-button-secondary"
        title={`Sort: ${summary}`}
        onClick={() => setOpen((o) => !o)}
      >
        {keys.length === 0 ? "Sort" : `Sort: ${summary}`}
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
            padding: 8,
          }}
        >
          <div style={{ fontSize: 11, color: "var(--gv-text-secondary)", padding: "4px 8px 8px" }}>
            Sort groups and the activities in them, in priority order
          </div>
          {SORT_FIELDS.map((field) => {
            const index = keys.findIndex((k) => k.field === field);
            const key = index === -1 ? null : keys[index];
            return (
              <div
                key={field}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "6px 8px",
                  borderRadius: "var(--gv-radius-sm)",
                  background: key ? "var(--gv-page-bg)" : "transparent",
                }}
              >
                <input type="checkbox" checked={!!key} onChange={() => toggle(field)} />
                <span style={{ flex: 1, fontSize: 13, color: "var(--gv-text-primary)" }}>{field}</span>
                {key && (
                  <>
                    <span style={{ fontSize: 11, color: "var(--gv-text-muted)", width: 14, textAlign: "center" }}>{index + 1}</span>
                    <button
                      aria-label={`Toggle ${field} direction`}
                      onClick={() => setDirection(field, key.direction === "asc" ? "desc" : "asc")}
                      style={{
                        border: "1px solid var(--gv-border)",
                        background: "var(--gv-surface)",
                        borderRadius: 4,
                        cursor: "pointer",
                        fontSize: 11,
                        padding: "1px 6px",
                        color: "var(--gv-text-secondary)",
                      }}
                    >
                      {key.direction === "asc" ? "Asc" : "Desc"}
                    </button>
                    <button
                      aria-label={`Move ${field} up`}
                      disabled={index === 0}
                      onClick={() => move(field, -1)}
                      style={{ border: "none", background: "transparent", cursor: index === 0 ? "default" : "pointer", color: index === 0 ? "var(--gv-text-muted)" : "var(--gv-text-secondary)", fontSize: 12, padding: 2 }}
                    >
                      &#9650;
                    </button>
                    <button
                      aria-label={`Move ${field} down`}
                      disabled={index === keys.length - 1}
                      onClick={() => move(field, 1)}
                      style={{ border: "none", background: "transparent", cursor: index === keys.length - 1 ? "default" : "pointer", color: index === keys.length - 1 ? "var(--gv-text-muted)" : "var(--gv-text-secondary)", fontSize: 12, padding: 2 }}
                    >
                      &#9660;
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
