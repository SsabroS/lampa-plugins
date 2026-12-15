#!/usr/bin/env python3
"""Shared LAN-only TMDB poster cache. No credentials or media file access."""
import hashlib
import os
import re
import tempfile
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

CACHE = Path(os.environ.get("POSTER_CACHE", "/cache"))
CACHE.mkdir(parents=True, exist_ok=True)
VALID = re.compile(r"^/poster/([A-Za-z0-9_-]{1,160}\.(?:jpg|jpeg|png|webp))$", re.I)
MAX_BYTES = 3 * 1024 * 1024
SLOTS = threading.BoundedSemaphore(4)
LOCKS = [threading.Lock() for _ in range(64)]
MIMES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}

def get_poster(name):
    target = CACHE / name
    lock = LOCKS[int(hashlib.sha256(name.encode()).hexdigest()[:8], 16) % len(LOCKS)]
    with lock:
        if target.is_file() and 0 < target.stat().st_size <= MAX_BYTES:
            return target, "HIT"
        with SLOTS:
            req = urllib.request.Request("https://image.tmdb.org/t/p/w500/" + name,
                                         headers={"User-Agent": "NASPosterCache/1.0"})
            with urllib.request.urlopen(req, timeout=8) as response:
                if response.headers.get_content_type() not in MIMES.values():
                    raise ValueError("Not an image")
                data = response.read(MAX_BYTES + 1)
            if not data or len(data) > MAX_BYTES:
                raise ValueError("Image too large or empty")
            fd, temp = tempfile.mkstemp(prefix=".poster-", dir=CACHE)
            try:
                with os.fdopen(fd, "wb") as file:
                    file.write(data)
                os.replace(temp, target)
            finally:
                if os.path.exists(temp):
                    os.unlink(temp)
        return target, "MISS"

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            body = b'{"ok":true,"service":"NAS Poster Cache"}'
            self.send_response(200)
            self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        match = VALID.fullmatch(self.path)
        if not match:
            self.send_error(404)
            return
        try:
            file, result = get_poster(match.group(1))
            content = file.read_bytes()
        except urllib.error.HTTPError as error:
            self.send_error(404 if error.code == 404 else 502)
            return
        except (OSError, ValueError):
            self.send_error(502)
            return
        etag = '"' + hashlib.sha256(content).hexdigest() + '"'
        self.send_response(304 if self.headers.get("If-None-Match") == etag else 200)
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", "public, max-age=2592000, immutable")
        self.send_header("X-Poster-Cache", result)
        self.send_header("Access-Control-Allow-Origin", "*")
        if self.headers.get("If-None-Match") != etag:
            self.send_header("Content-Type", MIMES[file.suffix.lower()])
            self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if self.headers.get("If-None-Match") != etag:
            self.wfile.write(content)

if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8789), Handler).serve_forever()
