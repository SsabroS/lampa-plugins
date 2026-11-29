# QNAP TS-462 Media Info

A small, read-only FFprobe HTTP service for LAN Media.

## Deploy with Container Station

1. Open Container Station.
2. For Container Station 2: choose **Create → Create Application**. For Container Station 3: choose **Applications → Create**.
3. Set the application name to `qnap-media-info`.
4. Paste the contents of `docker-compose.yml` into the YAML editor.
5. Replace `CHANGE_THIS_TO_A_LONG_RANDOM_TOKEN` in `API_KEY` with a long random value (at least 32 characters). Keep it; the same value will be entered in the Lampa plugin when integration is enabled.
6. The compose file mounts `/share/Public` read-only. If the QNAP shared-folder path is different, replace that left-hand path with the actual host path.
7. Validate the YAML and create the application.

Container Station builds the image from the public GitHub repository. It must be able to reach GitHub, Docker Hub, Alpine package repositories, and PyPI during the first build.

## Test

From a device on the home LAN, open:

`http://192.168.1.62:8787/health?key=YOUR_API_KEY`

A successful response contains `"ok": true` and the FFprobe version.

Do not forward TCP port 8787 from the router to the internet. The media share is mounted read-only.

## API

- `GET /health?key=...` — service health and FFprobe version.
- `GET /probe?path=/Public/path/to/video.mkv&key=...` — FFprobe metadata, including a raw `streams` array and grouped video/audio/subtitle arrays.

The service is deployed separately from the Lampa plugin. The next plugin update must connect to this API before the media details appear in Lampa.
