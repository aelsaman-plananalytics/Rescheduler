import { useEffect, useRef, useState } from "react";

interface GroupByBuilderProps {
  /** WBS plus every real activity code type name found on the current
   * dataset - not a fixed list, so a file with one code type or five
   * behaves the same way, and "undefined" never appears (development-
   * phases.md's acceptance-test presets hardcoded up to 3 - a real user
   * needs any subset, in any order, of whatever the file actually has). */
  available: string[];
  /** Ordered subset of `available` driving buildGroupTree's groupBy - the
   * engine already accepts any subset/order (Phase 2), so this component
   * only ever needs to produce that array, nothing downstream changes. */
  selected: string[];
  onChange: (next: string[]) => void;
}

/** Popover replacing the fixed preset dropdown. A button showing the
 * current grouping as a live summary (so the state is visible without
 * opening anything) opens a panel of checkboxes; a selected dimension
 * gets up/down buttons to reorder it among the other selected ones.
 * Up/down rather than drag-and-drop - simpler to build and verify
 * correctly, no new dependency, and reordering 2-4 items rarely benefits
 * from drag anyway. */
export function GroupByBuilder({ available, selected, onChange }: GroupByBuilderProps) {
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

  function toggle(dim: string) {
    if (selected.includes(dim)) {
      // Never let the last dimension be removed - buildGroupTree treats an
      // empty groupBy as "every activity has no path", dropping everything
      // silently rather than showing a flat ungrouped list, and building
      // real flat-list support isn't what was asked for here.
      if (selected.length === 1) return;
      onChange(selected.filter((d) => d !== dim));
    } else {
      onChange([...selected, dim]);
    }
  }

  function move(dim: string, delta: number) {
    const i = selected.indexOf(dim);
    const j = i + delta;
    if (j < 0 || j >= selected.length) return;
    const next = [...selected];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  }

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <button className="gv-button gv-button-secondary" onClick={() => setOpen((o) => !o)}>
        Group by: {selected.join(" → ")}
      </button>
      {open && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            left: 0,
            zIndex: 20,
            width: 260,
            background: "var(--gv-surface)",
            border: "1px solid var(--gv-border)",
            borderRadius: "var(--gv-radius-md)",
            boxShadow: "0 4px 16px rgba(16, 24, 40, 0.12)",
            padding: 8,
          }}
        >
          <div style={{ fontSize: 11, color: "var(--gv-text-secondary)", padding: "4px 8px 8px" }}>
            Select dimensions, in order
          </div>
          {available.map((dim) => {
            const index = selected.indexOf(dim);
            const isSelected = index !== -1;
            return (
              <div
                key={dim}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "6px 8px",
                  borderRadius: "var(--gv-radius-sm)",
                  background: isSelected ? "var(--gv-page-bg)" : "transparent",
                }}
              >
                <input
                  type="checkbox"
                  aria-label={dim}
                  checked={isSelected}
                  onChange={() => toggle(dim)}
                  disabled={isSelected && selected.length === 1}
                />
                <span style={{ flex: 1, fontSize: 13, color: "var(--gv-text-primary)" }}>{dim}</span>
                {isSelected && (
                  <>
                    <span style={{ fontSize: 11, color: "var(--gv-text-muted)", width: 14, textAlign: "center" }}>{index + 1}</span>
                    <button
                      aria-label={`Move ${dim} up`}
                      disabled={index === 0}
                      onClick={() => move(dim, -1)}
                      style={{ border: "none", background: "transparent", cursor: index === 0 ? "default" : "pointer", color: index === 0 ? "var(--gv-text-muted)" : "var(--gv-text-secondary)", fontSize: 12, padding: 2 }}
                    >
                      &#9650;
                    </button>
                    <button
                      aria-label={`Move ${dim} down`}
                      disabled={index === selected.length - 1}
                      onClick={() => move(dim, 1)}
                      style={{ border: "none", background: "transparent", cursor: index === selected.length - 1 ? "default" : "pointer", color: index === selected.length - 1 ? "var(--gv-text-muted)" : "var(--gv-text-secondary)", fontSize: 12, padding: 2 }}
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
