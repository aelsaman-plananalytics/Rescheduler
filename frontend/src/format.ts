/** Display helpers. Nothing here calculates schedule values - it only renders them. */

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export function formatDate(iso: string | null): string {
  if (!iso) return "-";
  return DATE.format(new Date(iso));
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return "-";
  const at = new Date(iso);
  const time = at.toTimeString().slice(0, 5);
  return `${DATE.format(at)} ${time}`;
}

/** The value for a date input, which wants YYYY-MM-DD in local time. */
export function toInputDate(iso: string | null): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

/**
 * Float and slip are stored in working hours, which is how P6 stores them, but
 * a planner reads days. Both are shown: the day figure to think in, the hour
 * figure because it is the exact one.
 */
export function formatDays(hours: number | null, hoursPerDay: number): string {
  if (hours === null || hours === undefined) return "-";
  if (hours === 0) return "0d";
  const days = hours / (hoursPerDay || 8);
  const rounded = Math.round(days * 100) / 100;
  return `${rounded > 0 ? "" : ""}${rounded}d`;
}

/** A variance in days with P6's sign: negative is behind the baseline. */
export function formatVariance(hours: number | null, hoursPerDay: number): string {
  if (hours === null || hours === undefined) return "-";
  const days = Math.round((hours / (hoursPerDay || 8)) * 10) / 10;
  if (days === 0) return "0d";
  return days > 0 ? `+${days}d` : `${days}d`;
}

export function formatSlip(hours: number | null, hoursPerDay: number): string {
  if (hours === null || hours === undefined) return "unknown";
  if (hours === 0) return "No change";
  const days = Math.round((hours / (hoursPerDay || 8)) * 100) / 100;
  const label = Math.abs(days) === 1 ? "day" : "days";
  return days > 0 ? `${days} ${label} later` : `${Math.abs(days)} ${label} earlier`;
}

export function floatTone(hours: number | null): string {
  if (hours === null || hours === undefined) return "";
  if (hours < 0) return "negative";
  if (hours === 0) return "critical";
  return "";
}

/**
 * Shift a date-input day by whole days.
 *
 * Built from the parts rather than from a timestamp: adding 86,400,000
 * milliseconds is wrong twice a year, and a drag across a clock change would
 * land a day out without anything looking wrong.
 */
export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const shifted = new Date(y, m - 1, d + delta);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(
    shifted.getDate(),
  )}`;
}
