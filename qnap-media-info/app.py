import hmac
import json
import os
import subprocess
import sqlite3
import time
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Header
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="QNAP Media Info", version="1.1.0")

# Lampa Android TV uses native requests. CORS is kept for optional browser diagnostics.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

MEDIA_ROOT = Path(os.environ.get("MEDIA_ROOT", "/media")).resolve()
API_KEY = os.environ.get("API_KEY", "")
MAX_OUTPUT = 1_000_000
TIMEOUT_SECONDS = 25


def check_key(value: str) -> None:
    if not API_KEY or not hmac.compare_digest(value, API_KEY):
        raise HTTPException(status_code=401, detail="Invalid or missing API key")


def safe_media_path(relative_path: str) -> Path:
    # The plugin sends paths beginning with /Public; Docker mounts Public as /media.
    clean = relative_path.replace("\\", "/").lstrip("/")
    if clean == "Public":
        clean = ""
    elif clean.startswith("Public/"):
        clean = clean[len("Public/"):]

    candidate = (MEDIA_ROOT / clean).resolve()
    try:
        candidate.relative_to(MEDIA_ROOT)
    except ValueError:
        raise HTTPException(status_code=400, detail="Path is outside the media root")

    if not candidate.is_file():
        raise HTTPException(status_code=404, detail="Media file not found")
    return candidate


@app.get("/health")
def health(key: str = Query(default="")) -> dict[str, Any]:
    check_key(key)
    try:
        version = subprocess.run(
            ["ffprobe", "-version"],
            capture_output=True,
            text=True,
            timeout=5,
            check=True,
        ).stdout.splitlines()[0]
    except Exception:
        raise HTTPException(status_code=503, detail="ffprobe is not available")
    return {"ok": True, "service": "QNAP Media Info", "ffprobe": version}


@app.get("/probe")
def probe(path: str, key: str = Query(default="")) -> dict[str, Any]:
    check_key(key)
    media_file = safe_media_path(path)

    command = [
        "ffprobe",
        "-v", "error",
        "-show_entries",
        (
            "format=format_name,duration,size,bit_rate:"
            "stream=index,codec_type,codec_name,profile,width,height,"
            "r_frame_rate,bit_rate,channels,channel_layout,sample_rate,"
            "color_transfer,color_primaries,pix_fmt:"
            "stream_tags=language,title,handler_name"
        ),
        "-of", "json",
        str(media_file),
    ]

    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=504, detail="ffprobe timed out")
    except FileNotFoundError:
        raise HTTPException(status_code=503, detail="ffprobe is not installed")

    if result.returncode != 0:
        raise HTTPException(
            status_code=422,
            detail=(result.stderr or "ffprobe could not read this file")[:500],
        )

    if len(result.stdout) > MAX_OUTPUT:
        raise HTTPException(status_code=413, detail="ffprobe response is too large")

    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError:
        raise HTTPException(status_code=502, detail="Invalid ffprobe JSON")

    streams = data.get("streams", [])
    video = [stream for stream in streams if stream.get("codec_type") == "video"]
    audio = [stream for stream in streams if stream.get("codec_type") == "audio"]
    subtitles = [stream for stream in streams if stream.get("codec_type") == "subtitle"]

    # Return only the fields the Lampa plugin uses; never expose the container's filesystem path.
    return {
        "ok": True,
        "file": media_file.name,
        "format": data.get("format", {}),
        # TorrServer/Lampa-compatible raw FFprobe stream list.
        "streams": streams,
        # Convenient grouped collections for diagnostics.
        "video": video,
        "audio": audio,
        "subtitles": subtitles,
    }


# NAS Media Progress: independent of the media filesystem and ffprobe.
PROGRESS_DB = Path(os.environ.get("PROGRESS_DB", "/app/nas-progress.sqlite3"))
BRIDGE_KEY_FILE = Path(os.environ.get("BRIDGE_KEY_FILE", "/app/bridge.key"))


