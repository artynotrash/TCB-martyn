"""Образец монтажа: скачать ролик (ссылка TikTok / Shorts / Reels через yt-dlp или видео,
присланное боту в Telegram), ужать и отдать Worker'у — там ИИ разберёт стиль и запомнит его.

Запуск (GitHub Actions, learn.yml): IN_REF='{"id":"r…","url":"…"}' или '{"id":"r…","file_id":"…"}',
IN_REPORT_URL — адрес Worker'а (…/report), TELEGRAM_BOT_TOKEN — для скачивания из Telegram и подписи.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import requests

MAX_SECONDS = 180


def base_url(report_url: str) -> str:
    u = report_url.rstrip("/")
    return u[: -len("/report")] if u.endswith("/report") else u


def secret(token: str) -> str:
    return hashlib.sha256(f"report:{token}".encode()).hexdigest()


def download(ref: dict, token: str, work: Path) -> Path:
    work.mkdir(parents=True, exist_ok=True)
    if ref.get("url"):
        subprocess.run(
            ["yt-dlp", "--no-progress", "--no-playlist", "--retries", "3", "--max-filesize", "300M",
             "-f", "best[height<=1080][ext=mp4]/best[ext=mp4]/best", "-o", str(work / "src.%(ext)s"), ref["url"]],
            check=True, timeout=600,
        )
    elif ref.get("file_id"):
        api = f"https://api.telegram.org/bot{token}"
        info = requests.post(f"{api}/getFile", json={"file_id": ref["file_id"]}, timeout=60).json()
        if not info.get("ok"):
            raise RuntimeError(f"Telegram getFile: {info.get('description', info)}")
        r = requests.get(f"https://api.telegram.org/file/bot{token}/{info['result']['file_path']}", timeout=300)
        r.raise_for_status()
        (work / "src.mp4").write_bytes(r.content)
    else:
        raise RuntimeError("нет ни ссылки, ни файла")
    files = [p for p in work.glob("src.*") if p.suffix not in (".part", ".ytdl")]
    if not files:
        raise RuntimeError("ролик не скачался")
    return files[0]


def shrink(src: Path, dst: Path) -> Path:
    """Маленькая копия для ИИ: до 3 минут, ~640 px по длинной стороне, со звуком."""
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-t", str(MAX_SECONDS),
         "-vf", "scale='if(gt(iw,ih),640,-2)':'if(gt(iw,ih),-2,640)'", "-r", "30",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-c:a", "aac", "-b:a", "64k", "-ac", "1",
         "-movflags", "+faststart", str(dst)],
        check=True, timeout=600,
    )
    return dst


def main() -> int:
    ref = json.loads(os.environ.get("IN_REF") or "{}")
    token = os.environ["TELEGRAM_BOT_TOKEN"]
    url = base_url(os.environ["IN_REPORT_URL"]) + "/ref"
    headers = {"X-Report-Secret": secret(token)}
    try:
        video = shrink(download(ref, token, Path("work")), Path("work/ref.mp4"))
    except Exception as e:  # noqa: BLE001 — любую ошибку скачивания показываем владельцу
        msg = str(e)
        if isinstance(e, subprocess.CalledProcessError):
            msg = "не удалось скачать ролик по ссылке (закрытый аккаунт, удалён или сайт не отдаёт видео)"
        print("download failed:", e, file=sys.stderr)
        requests.post(url, params={"id": ref.get("id", ""), "error": msg[:200]}, headers=headers, data=b"", timeout=60)
        return 1
    print(f"video {video.stat().st_size // 1024} KB → {url}")
    r = requests.post(url, params={"id": ref.get("id", "")}, headers={**headers, "content-type": "video/mp4"},
                      data=video.read_bytes(), timeout=900)
    print(r.status_code, r.text[:1000])
    return 0 if r.ok and r.json().get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
