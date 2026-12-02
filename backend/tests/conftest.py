from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures"
Programme A = FIXTURES / "private" / "programme-a.xer"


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
    if not Programme A.exists():
        pytest.skip(f"private fixture not present: {Programme A.name}")
    return Programme A.read_bytes()
