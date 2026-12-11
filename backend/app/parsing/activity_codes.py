"""Activity codes: ACTVTYPE / ACTVCODE / TASKACTV.

Ported from the Gantt Viewer (app/parsing/activity_codes.py there), so the two
read a file's codes the same way. The scheduler never reads them; they are
here for grouping, filtering and the discipline views.

A code *type* ("Discipline", "Area") is a flat dimension. The *values* in one
type can nest through ACTVCODE.parent_actv_code_id - "Civil" containing
"Drainage". Two things come back per activity:

- `codes`: type name to the leaf value the activity is assigned.
- `code_paths`: the root-to-leaf value chain, only where the value really
  nests. A flat type has no entry, so the common case costs nothing.

Plenty of files have no code tables at all (the EGL3-4 export has none).
That is normal and gives empty results, not an error.
"""

from .xer_tables import XerTable


def _chain(code_id: str, parent_of: dict[str, str], name_of: dict[str, str]) -> list[str]:
    """Root-to-leaf value names. Stops at a parent that is not in the file,
    and guards against a chain that loops back on itself."""
    chain: list[str] = []
    seen: set[str] = set()
    current: str | None = code_id
    while current and current in name_of and current not in seen:
        seen.add(current)
        chain.append(name_of[current])
        current = parent_of.get(current)
    chain.reverse()
    return chain


def read_activity_codes(
    tables: dict[str, XerTable],
) -> tuple[dict[str, dict[str, str]], dict[str, dict[str, list[str]]]]:
    """({task_id: {type: leaf value}}, {task_id: {type: [root .. leaf]}})."""
    types = tables.get("ACTVTYPE")
    values = tables.get("ACTVCODE")
    assignments = tables.get("TASKACTV")
    if types is None or values is None or assignments is None:
        return {}, {}

    type_name: dict[str, str] = {}
    for row in types.rows:
        type_id = row.get("actv_code_type_id", "").strip()
        if type_id:
            type_name[type_id] = row.get("actv_code_type", "").strip() or type_id

    name_of: dict[str, str] = {}
    parent_of: dict[str, str] = {}
    for row in values.rows:
        code_id = row.get("actv_code_id", "").strip()
        if not code_id or row.get("actv_code_type_id", "").strip() not in type_name:
            continue
        name_of[code_id] = (
            row.get("actv_code_name", "").strip() or row.get("short_name", "").strip() or code_id
        )
        parent = row.get("parent_actv_code_id", "").strip()
        if parent:
            parent_of[code_id] = parent

    codes: dict[str, dict[str, str]] = {}
    paths: dict[str, dict[str, list[str]]] = {}
    for row in assignments.rows:
        task_id = row.get("task_id", "").strip()
        code_id = row.get("actv_code_id", "").strip()
        kind = type_name.get(row.get("actv_code_type_id", "").strip())
        if not task_id or not kind or code_id not in name_of:
            continue
        codes.setdefault(task_id, {})[kind] = name_of[code_id]
        chain = _chain(code_id, parent_of, name_of)
        if len(chain) > 1:
            paths.setdefault(task_id, {})[kind] = chain
    return codes, paths
