"""Generic Primavera XER tokenizer: %T / %F / %R sections.

The file is tab-separated and self-describing: every table announces its own
column names in a %F header, so nothing here knows what a TASK or a CALENDAR
is. Column order is never assumed - exports from different P6 versions order
them differently, and a positional reader silently mis-assigns fields rather
than failing.

Two things this handles that a naive line reader does not:

- A %R record can span several physical lines. CALENDAR.clndr_data is P6's
  nested-bracket blob, and some exports write it with embedded newlines. Lines
  are therefore accumulated into the open record until the next marker, rather
  than one line being assumed to be one row. A reader that misses this drops
  the calendar's exceptions and most of its work week while still producing a
  plausible-looking row, which is the worst possible failure for a scheduler.

- Encoding varies by P6 install and export settings. See decode_xer_bytes.

Cell values are returned exactly as written, without stripping. Normalisation
belongs to the typed layer above (see fields.py), so that this stays a faithful
reader of the file rather than a lossy one.
"""

from dataclasses import dataclass, field

# A physical line starting with one of these begins a new record. Everything
# else is a continuation of the record currently open.
_MARKERS = ("%T\t", "%F\t", "%R\t", "%E")


@dataclass
class XerTable:
    """One %T section: its %F column names and its %R rows."""

    name: str
    fields: list[str] = field(default_factory=list)
    rows: list[dict[str, str]] = field(default_factory=list)

    def __len__(self) -> int:
        return len(self.rows)


def decode_xer_bytes(content: bytes) -> str:
    """Decode an XER, trying UTF-8 before falling back to Windows-1252.

    P6 writes either depending on install and export settings - the Programme A
    fixture is cp1252, other exports are clean UTF-8. The order matters:
    UTF-8 fails loudly on a cp1252 byte, while cp1252 maps every possible
    byte value and never raises, so trying it first would silently corrupt
    any genuinely UTF-8 file instead of rejecting it.
    """
    try:
        return content.decode("utf-8")
    except UnicodeDecodeError:
        return content.decode("cp1252")


def parse_xer_tables(content: bytes | str) -> dict[str, XerTable]:
    """Tokenize an XER into {table name: XerTable}.

    Anything before the first %T (the ERMHDR line) is ignored, as is a %R that
    arrives before its table's %F header - a malformed section is skipped
    rather than guessed at.
    """
    text = decode_xer_bytes(content) if isinstance(content, bytes) else content

    tables: dict[str, XerTable] = {}
    current: XerTable | None = None
    pending: list[str] | None = None

    def close_record() -> None:
        """Commit the record being accumulated, if any."""
        nonlocal pending
        if pending is None:
            return
        if current is not None and current.fields:
            current.rows.append(_row(current.fields, "\n".join(pending)))
        pending = None

    for raw_line in text.split("\n"):
        line = raw_line.rstrip("\r")

        if not line.startswith(_MARKERS):
            # Either a continuation of the open %R record, or noise before the
            # first %T. Only the former has somewhere to go.
            if pending is not None:
                pending.append(line)
            continue

        close_record()

        if line.startswith("%T\t"):
            name = line[3:].strip()
            current = XerTable(name=name)
            if name:
                tables[name] = current
        elif line.startswith("%F\t") and current is not None:
            current.fields = [f.strip() for f in line[3:].split("\t")]
        elif line.startswith("%R\t") and current is not None and current.fields:
            pending = [line[3:]]
        elif line.startswith("%E"):
            current = None

    close_record()
    return tables


def _row(fields: list[str], record: str) -> dict[str, str]:
    """Split one record's tab-separated cells against the table's column names.

    A record with fewer cells than columns is padded with empty strings: P6
    omits trailing tabs for empty values at the end of a row, so a short record
    is normal rather than a sign of corruption. Extra cells beyond the declared
    columns are dropped, having no name to be stored under.
    """
    cells = record.split("\t")
    return {
        name: cells[i] if i < len(cells) else ""
        for i, name in enumerate(fields)
    }
