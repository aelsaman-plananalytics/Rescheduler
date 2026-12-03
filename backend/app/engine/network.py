"""Ordering the activity network, and refusing to schedule a cyclic one.

P6 detects circular logic, names the loop and declines to schedule. So does
this: a cycle means an activity transitively depends on itself, and any date
produced for it is arbitrary. Returning plausible-looking dates for a cyclic
network is the worse failure for a what-if tool, because nothing tells the
user the answer is meaningless.
"""

from dataclasses import dataclass, field

from app.parsing.model import Programme, Relationship

_DRIVES_SUCCESSOR_START = ("PR_FS", "PR_SS")
_DRIVES_SUCCESSOR_FINISH = ("PR_FF", "PR_SF")

RELATIONSHIP_TYPES = _DRIVES_SUCCESSOR_START + _DRIVES_SUCCESSOR_FINISH


class CircularLogicError(ValueError):
    """The network contains a loop and cannot be scheduled."""

    def __init__(self, cycle: list[str]) -> None:
        self.cycle = cycle
        super().__init__("circular logic: " + " -> ".join(cycle))


@dataclass(frozen=True)
class Network:
    """The logic, indexed both ways, with a usable processing order.

    order lists every activity after all of its predecessors, so a single
    sweep computes early dates and the reverse sweep computes late dates.
    """

    order: tuple[str, ...]
    predecessors: dict[str, tuple[Relationship, ...]] = field(default_factory=dict)
    successors: dict[str, tuple[Relationship, ...]] = field(default_factory=dict)

    def predecessors_of(self, task_id: str) -> tuple[Relationship, ...]:
        return self.predecessors.get(task_id, ())

    def successors_of(self, task_id: str) -> tuple[Relationship, ...]:
        return self.successors.get(task_id, ())


def build_network(programme: Programme) -> Network:
    """Index the logic and sort it, raising CircularLogicError on a loop.

    Relationships whose predecessor is not in this file - external links - are
    kept in the index but left out of the ordering, because there is no node to
    order against. The forward pass reads them through the successor's
    external_early_start_date instead.
    """
    activities = programme.activities
    preds: dict[str, list[Relationship]] = {task_id: [] for task_id in activities}
    succs: dict[str, list[Relationship]] = {task_id: [] for task_id in activities}

    for rel in programme.relationships:
        if rel.task_id not in activities:
            continue
        preds[rel.task_id].append(rel)
        if rel.pred_task_id in activities:
            succs[rel.pred_task_id].append(rel)

    remaining = {
        task_id: sum(1 for r in preds[task_id] if r.pred_task_id in activities)
        for task_id in activities
    }
    ready = [task_id for task_id, n in remaining.items() if n == 0]
    order: list[str] = []

    while ready:
        task_id = ready.pop()
        order.append(task_id)
        for rel in succs[task_id]:
            remaining[rel.task_id] -= 1
            if remaining[rel.task_id] == 0:
                ready.append(rel.task_id)

    if len(order) != len(activities):
        stuck = {task_id for task_id, n in remaining.items() if n > 0}
        raise CircularLogicError(_find_cycle(stuck, preds, activities))

    return Network(
        order=tuple(order),
        predecessors={k: tuple(v) for k, v in preds.items()},
        successors={k: tuple(v) for k, v in succs.items()},
    )


def _find_cycle(stuck, preds, activities) -> list[str]:
    """Walk the unsorted remainder backwards until a node repeats.

    Backwards, because that is the direction the guarantee runs in: a node is
    left over precisely because it still has an unprocessed predecessor, and
    that predecessor is left over too. So stepping to a stuck predecessor
    always succeeds, and in a finite set it must eventually revisit a node -
    which is the loop.

    Following successors instead looks equivalent and is not. A node
    downstream of a loop is stuck without being in it, and has no stuck
    successor to step to; the walk dead-ends and reports that node as its own
    predecessor. The codes, not the ids, are what the user can act on.
    """
    path: list[str] = []
    seen: dict[str, int] = {}
    current = next(iter(stuck))

    while current not in seen:
        seen[current] = len(path)
        path.append(current)
        current = next(
            r.pred_task_id for r in preds[current] if r.pred_task_id in stuck
        )

    loop = path[seen[current]:]
    loop.reverse()
    return [activities[task_id].task_code for task_id in (*loop, loop[0])]
