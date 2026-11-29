# QNAP TS-462 Media Info

A small, read-only FFprobe HTTP service for LAN Media.

## Deploy with Container Station

1. Open Container Station → Applications → Create.
2. Set the application name to `qnap-media-info` (or another unique name using lowercase letters, digits, hyphen or underscore).
3. Paste the contents of `docker-compose.yml` into the YAML editor.
4. Replace `REPLACE_WITH_YOUR_OWN_LONG_RANDOM_KEY` with a long random value (at least 32 characters). Save it; it will later be entered in the LAN Media plugin.
5. The container binds port 8787 to the NAS LAN IP `192.168.1.62`.
6. The media share is mounted read-only at `/media`. The host path in this example is `/share/Public`; change it if the real Public share path differs.
7. Validate the YAML, then create the application.

This version deliberately uses the official `python:3.12-alpine` image and installs FFmpeg/FFprobe plus the small Python API when the container starts. It does not use the Compose `build:` feature because the integrated Container Station application wizard may not support a remote Git build context. The NAS needs internet access during first startup to download packages and the app.py file.

## Test

Open this from a device on the home LAN:

`http://192.168.1.62:8787/health?key=YOUR_API_KEY`

A successful response contains `"ok": true` and the FFprobe version.

Do not forward port 8787 from your router to the internet.

## API

- `GET /health?key=...` — service health and FFprobe version.
- `GET /probe?path=/Public/path/to/video.mkv&key=...` — FFprobe metadata, including a raw `streams` array and grouped video/audio/subtitle arrays.

The service is deployed separately from the Lampa plugin. The next plugin update must connect to this API before media details appear in Lampa.
