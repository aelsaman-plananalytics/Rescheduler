from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures"
PRIVATE = FIXTURES / "private"


@pytest.fixture
def fixtures_dir() -> Path:
    return FIXTURES


@pytest.fixture
def minimal_xer() -> bytes:
    return (FIXTURES / "sample_minimal.xer").read_bytes()


@pytest.fixture
def programme_a_xer() -> bytes:
    """The real programme, which is gitignored and so is not always present.

    Skipping rather than failing is deliberate: a fresh clone has no private
    fixture, and the synthetic suite must still pass there. The skip is loud
    enough to notice in the summary line.
    """
    found = sorted(PRIVATE.glob("*.xer")) if PRIVATE.is_dir() else []
    if not found:
        pytest.skip("no private fixture in backend/tests/fixtures/private")
    return found[0].read_bytes()
