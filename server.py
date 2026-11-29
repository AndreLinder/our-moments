import os
import time
import threading
from datetime import datetime
from pathlib import PurePosixPath
from urllib.parse import quote

import requests
from flask import Flask, Response, jsonify, request, send_from_directory, stream_with_context

ROOT = os.path.dirname(os.path.abspath(__file__))
API = "https://cloud-api.yandex.net/v1/disk/public/resources"
PUBLIC_KEY = os.environ.get("YANDEX_PUBLIC_KEY", "").strip()
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".avif"}
VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov"}
FOLDERS = ("photos", "videos", "live")
SESSION = requests.Session()
SESSION.headers.update({"User-Agent": "OurMomentsGallery/1.0"})
app = Flask(__name__, static_folder=None)

# In-memory manifest cache: avoids recursively listing Yandex Disk on every visit.
MANIFEST_CACHE_TTL = int(os.environ.get("MANIFEST_CACHE_TTL", "300"))
_manifest_cache = {"data": None, "created_at": 0.0}
_manifest_lock = threading.Lock()


class YandexDiskError(Exception):
    pass


def api_get(url, params=None):
    try:
        response = SESSION.get(url, params=params, timeout=(8, 25))
    except requests.RequestException as exc:
        raise YandexDiskError("Не удалось связаться с API Яндекс Диска") from exc
    if not response.ok:
        try:
            detail = response.json().get("message") or response.json().get("description")
        except (ValueError, AttributeError):
            detail = response.text[:200]
        raise YandexDiskError(f"Яндекс Диск ответил {response.status_code}: {detail}")
    try:
        return response.json()
    except ValueError as exc:
        raise YandexDiskError("Яндекс Диск вернул некорректный ответ") from exc


def list_folder(path):
    """List a public folder recursively, preserving its relative path."""
    items = []
    offset = 0
    while True:
        data = api_get(API, {
            "public_key": PUBLIC_KEY,
            "path": path,
            "limit": 1000,
            "offset": offset,
            "sort": "name",
            "preview_size": "500x500",
            "preview_crop": "false",
        })
        embedded = data.get("_embedded") or {}
        page = embedded.get("items") or []
        for item in page:
            item_path = path.rstrip("/") + "/" + item.get("name", "")
            if item.get("type") == "dir":
                items.extend(list_folder(item_path))
            elif item.get("type") == "file":
                item["_relative_path"] = item_path
                items.append(item)
        offset += len(page)
        total = embedded.get("total", len(page))
        if not page or offset >= total:
            break
    return items


def iso_date(item):
    value = item.get("created") or item.get("modified") or ""
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).date().isoformat()
    except (ValueError, TypeError):
        return "1970-01-01"


def build_manifest():
    if not PUBLIC_KEY:
        raise YandexDiskError("Не задана переменная окружения YANDEX_PUBLIC_KEY")
    all_files = {}
    for folder in FOLDERS:
        for item in list_folder("/" + folder):
            all_files[folder] = all_files.get(folder, []) + [item]

    live_by_stem = {}
    for item in all_files.get("live", []):
        path = item["_relative_path"]
        suffix = PurePosixPath(path).suffix.lower()
        if suffix in VIDEO_EXTENSIONS:
            live_by_stem[PurePosixPath(path).stem.casefold()] = path

    entries = []
    for item in all_files.get("photos", []):
        path = item["_relative_path"]
        if PurePosixPath(path).suffix.lower() not in IMAGE_EXTENSIONS:
            continue
        entry = {
            "src": "/media?path=" + quote(path, safe="/"),
            "thumb": item.get("preview") or None,
            "added": iso_date(item),
            "type": "photo",
        }
        motion = live_by_stem.get(PurePosixPath(path).stem.casefold())
        if motion:
            entry["motion"] = "/media?path=" + quote(motion, safe="/")
        entries.append(entry)

    for item in all_files.get("videos", []):
        path = item["_relative_path"]
        if PurePosixPath(path).suffix.lower() not in VIDEO_EXTENSIONS:
            continue
        entries.append({
            "src": "/media?path=" + quote(path, safe="/"),
            "type": "video",
            "added": iso_date(item),
        })

    entries.sort(key=lambda item: (item["added"], item["src"]), reverse=True)
    return entries


