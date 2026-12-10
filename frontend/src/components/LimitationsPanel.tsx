import { useState } from "react";

import type { Limitation } from "../types";

interface Props {
  limitations: Limitation[];
}

/**
 * Shown before the dates are read, not after.
 *
 * A schedule this tool gets wrong looks exactly like one it gets right, so
 * the only protection a planner has is being told up front which parts of
 * their programme fall outside what has been proved.
 */
export function LimitationsPanel({ limitations }: Props) {
  const wrong = limitations.filter((l) => l.severity === "unsupported");
  const unproven = limitations.filter((l) => l.severity === "unverified");
  // Something that will be scheduled wrong is open from the start. Things
  // only not yet checked against P6 start folded to their one-line heading:
  // still on screen before any date is read, without taking a third of it
  // from the programme.
  const [open, setOpen] = useState(wrong.length > 0);
  if (limitations.length === 0) return null;

  return (
    <section className={`limitations ${wrong.length ? "blocking" : ""}`}>
      <button className="limitations-head" onClick={() => setOpen(!open)}>
        <strong>
          {wrong.length > 0
            ? `${wrong.length} thing${wrong.length === 1 ? "" : "s"} in this programme will be scheduled wrong`
            : `${unproven.length} thing${unproven.length === 1 ? "" : "s"} here have not been checked against P6`}
        </strong>
        <span className="muted">{open ? "Hide" : "Show"}</span>
      </button>

      {open && (
        <div className="limitations-body">
          {wrong.length > 0 && (
            <ul>
              {wrong.map((l) => (
                <li key={l.code} className="bad">
                  {l.message}
                </li>
              ))}
            </ul>
          )}
          {unproven.length > 0 && (
            <>
              <p className="muted small">
                Implemented, but no programme using them has been compared
                against P6 yet. Most likely right; not proven.
              </p>
              <ul>
                {unproven.map((l) => (
                  <li key={l.code}>{l.message}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
