#!/usr/bin/env python3
"""Build photos.json from files in photos/ and matching videos in live/."""
from pathlib import Path
from datetime import datetime
import json
import subprocess

ROOT = Path(__file__).resolve().parent
PHOTO_DIR = ROOT / "photos"
LIVE_DIR = ROOT / "live"
VIDEO_DIR = ROOT / "videos"
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".avif"}
VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov"}

def added_date(path):
    """Return the date the image was first added to Git (used as upload date)."""
    try:
        values = subprocess.check_output(
            ["git", "log", "--diff-filter=A", "--follow", "--format=%aI", "--", str(path.relative_to(ROOT))],
            cwd=ROOT, text=True, stderr=subprocess.DEVNULL
        ).strip().splitlines()
        if values:
            return datetime.fromisoformat(values[-1]).date().isoformat()
    except (subprocess.CalledProcessError, ValueError, OSError):
        pass
    return "1970-01-01"

def main():
    entries = []
    if PHOTO_DIR.exists():
        for image in sorted(PHOTO_DIR.rglob("*"), key=lambda p: str(p).lower()):
            if not image.is_file() or image.suffix.lower() not in IMAGE_EXTENSIONS:
                continue
            relative = image.relative_to(ROOT).as_posix()
            entry = {"src": relative, "added": added_date(image)}
            # Motion video is paired by identical filename stem, case-insensitive.
            if LIVE_DIR.exists():
                matches = [
                    video for video in LIVE_DIR.rglob("*")
                    if video.is_file()
                    and video.suffix.lower() in VIDEO_EXTENSIONS
                    and video.stem.casefold() == image.stem.casefold()
                ]
                if matches:
                    entry["motion"] = matches[0].relative_to(ROOT).as_posix()
            entries.append(entry)

    if VIDEO_DIR.exists():
        for video in sorted(VIDEO_DIR.rglob("*"), key=lambda p: str(p).lower()):
            if not video.is_file() or video.suffix.lower() not in VIDEO_EXTENSIONS:
                continue
            entries.append({
                "src": video.relative_to(ROOT).as_posix(),
                "type": "video",
                "added": added_date(video)
            })

    entries.sort(key=lambda item: (item["added"], item["src"].lower()), reverse=True)

    output = ROOT / "photos.json"
    output.write_text(json.dumps(entries, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Created {output.name}: {len(entries)} photo(s)")

if __name__ == "__main__":
    main()
