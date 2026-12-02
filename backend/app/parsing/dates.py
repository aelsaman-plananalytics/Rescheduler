"""P6 timestamp parsing.

P6 writes 'YYYY-MM-DD HH:MM' and the time of day is load-bearing here: on an
08:00-16:00 calendar a start milestone sits at 08:00 and a finish milestone at
16:00 on the same day. A parser that keeps only the date cannot tell those
apart, and cannot reproduce P6's dates to the hour, which is the whole bar this
project has to clear.
"""

import re
from datetime import datetime

P6_DATETIME_FORMAT = "%Y-%m-%d %H:%M"

# Matched directly rather than through strptime, which re-parses its format
# string on every call. A 432-activity file makes a few thousand of these; a
# large programme makes hundreds of thousands.
#
# re.ASCII matters: \d is Unicode-aware by default and would admit digits from
# other scripts that int() then rejects, turning a clean None into a ValueError.
_P6_DATETIME_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})\Z", re.ASCII)


def parse_p6_datetime(value: str | None) -> datetime | None:
    """Parse a P6 timestamp, keeping the time of day. None if absent or invalid.

    An empty cell is normal - most TASK date columns are empty on activities
    that have not reached that state - so absence returns None rather than
    raising. A malformed timestamp also returns None: one bad cell must not
    fail an entire import, and the validation pass will surface it as a
    mismatch against P6's own values.
    """
    if not value:
        return None
    value = value.strip()
    if not value:
        return None

    match = _P6_DATETIME_RE.match(value)
    if match is not None:
        year, month, day, hour, minute = (int(g) for g in match.groups())
        try:
            return datetime(year, month, day, hour, minute)
        except ValueError:
            # Hour 24+, minute 60+, or a calendar impossibility like 30 February.
            return None

    # Anything outside P6's usual shape still goes through strptime, so the
    # regex stays an optimisation rather than a narrowing of what is accepted.
    try:
        return datetime.strptime(value, P6_DATETIME_FORMAT)
    except ValueError:
        return None
