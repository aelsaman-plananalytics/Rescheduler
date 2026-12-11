/**
 * A one-line summary of what a Saved View's filters actually do.
 *
 * Exists because a view's name says what someone meant, not what it does. "Civil
 * 6-week look" could be any combination of criteria, and the thing a user most
 * needs to know before pressing it is that it *hides rows* - a view that filters
 * is answering a question, not just regrouping the same activities, and pressing
 * one without realising that is how a planner ends up reading a schedule missing
 * three thousand activities and not knowing it.
 *
 * Deliberately a summary rather than an exhaustive rendering: it sits on one
 * line under the view name. Criteria are listed in the order a planner would say
 * them, and a view with no filters at all returns "" so the caller can omit the
 * whole clause instead of printing "no filters".
 *
 * The input is the raw filter UI state (FilterPanelState), the same object the
 * controls themselves edit, so this reads exactly what a loaded view will apply.
 */

const STATUS_LABELS: Record<string, string> = {
  incomplete: "incomplete",
  complete: "complete",
  notStarted: "not started",
  inProgress: "in progress",
};

const CRITICALITY_LABELS: Record<string, string> = {
  critical: "critical only",
  nonCritical: "non-critical only",
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function describeFilters(filters: Record<string, unknown> | null | undefined): string {
  if (!filters) return "";
  const parts: string[] = [];

  const search = text(filters.search);
  if (search) parts.push(`"${search}"`);

  const status = text(filters.status);
  if (STATUS_LABELS[status]) parts.push(STATUS_LABELS[status]);

  const criticality = text(filters.criticality);
  if (CRITICALITY_LABELS[criticality]) parts.push(CRITICALITY_LABELS[criticality]);

  if (filters.milestonesOnly === true) parts.push("milestones only");
  if (filters.overdue === true) parts.push("overdue");

  const weeks = text(filters.weeks);
  if (weeks) parts.push(`next ${weeks} weeks`);

  const floatUnder = text(filters.floatUnder);
  if (floatUnder) parts.push(`float < ${floatUnder}d`);

  // Date ranges are summarised as "starts…"/"finishes…" rather than printed in
  // full - two ISO dates each would take more room than everything else here
  // combined, and the point is to signal that a bound exists.
  if (text(filters.startFrom) || text(filters.startTo)) parts.push("start range");
  if (text(filters.finishFrom) || text(filters.finishTo)) parts.push("finish range");

  const picked = filters.activityIds;
  if (Array.isArray(picked) && picked.length > 0) {
    parts.push(`${picked.length} picked ${picked.length === 1 ? "activity" : "activities"}`);
  }

  const wbsIds = filters.wbsIds;
  if (Array.isArray(wbsIds) && wbsIds.length > 0) {
    parts.push(`${wbsIds.length} WBS ${wbsIds.length === 1 ? "branch" : "branches"}`);
  }

  // Named by code type ("Discipline", "Area") rather than by the values
  // themselves: the type is stable and short, while the values can be a dozen
  // long strings that would swamp the line.
  const codes = filters.codes;
  if (codes && typeof codes === "object" && !Array.isArray(codes)) {
    for (const [type, values] of Object.entries(codes as Record<string, unknown>)) {
      if (Array.isArray(values) && values.length > 0) {
        parts.push(values.length === 1 ? `${type}: ${values[0]}` : `${type} (${values.length})`);
      }
    }
  }

  return parts.join(", ");
}
