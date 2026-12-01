from fastapi import FastAPI

app = FastAPI(title="Rescheduler")


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}
