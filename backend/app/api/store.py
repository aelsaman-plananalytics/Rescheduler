"""Where an imported programme lives between requests.

In memory, and only in memory. The tool is a read-only viewer run locally: an
imported programme is a working session, not a record, and nothing the user
does here should outlive the process or touch the disk. Real client programmes
are the whole subject matter, so not writing them anywhere is the point rather
than a shortcut.

The cap is there so that importing one file after another in a long session
cannot grow without limit; the oldest import is dropped first.
"""

from collections import OrderedDict
from dataclasses import dataclass, replace
from threading import Lock
from uuid import uuid4

from app.engine.baseline import ProjectBaseline
from app.engine.scheduler import Schedule
from app.parsing.model import Programme

MAX_HELD = 8


@dataclass(frozen=True)
class Held:
    """An imported programme and its untouched baseline schedule."""

    programme: Programme
    baseline: Schedule
    name: str
    # A P6 baseline imported to compare against - a separate file, not the
    # `baseline` schedule above, which is this programme as imported.
    project_baseline: ProjectBaseline | None = None

class ProgrammeStore:
    def __init__(self, limit: int = MAX_HELD) -> None:
        self._items: OrderedDict[str, Held] = OrderedDict()
        self._limit = limit
        self._lock = Lock()

    def add(self, programme: Programme, baseline: Schedule, name: str) -> str:
        programme_id = uuid4().hex
        with self._lock:
            self._items[programme_id] = Held(programme, baseline, name)
            while len(self._items) > self._limit:
                self._items.popitem(last=False)
        return programme_id

    def get(self, programme_id: str) -> Held | None:
        with self._lock:
            held = self._items.get(programme_id)
            if held is not None:
                self._items.move_to_end(programme_id)
            return held

    def set_project_baseline(
        self, programme_id: str, project_baseline: ProjectBaseline | None
    ) -> Held | None:
        """Attach a baseline to a held programme, or remove it with None."""
        with self._lock:
            held = self._items.get(programme_id)
            if held is None:
                return None
            held = replace(held, project_baseline=project_baseline)
            self._items[programme_id] = held
            self._items.move_to_end(programme_id)
            return held

    def clear(self) -> None:
        with self._lock:
            self._items.clear()

    def __len__(self) -> int:
        return len(self._items)


store = ProgrammeStore()
