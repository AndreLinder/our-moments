#!/usr/bin/env python3
"""Build photos.json from files in photos/ and matching videos in live/."""
from pathlib import Path
import json

ROOT = Path(__file__).resolve().parent
PHOTO_DIR = ROOT / "photos"
LIVE_DIR = ROOT / "live"
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".avif"}
VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov"}

def main():
    entries = []
    if PHOTO_DIR.exists():
        for image in sorted(PHOTO_DIR.rglob("*"), key=lambda p: str(p).lower()):
            if not image.is_file() or image.suffix.lower() not in IMAGE_EXTENSIONS:
                continue
            relative = image.relative_to(ROOT).as_posix()
            entry = {"src": relative}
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

    output = ROOT / "photos.json"
    output.write_text(json.dumps(entries, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Created {output.name}: {len(entries)} photo(s)")

if __name__ == "__main__":
    main()
