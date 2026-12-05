import asyncio
import hashlib
import json
import logging
import shutil
import sys
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import Annotated
from urllib.parse import urlparse
from uuid import UUID

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .lyrics import parse_lyrics
from .media import SPEEDS, prepare_variant
from .startup import lock_library
from .storage import ROOT, SONGS, database, init_db, set_status, song_by_id, write_json

log = logging.getLogger("uvicorn.error")
MAX_INPUT = 60 * 1024 * 1024
variant_lock = Lock()
audio_cache = {"Cache-Control": "private, no-cache"}


async def worker(queue):
    while True:
        song_id = await queue.get()
        try:
            with database() as db:
                claimed = db.execute(
                    "UPDATE songs SET status='decoding' WHERE id=? AND status='queued'", (song_id,)
                ).rowcount
            if not claimed:
                continue
            log_path = SONGS / song_id / "processing.log"
            with log_path.open("wb") as output:
                job = await asyncio.create_subprocess_exec(
                    sys.executable, "-m", "backend.process_song", song_id,
                    cwd=ROOT, stdout=output, stderr=asyncio.subprocess.STDOUT,
                )
                try:
                    return_code = await job.wait()
                except asyncio.CancelledError:
                    with suppress(ProcessLookupError):
                        job.terminate()
                    await job.wait()
                    raise
            if return_code:
                with log_path.open("rb") as output:
                    output.seek(max(0, log_path.stat().st_size - 8192))
                    detail = output.read().decode(errors="replace").strip().splitlines()
                message = (detail[-1] if detail else f"Model process exited with status {return_code}.")[:400]
                if message.startswith("ValueError: "):
                    message = message.removeprefix("ValueError: ")
                log.warning("Song %s failed: %s", song_id, message)
                set_status(song_id, "failed", message)
        except Exception as exc:
            log.exception("Could not process song %s", song_id)
            set_status(song_id, "failed", str(exc)[:400])
        finally:
            queue.task_done()


@asynccontextmanager
async def lifespan(app):
    with lock_library():
        init_db()
        queue = app.state.queue = asyncio.Queue()
        with database() as db:
            db.execute("UPDATE songs SET status='queued' WHERE status IN ('decoding','separating','analyzing')")
            for row in db.execute("SELECT id FROM songs WHERE status='queued' ORDER BY created_at"):
                queue.put_nowait(row["id"])
        task = asyncio.create_task(worker(queue))
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(title="Sangeetkar", lifespan=lifespan, docs_url=None, redoc_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "[::1]"])


@app.middleware("http")
async def local_mutations(request, call_next):
    if request.method in {"POST", "PUT", "DELETE", "PATCH"}:
        origin = request.headers.get("origin")
        if origin and urlparse(origin).hostname not in {"127.0.0.1", "localhost", "::1"}:
            return JSONResponse({"detail": "This action is available from the local studio."}, status_code=403)
    return await call_next(request)


def require_song(song_id, ready=False):
    song = song_by_id(song_id)
    if song is None:
        raise HTTPException(404, "Song not found.")
    if ready and song["status"] != "ready":
        raise HTTPException(409, "Song analysis is still pending.")
    return song


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/songs")
def list_songs():
    with database() as db:
        return [dict(row) for row in db.execute(
            "SELECT * FROM songs WHERE status!='deleted' ORDER BY created_at DESC"
        )]


@app.post("/api/songs")
async def upload_song(file: Annotated[UploadFile, File()]):
    filename = Path(file.filename or "").name
    if not filename.lower().endswith(".mp3"):
        raise HTTPException(415, "Select an MP3 file.")
    if file.size and file.size > MAX_INPUT:
        raise HTTPException(413, "MP3 files must be 60 MB or smaller.")
    digest = hashlib.sha256()
    staging_path = None
    try:
        with NamedTemporaryFile(dir=SONGS, delete=False) as staging:
            staging_path = Path(staging.name)
            size = 0
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_INPUT:
                    raise HTTPException(413, "MP3 files must be 60 MB or smaller.")
                digest.update(chunk)
                staging.write(chunk)
        if not size:
            raise HTTPException(422, "This MP3 file is empty.")
        song_id = digest.hexdigest()
        # SQLite serializes duplicate imports and the original is in place before commit.
        with database() as db:
            inserted = db.execute(
                """INSERT INTO songs(id,title) VALUES (?,?)
                ON CONFLICT(id) DO UPDATE SET status='queued',error=NULL
                WHERE songs.status='deleted'""",
                (song_id, Path(filename).stem.strip()[:200] or "Untitled"),
            ).rowcount
            if inserted:
                folder = SONGS / song_id
                folder.mkdir(exist_ok=True)
                staging_path.replace(folder / "original.mp3")
        if inserted:
            app.state.queue.put_nowait(song_id)
        return dict(require_song(song_id))
    finally:
        await file.close()
        if staging_path:
            staging_path.unlink(missing_ok=True)


