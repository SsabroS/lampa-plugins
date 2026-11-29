import hmac
import json
import os
import subprocess
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="QNAP Media Info", version="1.0.0")

# Lampa Android TV uses native requests. CORS is kept for optional browser diagnostics.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET"],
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
