import json
import os
import shutil
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("SANGEETKAR_DATA", ROOT / "data")).resolve()
CACHE = Path(os.environ.get("SANGEETKAR_CACHE", ROOT / ".cache")).resolve()
SONGS = DATA / "songs"

os.environ.setdefault("DEMUCS_MLX_CACHE_DIR", str(CACHE / "models/demucs"))
os.environ.setdefault("HF_HOME", str(CACHE / "huggingface"))
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("NUMBA_CACHE_DIR", str(CACHE / "numba"))


@contextmanager
def database():
    db = sqlite3.connect(DATA / "studio.sqlite3", timeout=15)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        with db:
            yield db
    finally:
        db.close()


def init_db():
    SONGS.mkdir(parents=True, exist_ok=True)
    with database() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript("""
            CREATE TABLE IF NOT EXISTS songs (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL DEFAULT '',
                duration REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'queued',
                error TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            );
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY, song_id TEXT NOT NULL REFERENCES songs(id),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
                summary TEXT NOT NULL, detail TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS sessions_song ON sessions(song_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS deleted_sessions (
                id TEXT PRIMARY KEY
            );
            CREATE TABLE IF NOT EXISTS deleted_sections (
                song_id TEXT NOT NULL REFERENCES songs(id),
                start_ms INTEGER NOT NULL,
                PRIMARY KEY (song_id, start_ms)
            );
        """)
        for removed in SONGS.glob(".deleted-*"):
            key = removed.name.removeprefix(".deleted-")
            row = db.execute("SELECT status FROM songs WHERE id=?", (key,)).fetchone()
            if row and row["status"] != "deleted" and not (SONGS / key).exists():
                removed.rename(SONGS / key)
            else:
                shutil.rmtree(removed, ignore_errors=True)


def song_by_id(key):
    with database() as db:
        return db.execute("SELECT * FROM songs WHERE id=? AND status!='deleted'", (key,)).fetchone()


def set_status(key, status, error=None, metadata=None):
    with database() as db:
        db.execute("UPDATE songs SET status=?, error=? WHERE id=? AND status!='deleted'", (status, error, key))
        if metadata:
            title, artist, duration = metadata
            db.execute(
                "UPDATE songs SET title=coalesce(?,title), artist=?, duration=? WHERE id=? AND status!='deleted'",
                (title, artist, duration, key),
            )


def write_json(path, value):
    with NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8") as tmp:
        name = Path(tmp.name)
        try:
            json.dump(value, tmp, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            tmp.flush()
            name.replace(path)
        finally:
            name.unlink(missing_ok=True)
