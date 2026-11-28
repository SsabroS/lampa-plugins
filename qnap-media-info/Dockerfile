FROM python:3.12-alpine

RUN apk add --no-cache ffmpeg     && pip install --no-cache-dir "fastapi>=0.115,<1" "uvicorn[standard]>=0.34,<1"

WORKDIR /app
COPY app.py /app/app.py

ENV MEDIA_ROOT=/media
ENV API_KEY=
ENV PORT=8787

EXPOSE 8787
CMD ["sh", "-c", "uvicorn app:app --host 0.0.0.0 --port ${PORT}"]
