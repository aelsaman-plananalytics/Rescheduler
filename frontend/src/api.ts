import type {
  Baseline,
  CriticalForce,
  CriticalForceJob,
  Diff,
  PendingEdit,
  PendingLink,
  Programme,
} from "./types";
import { constraintSide, isDated } from "./constraints";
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

export interface ForceWatch {
  /** Told the job's id as soon as the server has started it. */
  onStart?: (jobId: string) => void;
  /** Told how many activities have been tested, out of how many. */
  onProgress?: (done: number, total: number) => void;
  /** Asked between checks; true stops watching (cancelling is separate). */
  isStopped?: () => boolean;
}

/**
 * Zero each activity on the driving paths into a milestone, one at a time.
 *
 * On a big programme that takes minutes, so the server runs it in the
 * background and this asks how it is going until it is done. Resolves to
 * null if it was stopped or cancelled rather than finished.
 */
export async function runCriticalForce(
  programmeId: string,
  milestoneId: string,
  watch: ForceWatch = {},
  everyMs = 400,
): Promise<CriticalForce | null> {
  let job = await unwrap<CriticalForceJob>(
    await fetch(`${BASE}/programmes/${programmeId}/critical-force/${milestoneId}`, {
      method: "POST",
    }),
  );
  watch.onStart?.(job.id);
  while (job.status === "running") {
    watch.onProgress?.(job.done, job.total);
    await new Promise((resolve) => setTimeout(resolve, everyMs));
    if (watch.isStopped?.()) return null;
    job = await unwrap<CriticalForceJob>(await fetch(`${BASE}/critical-force/jobs/${job.id}`));
  }
  if (job.status === "done" && job.result) return job.result;
  if (job.status === "cancelled") return null;
  throw new ApiError(job.error ?? "Critical force could not be run.");
}

/** Stop a run. The server stops it before its next test. */
export async function cancelCriticalForce(jobId: string): Promise<void> {
  const response = await fetch(`${BASE}/critical-force/jobs/${jobId}`, { method: "DELETE" });
  if (!response.ok) await unwrap<never>(response);
}

/* Attach a P6 baseline export to a loaded programme, replacing any before it. */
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
          // instant on the activity's own calendar. As late as possible has
          // no date to send.
          to: e.to && (e.constraint === null || isDated(e.constraint)) ? toInstant(e.to, e.anchor) : null,
          anchor: e.anchor,
          // Null is a real answer: no constraint, so the backend lets the
          // reschedule put the activity back, as P6 would.
          constraint: e.constraint,
          constraint2: e.constraint2 ?? null,
          to2:
            e.constraint2 && e.constraint2 !== "CS_NONE" && e.to2
              ? toInstant(e.to2, constraintSide(e.constraint2) ?? "start")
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
