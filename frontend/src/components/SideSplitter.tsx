import { useEffect, useRef } from "react";

import { DEFAULT_SIDE_PX, clampSide } from "../sideWidth";

interface Props {
  width: number;
  onChange: (px: number) => void;
}

/**
 * The handle between the programme and the side column.
 *
 * Drag it to make the side column wider or narrower; drag it most of the way
 * right and the column folds away. Double-click puts it back to its usual
 * width, and the arrow folds or unfolds it in one click. Arrow keys move it
 * too, so it can be used without a mouse.
 */
export function SideSplitter({ width, onChange }: Props) {
  const dragging = useRef<{ startX: number; startWidth: number } | null>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    function move(e: MouseEvent) {
      const d = dragging.current;
      if (!d) return;
      // The side column is on the right, so dragging left widens it.
      change.current(clampSide(d.startWidth + (d.startX - e.clientX), window.innerWidth));
    }
    function up() {
      if (!dragging.current) return;
      dragging.current = null;
      document.body.classList.remove("resizing-side");
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, []);

  const folded = width === 0;

  return (
    <div
      className={`side-splitter ${folded ? "folded" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the side panel"
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize the side panel. Double-click to reset."
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        e.preventDefault();
        dragging.current = { startX: e.clientX, startWidth: folded ? 0 : width };
        document.body.classList.add("resizing-side");
      }}
      onDoubleClick={() => onChange(DEFAULT_SIDE_PX)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") onChange(clampSide((folded ? 0 : width) + 40, window.innerWidth));
        if (e.key === "ArrowRight") onChange(clampSide(width - 40, window.innerWidth));
      }}
    >
      <button
        className="side-splitter-toggle"
        aria-label={folded ? "Show the side panel" : "Hide the side panel"}
        title={folded ? "Show the side panel" : "Hide the side panel"}
        onClick={() => onChange(folded ? DEFAULT_SIDE_PX : 0)}
      >
        {folded ? "‹" : "›"}
      </button>
    </div>
  );
}