@app.post("/api/songs/{song_id}/retry")
async def retry_song(song_id: str):
    require_song(song_id)
    with database() as db:
        changed = db.execute(
            "UPDATE songs SET status='queued',error=NULL WHERE id=? AND status='failed'", (song_id,)
        ).rowcount
    if changed:
        app.state.queue.put_nowait(song_id)
    return dict(require_song(song_id))


@app.get("/api/songs/{song_id}/melody")
def melody(song_id: str):
    require_song(song_id, ready=True)
    with database() as db:
        data = read_melody(song_id)
        data["sections"] = visible_sections(db, song_id, data["sections"])
    return JSONResponse(data, headers={"Cache-Control": "no-store"})


def read_melody(song_id):
    try:
        return json.loads((SONGS / song_id / "melody.json").read_bytes())
    except FileNotFoundError as exc:
        raise HTTPException(404, "Song analysis not found.") from exc


def section_start_ms(section):
    return round(section["start"] * 1000)


def visible_sections(db, song_id, sections):
    removed = {row["start_ms"] for row in db.execute(
        "SELECT start_ms FROM deleted_sections WHERE song_id=?", (song_id,)
    )}
    return [section for section in sections if section_start_ms(section) not in removed]


@app.delete("/api/songs/{song_id}/sections/{start_ms}")
def delete_section(song_id: str, start_ms: int):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        require_song(song_id, ready=True)
        sections = read_melody(song_id)["sections"]
        if not any(section_start_ms(section) == start_ms for section in sections):
            raise HTTPException(404, "Practice section not found.")
        db.execute("INSERT OR IGNORE INTO deleted_sections VALUES (?,?)", (song_id, start_ms))
        return visible_sections(db, song_id, sections)


@app.delete("/api/songs/{song_id}")
def delete_song(song_id: str):
    folder = SONGS / song_id
    removed = SONGS / f".deleted-{song_id}"
    with variant_lock:
        moved = False
        try:
            with database() as db:
                db.execute("BEGIN IMMEDIATE")
                song = db.execute("SELECT status FROM songs WHERE id=?", (song_id,)).fetchone()
                if not song:
                    raise HTTPException(404, "Song not found.")
                if song["status"] not in {"ready", "failed", "queued", "deleted"}:
                    raise HTTPException(409, "Wait for the current analysis to finish before deleting this song.")
                if song["status"] != "deleted":
                    if folder.exists():
                        folder.rename(removed)
                        moved = True
                    db.execute("UPDATE songs SET status='deleted',error=NULL WHERE id=?", (song_id,))
                    db.execute("DELETE FROM deleted_sections WHERE song_id=?", (song_id,))
        except Exception:
            if moved:
                removed.rename(folder)
            raise
        try:
            if removed.exists():
                shutil.rmtree(removed)
        except OSError:
            log.exception("Could not clear removed assets for %s. Cleanup will retry on restart.", song_id)
    return {"ok": True}


@app.get("/api/songs/{song_id}/lyrics")
def get_lyrics(song_id: str):
    require_song(song_id)
    asset = SONGS / song_id / "lyrics.json"
    return json.loads(asset.read_text(encoding="utf-8")) if asset.exists() else []


@app.put("/api/songs/{song_id}/lyrics")
async def update_lyrics(song_id: str, file: Annotated[UploadFile, File()]):
    song = require_song(song_id, ready=True)
    try:
        raw = await file.read(512 * 1024 + 1)
        if len(raw) > 512 * 1024:
            raise HTTPException(413, "Lyric files must be 512 KB or smaller.")
        result = parse_lyrics(raw.decode("utf-8-sig"), song["duration"])
    except UnicodeDecodeError as exc:
        raise HTTPException(422, "Save the lyrics as a UTF-8 text file.") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        await file.close()
    write_json(SONGS / song_id / "lyrics.json", result)
    return result


@app.delete("/api/songs/{song_id}/lyrics")
def clear_lyrics(song_id: str):
    require_song(song_id)
    (SONGS / song_id / "lyrics.json").unlink(missing_ok=True)
    return []


class Arrangement(BaseModel):
    speed: float = 1
    transpose: int = Field(default=0, ge=-6, le=6)


@app.post("/api/songs/{song_id}/arrangement")
def arrangement(song_id: str, options: Arrangement):
    if options.speed not in SPEEDS:
        raise HTTPException(422, "Unsupported practice speed.")
    try:
        with variant_lock:
            song = require_song(song_id, ready=True)
            name = prepare_variant(SONGS / song_id, song["duration"], options.speed, options.transpose)
    except (OSError, ValueError) as exc:
        log.warning("Arrangement %s failed: %s", song_id, exc)
        raise HTTPException(500, "Could not prepare the selected speed and key.") from exc
    return {"variant": name}


