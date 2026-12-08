"""The local service behind the viewer.

In development the UI is served by Vite on another port and talks to this
through Vite's proxy, so CORS is opened to that origin and nothing else. In a
built image the two are one origin: the compiled frontend sits next to the
backend and is served from here, and CORS never comes into it.

The tool runs on the user's own machine against their own programmes, and
nothing it holds should be reachable from anywhere else.
"""

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse

from app.api import router
from app.api.routes import MAX_UPLOAD_BYTES

DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]

# backend/app/main.py -> backend/app -> backend -> the root holding frontend/.
# The same path works in the image, where WORKDIR is the root.
FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "dist"

app = FastAPI(title="Rescheduler")

@app.middleware("http")
async def refuse_oversized(request: Request, call_next):
    """Turn away a huge upload before the body is read.
    
    The cap in routes.py cannot do this on its own. FastAPI resolves the
    UploadFile dependency before the route function runs, so by the time that
    cap is reached the whole body has been received, spooled and read into
    memory - measured at 629MB of allocation to reject a 200MB file. Only
    middleware runs early enough to decline it.
    
    Content-length is the client's word for it, so this is the cheap early
    out rather than the authority: a chunked request carries no length at
    all, and the cap in routes.py stays as the backstop that actually decides.
    """
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > MAX_UPLOAD_BYTES:
        return JSONResponse(
            {"detail": "that file is larger than this tool will read"},
            status_code=413,
        )
    return await call_next(request)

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
