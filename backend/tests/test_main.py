from fastapi.testclient import TestClient

from app.main import app


def test_health():
    assert TestClient(app).get("/health").json() == {"status": "ok"}


def test_the_api_still_wins_over_the_static_mount():
    """A mount at the root catches everything no route claimed, so the order
    it is added in is the whole of what keeps /api and /health working.

    Checked by the body, not the status: a static mount would 404 an unknown
    programme too, and the test would pass while the API had stopped being
    reachable at all.
    """
    client = TestClient(app)
    assert client.get("/health").json() == {"status": "ok"}

    answered_by_the_api = client.get("/api/programmes/nope")
    assert answered_by_the_api.status_code == 404
    assert "import the file again" in answered_by_the_api.json()["detail"]


def test_the_ui_is_served_when_it_has_been_built(tmp_path):
    from fastapi import FastAPI

    from app.main import serve_frontend

    built = tmp_path / "dist"
    built.mkdir()
    (built / "index.html").write_text("<!doctype html><title>Rescheduler</title>")

    fresh = FastAPI()
    assert serve_frontend(fresh, built) is True
    response = TestClient(fresh).get("/")
    assert response.status_code == 200
    assert "Rescheduler" in response.text


def test_nothing_is_mounted_when_it_has_not_been_built(tmp_path):
    """In development Vite serves the UI and there is no dist to find."""
    from fastapi import FastAPI

    from app.main import serve_frontend

    assert serve_frontend(FastAPI(), tmp_path / "absent") is False