@app.get("/api/songs/{song_id}/audio/{variant}/{stem}")
def audio(song_id: str, variant: str, stem: str):
    require_song(song_id, ready=(stem != "original"))
    folder = SONGS / song_id
    if variant == "base" and stem == "original":
        return FileResponse(folder / "original.mp3", media_type="audio/mpeg", headers=audio_cache)
    if stem not in {"backing", "vocals"} or not (
        variant == "base" or (variant.startswith("v1-") and len(variant) <= 12 and all(
            char in "0123456789+-" for char in variant[3:]
        ))
    ):
        raise HTTPException(404, "Audio track not found.")
    asset = (folder if variant == "base" else folder / "variants" / variant) / f"{stem}.flac"
    if not asset.is_file():
        raise HTTPException(404, "Audio track not found.")
    return FileResponse(asset, media_type="audio/flac", headers=audio_cache)


Percent = Annotated[float, Field(ge=0, le=100)]
Seconds = Annotated[float, Field(ge=0, le=86400)]


class Segment(BaseModel):
    label: str = Field(max_length=80)
    start: Seconds
    end: Seconds
    accuracy: Percent
    coverage: Percent
    meanAbsoluteCents: float | None


class Trace(BaseModel):
    time: Seconds
    pitch: float = Field(ge=0, le=150)
    grade: str = Field(pattern="^(hit|close|miss)$")


class PracticeSession(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    id: UUID
    song_id: str = Field(pattern="^[a-f0-9]{64}$")
    speed: float
    transpose: int = Field(ge=-6, le=6)
    octave: bool
    contour: bool = True
    threshold: float = Field(ge=1, le=200)
    nearThreshold: float = Field(ge=1, le=300)
    accuracy: Percent
    coverage: Percent
    score: int = Field(ge=0, le=10000)
    streak: int = Field(ge=0)
    longest: int = Field(ge=0)
    targetSeconds: Seconds
    voicedSeconds: Seconds
    meanCents: float | None
    meanAbsoluteCents: float | None
    low: float | None
    high: float | None
    sections: list[Segment] = Field(max_length=128)
    notes: list[Segment] = Field(max_length=4096)
    trace: list[Trace] = Field(max_length=9000)


def session_row(row, detailed=False):
    info = {**json.loads(row["summary"]), **{key: row[key] for key in ("id", "song_id", "title", "artist", "created_at")}}
    info["song_available"] = bool(row["song_available"])
    return {**info, **json.loads(row["detail"])} if detailed else info


SESSION_QUERY = """
    SELECT sessions.*, songs.title, songs.artist, songs.status='ready' AS song_available
    FROM sessions JOIN songs ON song_id=songs.id
"""


@app.post("/api/sessions")
def save_session(body: PracticeSession):
    if body.targetSeconds < 0.2 or body.speed not in SPEEDS or body.nearThreshold < body.threshold:
        raise HTTPException(422, "This session has no usable target notes or settings.")
    fields = body.model_dump(mode="json")
    detail = {name: fields.pop(name) for name in ("sections", "notes", "trace")}
    key = str(body.id)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM deleted_sessions WHERE id=?", (key,)).fetchone():
            raise HTTPException(410, "This practice session was deleted.")
        require_song(body.song_id, ready=True)
        db.execute(
            "INSERT OR IGNORE INTO sessions(id,song_id,summary,detail) VALUES (?,?,?,?)",
            (key, body.song_id, json.dumps(fields), json.dumps(detail)),
        )
        return session_row(db.execute(SESSION_QUERY + " WHERE sessions.id=?", (key,)).fetchone(), True)


@app.get("/api/sessions")
def sessions():
    with database() as db:
        return [session_row(row) for row in db.execute(
            SESSION_QUERY.replace("sessions.*", "sessions.id, sessions.song_id, sessions.created_at, sessions.summary")
            + " ORDER BY sessions.created_at DESC"
        )]


@app.get("/api/sessions/{session_id}")
def session(session_id: UUID):
    with database() as db:
        row = db.execute(SESSION_QUERY + " WHERE sessions.id=?", (str(session_id),)).fetchone()
        if not row:
            raise HTTPException(404, "Session not found.")
        return session_row(row, True)


@app.delete("/api/sessions/{session_id}")
def delete_session(session_id: UUID):
    key = str(session_id)
    with database() as db:
        removed = db.execute("DELETE FROM sessions WHERE id=?", (key,)).rowcount
        if removed:
            db.execute("INSERT INTO deleted_sessions(id) VALUES (?)", (key,))
    return {"ok": True}


dist = ROOT / "frontend/dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="studio")