def progress_db():
    conn = sqlite3.connect(str(PROGRESS_DB), timeout=10)
    conn.execute("""CREATE TABLE IF NOT EXISTS progress (
        path TEXT PRIMARY KEY, time_ms INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL, updated INTEGER NOT NULL
    )""")
    return conn


def progress_path(value):
    if not isinstance(value, str) or len(value) > 4096 or not value.startswith("/Public/"):
        raise HTTPException(400, "Invalid progress path")
    parts = value.split("/")[2:]
    if not parts or any(p in ("", ".", "..") or chr(0) in p or chr(92) in p for p in parts):
        raise HTTPException(400, "Invalid progress path")
    return value


def progress_stamp(value):
    if isinstance(value, bool):
        raise ValueError("Invalid date")
    stamp = int(value)
    if 1_000_000_000 <= stamp < 10_000_000_000:
        stamp *= 1000
    if not 1_000_000_000_000 <= stamp <= int(time.time() * 1000) + 86400000:
        raise ValueError("Invalid date")
    return stamp


def check_bridge(value):
    secret = os.environ.get("BRIDGE_KEY", "")
    if not secret:
        try:
            secret = BRIDGE_KEY_FILE.read_text(encoding="utf-8").strip()
        except OSError:
            raise HTTPException(503, "Companion key not configured")
    if not secret or not hmac.compare_digest(value, "Bearer " + secret):
        raise HTTPException(403, "Invalid companion key")


@app.post("/progress/companion")
def companion_progress(rows: list[dict[str, Any]], authorization: str = Header(default="")):
    check_bridge(authorization)
    if len(rows) > 1000:
        raise HTTPException(400, "Too many progress records")
    valid = []
    for row in rows:
        try:
            path = progress_path(row.get("path"))
            pos = int(row["time_ms"])
            duration = int(row["duration_ms"])
            stamp = progress_stamp(row["date"])
            if 0 <= pos <= duration <= 86400000 and duration > 0:
                valid.append((path, pos, duration, stamp))
        except (KeyError, ValueError, TypeError, OverflowError, HTTPException):
            continue
    conn = progress_db()
    try:
        with conn:
            conn.executemany("""INSERT INTO progress(path,time_ms,duration_ms,updated)
                VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET
                time_ms=excluded.time_ms, duration_ms=excluded.duration_ms, updated=excluded.updated
                WHERE excluded.updated > progress.updated""", valid)
        return {"ok": True, "accepted": len(valid)}
    finally:
        conn.close()


@app.get("/progress/history")
def progress_history(paths: str, key: str = Query(default="")):
    check_key(key)
    try:
        values = json.loads(paths)
        if not isinstance(values, list) or len(values) > 100:
            raise ValueError()
        values = [progress_path(p) for p in values]
    except (ValueError, TypeError):
        raise HTTPException(400, "Invalid path list")
    if not values:
        return {"ok": True, "rows": []}
    conn = progress_db()
    try:
        marks = ",".join("?" for _ in values)
        rows = conn.execute("SELECT path,time_ms,duration_ms,updated FROM progress WHERE path IN (" + marks + ")", values)
        return {"ok": True, "rows": [{"path": p, "time": t / 1000, "duration": d / 1000, "updated": u} for p,t,d,u in rows]}
    finally:
        conn.close()


@app.get("/progress/reset")
def reset_progress(path: str, updated: int = 0, key: str = Query(default="")):
    check_key(key)
    path = progress_path(path)
    stamp = int(time.time() * 1000)
    conn = progress_db()
    try:
        with conn:
            existing = conn.execute("SELECT updated FROM progress WHERE path=?", (path,)).fetchone()
            if existing:
                stamp = max(stamp, existing[0] + 1)
            conn.execute("""INSERT INTO progress(path,time_ms,duration_ms,updated) VALUES(?,0,0,?)
                ON CONFLICT(path) DO UPDATE SET time_ms=0,duration_ms=0,updated=excluded.updated""", (path,stamp))
        return {"ok": True, "updated": stamp}
    finally:
        conn.close()