@app.get("/api/health")
def health():
    return jsonify({"ok": True, "configured": bool(PUBLIC_KEY)})


@app.get("/api/photos")
def photos():
    now = time.monotonic()
    cached = _manifest_cache["data"]
    if cached is not None and now - _manifest_cache["created_at"] < MANIFEST_CACHE_TTL:
        response = jsonify(cached)
        response.headers["Cache-Control"] = "public, max-age=60"
        response.headers["X-Manifest-Cache"] = "HIT"
        return response

    # Only one request rebuilds the manifest; concurrent visitors wait for it.
    with _manifest_lock:
        now = time.monotonic()
        cached = _manifest_cache["data"]
        if cached is not None and now - _manifest_cache["created_at"] < MANIFEST_CACHE_TTL:
            response = jsonify(cached)
            response.headers["Cache-Control"] = "public, max-age=60"
            response.headers["X-Manifest-Cache"] = "HIT"
            return response
        try:
            manifest = build_manifest()
            _manifest_cache["data"] = manifest
            _manifest_cache["created_at"] = time.monotonic()
            response = jsonify(manifest)
            response.headers["Cache-Control"] = "public, max-age=60"
            response.headers["X-Manifest-Cache"] = "MISS"
            return response
        except YandexDiskError as exc:
            # Keep the last good album available during temporary Yandex API failures.
            if cached is not None:
                response = jsonify(cached)
                response.headers["Cache-Control"] = "public, max-age=30"
                response.headers["X-Manifest-Cache"] = "STALE"
                return response
            return jsonify({"error": str(exc)}), 502


@app.get("/media")
def media():
    if not PUBLIC_KEY:
        return jsonify({"error": "YANDEX_PUBLIC_KEY не настроен"}), 503
    path = request.args.get("path", "")
    parts = PurePosixPath(path).parts
    if not parts or parts[0] != "/" or len(parts) < 2 or parts[1] not in FOLDERS:
        return jsonify({"error": "Недопустимый путь к файлу"}), 400
    if any(part in ("..", ".") for part in parts):
        return jsonify({"error": "Недопустимый путь к файлу"}), 400

    upstream = None
    try:
        data = api_get(API + "/download", {"public_key": PUBLIC_KEY, "path": path})
        href = data.get("href")
        if not href:
            raise YandexDiskError("Яндекс Диск не вернул ссылку на скачивание")

        headers = {}
        if request.headers.get("Range"):
            headers["Range"] = request.headers["Range"]
        upstream = SESSION.get(href, headers=headers, stream=True, timeout=(10, 60))
        if upstream.status_code not in (200, 206):
            detail = upstream.text[:300]
            upstream.close()
            return jsonify({"error": f"Не удалось получить файл с Яндекс Диска: HTTP {upstream.status_code} {detail}"}), 502

        response_headers = {
            "Content-Type": upstream.headers.get("Content-Type", "application/octet-stream"),
            "Content-Disposition": "inline",
            "Cache-Control": "public, max-age=300",
        }
        for header in ("Content-Length", "Content-Range", "Accept-Ranges"):
            if header in upstream.headers:
                response_headers[header] = upstream.headers[header]

        def generate():
            try:
                for chunk in upstream.iter_content(chunk_size=64 * 1024):
                    if chunk:
                        yield chunk
            finally:
                upstream.close()

        return Response(
            stream_with_context(generate()),
            status=upstream.status_code,
            headers=response_headers,
        )
    except requests.RequestException as exc:
        if upstream is not None:
            upstream.close()
        return jsonify({"error": "Ошибка передачи файла с Яндекс Диска: " + str(exc)}), 502
    except YandexDiskError as exc:
        return jsonify({"error": str(exc)}), 502


@app.get("/")
def index():
    return send_from_directory(ROOT, "index.html")


@app.get("/<path:filename>")
def static_files(filename):
    if filename.startswith(("api/", "media")) or filename == "server.py":
        return "Not found", 404
    return send_from_directory(ROOT, filename)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "10000")))
