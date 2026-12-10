import os
from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures"
# Real P6 exports, for checking the engine against P6 itself. Never committed:
# the folder is gitignored, and a real programme must not be in a public
# repository. Point RESCHEDULER_P6_XER at a file elsewhere to use one.
PRIVATE = FIXTURES / "private"


@pytest.fixture
def fixtures_dir() -> Path:
    return FIXTURES


@pytest.fixture
def minimal_xer() -> bytes:
    return (FIXTURES / "sample_minimal.xer").read_bytes()


@pytest.fixture
def demo_xer() -> bytes:
    """An invented programme of 346 activities, built by make_demo.py.

    Always present, so the tests that need a programme the size and shape of a
    real one always run. Its stored early and late dates and floats are this
    tool's own answers from when it was built, so comparing against them
    catches the engine changing, not the engine disagreeing with P6 - for
    that, see `p6_xer`.
    """
    return (FIXTURES / "demo_programme.xer").read_bytes()


@pytest.fixture
def p6_xer() -> bytes:
    """A real P6 export, if one is available outside the repository.

    RESCHEDULER_P6_XER names the file; failing that, the first .xer in
    tests/fixtures/private (gitignored). Skipped when there is neither, which
    is the normal state of a fresh clone.
    """
    named = os.environ.get("RESCHEDULER_P6_XER")
    if named:
        path = Path(named)
        if not path.is_file():
            pytest.fail(f"RESCHEDULER_P6_XER points at {path}, which is not a file")
        return path.read_bytes()
    found = sorted(PRIVATE.glob("*.xer")) if PRIVATE.is_dir() else []
    if not found:
        pytest.skip("no real P6 export: set RESCHEDULER_P6_XER to check against P6 itself")
    return found[0].read_bytes()
