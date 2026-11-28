# QNAP TS-462 Media Info (FFprobe)

Small read-only metadata service for LAN Media. It returns video resolution/codec and audio-track language, title, codec and channel layout.

## Security

- The QNAP media share is mounted read-only (`/media:ro`).
- Every request requires an API key.
- Paths are normalized and restricted to the mounted media root.
- Do not forward TCP port 8787 from your router to the internet.
- The service does not expose file contents or arbitrary filesystem paths.

## Install in Container Station

1. Confirm the QNAP shared-folder path for the Public share. The default in this compose file is `/share/Public`.
2. Copy this folder to QNAP, open Container Station, and create a new application from `docker-compose.yml`.
3. Copy `.env.example` to `.env` and set a long random `FFPROBE_API_KEY`.
4. Start the application.
5. On a device in the home LAN, test:
   `http://192.168.1.62:8787/health?key=YOUR_KEY`

A successful response contains `"ok": true` and an FFprobe version.

If QNAP uses a different real path for the share, update `QNAP_PUBLIC_PATH`. Use the actual shared-folder path shown by QNAP; do not mount the same path read-write.

## Lampa settings

In **QNAP TS-462 → Дополнительные параметры** set:

- FFprobe URL: `http://192.168.1.62:8787`
- FFprobe key: the same `FFPROBE_API_KEY` value
- Show media details on focus: enabled

The plugin waits three seconds after a video card receives focus, then calls `/probe`. Without the service or with a blank URL, the plugin displays only information parsed from the filename and keeps browsing/playback available.
