import { useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

/**
 * Puts the report print layout on while the browser prints. Every report
 * screen calls it: the critical force report did not, so its print kept the
 * screen layout and was clipped to one screen of the report.
 *
 * The print layout hangs off a class on `<html>` rather than living inside
 * `@media print`, for the reason viewer.css gives about the Gantt sheet:
 * print-only styles cannot be looked at, and a print that clipped a report
 * to one screen went unnoticed until someone printed one and read it. With
 * a class it can be switched on in the browser and inspected.
 *
 * There is deliberately no preview mode. The screen *is* the document, and
 * now that it scrolls, reading it there is the preview; what a preview mode
 * could add is pagination, which only the browser's own print dialog can
 * actually show.
 */
export function useReportPrinting(): void {
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    // flushSync, because the class has to be on <html> before the browser
    // paginates; a passive update lands a frame too late, which is how the
    // Gantt shipped a blank sheet twice.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => flushSync(() => setPrinting(false));
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("gv-report-printing", printing);
    return () => root.classList.remove("gv-report-printing");
  }, [printing]);
}
