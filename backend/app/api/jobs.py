"""Critical force runs in the background, so a big programme cannot time out.

On a large programme critical force takes minutes, which is longer than a
browser, a proxy or Render will hold a request open. So the request starts a
job and returns at once, and the page asks how it is going until it is done.

Jobs live in memory beside the programmes they were run on, for the same
reason those do (see store.py). A finished job is kept for a while so the
page can collect it, then dropped; the oldest go first.
"""

import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from uuid import uuid4

from app.engine.critical_force import Cancelled, CriticalForce, critical_force
from app.engine.scheduler import Schedule
from app.parsing.model import Programme

MAX_JOBS = 16


@dataclass
class Job:
    id: str
    programme_id: str
    milestone_id: str
    # running, done, failed or cancelled.
    status: str = "running"
    done: int = 0
    total: int = 0
    result: CriticalForce | None = None
    error: str | None = None
    _stop: threading.Event = field(default_factory=threading.Event, repr=False)


class JobStore:
    def __init__(self, limit: int = MAX_JOBS) -> None:
        self._jobs: OrderedDict[str, Job] = OrderedDict()
        self._limit = limit
        self._lock = threading.Lock()

    def start(
        self, programme_id: str, programme: Programme, baseline: Schedule, milestone_id: str
    ) -> Job:
        job = Job(id=uuid4().hex, programme_id=programme_id, milestone_id=milestone_id)
        with self._lock:
            self._jobs[job.id] = job
            # Only finished jobs are dropped to make room; a running one is
            # still wanted by someone.
            for old in [j for j in self._jobs.values() if j.status != "running"]:
                if len(self._jobs) <= self._limit:
                    break
                del self._jobs[old.id]
        threading.Thread(
            target=self._run, args=(job, programme, baseline), daemon=True
        ).start()
        return job

    def _run(self, job: Job, programme: Programme, baseline: Schedule) -> None:
        def progress(done: int, total: int) -> None:
            job.done, job.total = done, total

        try:
            job.result = critical_force(
                programme,
                baseline,
                job.milestone_id,
                progress=progress,
                cancelled=job._stop.is_set,
            )
            job.status = "done"
        except Cancelled:
            job.status = "cancelled"
        except Exception as exc:  # noqa: BLE001 - reported to the user, not swallowed
            job.error = str(exc) or type(exc).__name__
            job.status = "failed"

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def cancel(self, job_id: str) -> Job | None:
        job = self.get(job_id)
        if job is not None:
            job._stop.set()
        return job

    def clear(self) -> None:
        with self._lock:
            for job in self._jobs.values():
                job._stop.set()
            self._jobs.clear()


jobs = JobStore()
