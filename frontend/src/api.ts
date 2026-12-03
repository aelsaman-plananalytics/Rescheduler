import type { Diff, Programme } from "./types";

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

export async function moveActivity(
  programmeId: string,
  taskId: string,
  day: string,
  anchor: "start" | "finish",
  constraint: string | null,
): Promise<Diff> {
  return unwrap<Diff>(
    await fetch(`${BASE}/programmes/${programmeId}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The user picked a day; the backend resolves it to a working instant on
      // the activity's own calendar.
      body: JSON.stringify({
        task_id: taskId,
        to: `${day}T00:00:00`,
        anchor,
        constraint,
      }),
    }),
  );
}
