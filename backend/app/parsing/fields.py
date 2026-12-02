"""Coercion helpers for raw XER cells.

The tokenizer returns every cell as an unmodified string, including the empty
string for columns P6 left blank. These helpers are the single place where a
cell becomes a typed value, so that "absent", "empty" and "zero" are told apart
consistently - a distinction that matters for float and lag columns, where 0 is
a real value and blank is not.
"""


def text(row: dict[str, str], key: str) -> str:
    """A required string. Missing or blank becomes ''."""
    return row.get(key, "").strip()


def optional_text(row: dict[str, str], key: str) -> str | None:
    """A string that is meaningfully absent when blank."""
    value = row.get(key, "").strip()
    return value or None


def number(row: dict[str, str], key: str) -> float | None:
    """A numeric cell, or None when it is blank or unparseable.

    Blank is not 0.0 and the two must not be conflated: a complete activity
    carries no total_float_hr_cnt at all, while a critical one carries zero.
    """
    raw = row.get(key, "").strip()
    if not raw:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def hours(row: dict[str, str], key: str) -> float | None:
    """An *_hr_cnt column, kept in hours - days are a display concern only."""
    return number(row, key)


def flag(row: dict[str, str], key: str) -> bool:
    """A P6 Y/N flag. Anything that is not 'Y' is false, including blank."""
    return row.get(key, "").strip().upper() == "Y"
