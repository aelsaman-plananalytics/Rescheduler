import type { Baseline, Diff, PendingEdit, PendingLink, Programme } from "./types";
import { addDays } from "./format";

/** Vite proxies /api to the backend in development (see vite.config.ts). */
const BASE = "/api";

export class ApiError extends Error {}

async function unwrap<T>(response: Response): Promise<T> {
  if (response.ok) return (await response.json()) as T;
  let detail = `${response.status} ${response.statusText}`;
  try {
    const body = await response.json();
    if (body?.detail) detail = typeof body.detail === "string" ? body.detail : detail;
  } catch {
    // A non-JSON error body is not worth a second failure; the status stands.
  }
  throw new ApiError(detail);
}

export async function importProgramme(file: File): Promise<Programme> {
  const form = new FormData();
  form.append("file", file);
  return unwrap<Programme>(
    await fetch(`${BASE}/programmes`, { method: "POST", body: form }),
  );
}

/** Attach a P6 baseline export to a loaded programme, replacing any before it. */
export async function importBaseline(programmeId: string, file: File): Promise<Baseline> {
  const form = new FormData();
  form.append("file", file);
  return unwrap<Baseline>(
    await fetch(`${BASE}/programmes/${programmeId}/baseline`, { method: "POST", body: form }),
  );
}

export async function removeBaseline(programmeId: string): Promise<void> {
  const response = await fetch(`${BASE}/programmes/${programmeId}/baseline`, {
    method: "DELETE",
  });
  if (!response.ok) await unwrap<never>(response);
}

export function toInstant(day: string, anchor: "start" | "finish"): string {
  return anchor === "finish" ? `${addDays(day, 1)}T00:00:00` : `${day}T00:00:00`;
}

/**
 * The whole change set, every time.
 *
 * The server applies it to the baseline in one pass, so this is a statement of
 * what is proposed rather than an instruction to add to what went before. That
 * also means removing a change needs no separate call.
 */
export async function applyChanges(
  programmeId: string,
  edits: PendingEdit[],
  links: PendingLink[],
): Promise<Diff> {
  return unwrap<Diff>(
    await fetch(`${BASE}/programmes/${programmeId}/changes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        edits: edits.map((e) => ({
          task_id: e.task_id,
          // The user picked a day; the backend resolves it to a working
          // instant on the activity's own calendar.
          to: e.to ? toInstant(e.to, e.anchor) : null,
          anchor: e.anchor,
          constraint: e.hard
            ? e.anchor === "start"
              ? "CS_MANDSTART"
              : "CS_MANDFIN"
            : null,
          duration_hours: e.durationHours,
        })),
        links: links.map((l) => ({
          pred_task_id: l.pred_task_id,
          task_id: l.task_id,
          action: l.action,
          pred_type: l.pred_type,
          lag_hr_cnt: l.lag_hr_cnt,
        })),
      }),
    }),
  );
}
