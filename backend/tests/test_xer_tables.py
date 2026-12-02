"""Tokenizer behaviour, including the two things that silently corrupt a parse."""

from app.parsing.xer_tables import decode_xer_bytes, parse_xer_tables


def xer(*lines: str) -> str:
    return "\n".join(lines) + "\n"


def test_reads_fields_from_the_header_not_by_position():
    tables = parse_xer_tables(
        xer(
            "ERMHDR\t22.12\t2026-12-02\tProject",
            "%T\tTASK",
            "%F\tstatus_code\ttask_id\ttask_code",
            "%R\tTK_Active\t42\tA-100",
            "%E",
        )
    )
    row = tables["TASK"].rows[0]
    assert row["task_id"] == "42"
    assert row["task_code"] == "A-100"
    assert row["status_code"] == "TK_Active"


def test_a_record_may_span_several_lines():
    """CALENDAR.clndr_data carries embedded newlines in some exports.

    A line-oriented reader keeps the first fragment, pads the rest of the row
    with empty strings and produces a calendar that looks valid while having
    lost its work week and every exception.
    """
    tables = parse_xer_tables(
        xer(
            "%T\tCALENDAR",
            "%F\tclndr_id\tclndr_name\tclndr_data",
            "%R\t900\tFive day\t(0||CalendarData()(",
            "  (0||DaysOfWeek()(",
            "    (0||2()( (0||0(s|08:00|f|16:00)())))",
            "  ))",
            "))",
            "%E",
        )
    )
    rows = tables["CALENDAR"].rows
    assert len(rows) == 1, "continuation lines must not become rows of their own"
    data = rows[0]["clndr_data"]
    assert data.startswith("(0||CalendarData()(")
    assert "DaysOfWeek" in data
    assert data.rstrip().endswith("))")
    assert rows[0]["clndr_name"] == "Five day"


def test_a_multi_line_record_does_not_swallow_the_next_table():
    tables = parse_xer_tables(
        xer(
            "%T\tCALENDAR",
            "%F\tclndr_id\tclndr_data",
            "%R\t900\t(0||CalendarData()(",
            "  (0||Exceptions()())",
            "))",
            "%T\tTASK",
            "%F\ttask_id\ttask_code",
            "%R\t1\tA-100",
            "%E",
        )
    )
    assert "Exceptions" in tables["CALENDAR"].rows[0]["clndr_data"]
    assert "TASK" not in tables["CALENDAR"].rows[0]["clndr_data"]
    assert tables["TASK"].rows == [{"task_id": "1", "task_code": "A-100"}]


def test_short_rows_are_padded_rather_than_misaligned():
    """P6 omits trailing tabs for empty values at the end of a row."""
    tables = parse_xer_tables(
        xer(
            "%T\tTASK",
            "%F\ttask_id\ttask_code\tcstr_type\tcstr_date",
            "%R\t1\tA-100",
            "%E",
        )
    )
    assert tables["TASK"].rows[0] == {
        "task_id": "1",
        "task_code": "A-100",
        "cstr_type": "",
        "cstr_date": "",
    }


def test_cells_are_not_stripped():
    """The tokenizer is a faithful reader; normalisation is the typed layer's job."""
    tables = parse_xer_tables(
        xer("%T\tTASK", "%F\ttask_id\ttask_name", "%R\t1\t  padded  ", "%E")
    )
    assert tables["TASK"].rows[0]["task_name"] == "  padded  "


def test_header_line_and_unknown_leading_noise_are_ignored():
    tables = parse_xer_tables(
        xer("ERMHDR\t22.12\t2026-12-02", "stray line", "%T\tTASK", "%F\ttask_id", "%R\t1", "%E")
    )
    assert list(tables) == ["TASK"]
    assert len(tables["TASK"]) == 1


def test_a_record_before_its_header_is_skipped_not_guessed_at():
    tables = parse_xer_tables(xer("%T\tTASK", "%R\t1\tA-100", "%F\ttask_id\ttask_code", "%E"))
    assert tables["TASK"].rows == []


def test_carriage_returns_are_stripped_from_line_ends():
    tables = parse_xer_tables("%T\tTASK\r\n%F\ttask_id\r\n%R\t1\r\n%E\r\n")
    assert tables["TASK"].rows[0]["task_id"] == "1"


def test_empty_input_yields_no_tables():
    assert parse_xer_tables("") == {}


def test_utf8_is_tried_before_cp1252():
    assert decode_xer_bytes("costs £500".encode("utf-8")) == "costs £500"


def test_cp1252_is_the_fallback_not_the_assumption():
    """0xA3 is a valid cp1252 '£' and an invalid UTF-8 start byte."""
    assert decode_xer_bytes("costs £500".encode("cp1252")) == "costs £500"


def test_real_cp1252_fixture_decodes(fixtures_dir):
    content = (fixtures_dir / "sample_cp1252.xer").read_bytes()
    tables = parse_xer_tables(content)
    assert tables["TASK"].rows[0]["task_name"] == "Pay £500 retention"
