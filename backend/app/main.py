"""The local service behind the viewer.

In development the UI is served by Vite on another port and talks to this
through Vite's proxy, so CORS is opened to that origin and nothing else. In a
built image the two are one origin: the compiled frontend sits next to the
backend and is served from here, and CORS never comes into it.

The tool runs on the user's own machine against their own programmes, and
nothing it holds should be reachable from anywhere else.
"""

from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import router

DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]

# backend/app/main.py -> backend/app -> backend -> the root holding frontend/.
# The same path works in the image, where WORKDIR is the root.
FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "dist"

app = FastAPI(title="Rescheduler")

app.add_middleware(
    CORSMiddleware,
    allow_origins=DEV_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

app.include_router(router)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


def serve_frontend(app: FastAPI, directory: Path = FRONTEND) -> bool:
    """Serve the built UI from this process, if it has been built.

    Mounted last, so /api and /health are matched first - a mount at the root
    catches everything that no route claimed. Absent in development, where
    Vite serves the UI itself and there is no dist directory to find.
    """
    if not (directory / "index.html").is_file():
        return False
    app.mount("/", StaticFiles(directory=directory, html=True), name="ui")
    return True


serve_frontend(app)
