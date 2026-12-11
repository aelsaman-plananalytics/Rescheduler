"""Activity codes are read for grouping, filtering and the discipline views.

Ported with the Gantt Viewer's reader. The fixture is synthetic: a three-deep
Discipline chain, a mid-level assignment, a flat Area type, and a value whose
parent is not in the file.
"""

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app
from app.parsing import parse_programme

FIXTURE = Path(__file__).parent / "fixtures" / "codes_nested.xer"


def _acts():
    programme = parse_programme(FIXTURE.read_bytes())
    return {a.task_code: a for a in programme.activities.values()}


def test_codes_map_each_type_to_the_assigned_value():
    acts = _acts()
    assert acts["NEST-A"].codes == {"Discipline": "Culverts", "Area": "Zone A"}
    assert acts["NEST-B"].codes == {"Discipline": "Drainage"}


def test_a_nested_value_carries_its_root_to_leaf_chain():
    acts = _acts()
    assert acts["NEST-A"].code_paths["Discipline"] == ["Civil", "Drainage", "Culverts"]
    assert acts["NEST-B"].code_paths["Discipline"] == ["Civil", "Drainage"]


def test_a_flat_value_has_no_chain():
    acts = _acts()
    assert "Discipline" not in acts["NEST-C"].code_paths
    assert "Area" not in acts["NEST-A"].code_paths


def test_a_parent_missing_from_the_file_ends_the_chain():
    acts = _acts()
    assert acts["NEST-D"].codes == {"Discipline": "Orphaned Child"}
    assert acts["NEST-D"].code_paths == {}


def test_a_file_without_code_tables_has_no_codes(demo_xer):
    programme = parse_programme(demo_xer)
    assert all(a.codes == {} for a in programme.activities.values())


def test_the_project_id_is_read():
    assert parse_programme(FIXTURE.read_bytes()).project.short_name == "NEST-FIXTURE"


def test_the_api_sends_codes_and_the_project_id(demo_xer):
    client = TestClient(app)
    response = client.post("/api/programmes", files={"file": ("demo.xer", demo_xer)})
    assert response.status_code == 200, response.text
    body = response.json()
    assert "project_code" in body
    assert all("codes" in a and "code_paths" in a for a in body["activities"])
