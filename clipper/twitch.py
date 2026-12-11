"""Twitch Helix API: пользователь, последний стрим (VOD), клипы зрителей; скачивание клипа."""
from __future__ import annotations

import re
import subprocess
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

HELIX = "https://api.twitch.tv/helix"
# Лучший горизонтальный вариант клипа; вертикальный "portrait" от Twitch исключён.
CLIP_FORMAT = "best[format_id!*=portrait][ext=mp4]/best[format_id!*=portrait]"
# Запись стрима (VOD): видео не выше 1080p.
VOD_FORMAT = "best[height<=1080][vcodec!=none]/best[vcodec!=none]"


def raw_format(height: int) -> str:
    """Поток записи для сырых фрагментов: не выше height и 30 к/с — в разы быстрее,
    чем 1080p60 (готовый клип из редактора всё равно режется в полном качестве)."""
    if not height:
        return VOD_FORMAT
    return (f"best[height<={height}][fps<=30][vcodec!=none]/best[height<={height}][vcodec!=none]/"
            "best[vcodec!=none]")


def parse_twitch_duration(text: str) -> int:
    """'3h21m5s' -> секунды."""
    total = 0
    for value, unit in re.findall(r"(\d+)([hms])", text or ""):
        total += int(value) * {"h": 3600, "m": 60, "s": 1}[unit]
    return total


def parse_time(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def vod_timecode(seconds: int) -> str:
    seconds = max(0, int(seconds))
    return f"{seconds // 3600}h{seconds % 3600 // 60:02d}m{seconds % 60:02d}s"


@dataclass
class Stream:
    """Последний стрим: окно времени, по которому ищем клипы."""

    started: datetime
    ended: datetime
    title: str = ""
    video_id: str | None = None
    vod_url: str | None = None


class Twitch:
    def __init__(self, client_id: str, client_secret: str):
        self.client_id = client_id
        self.client_secret = client_secret
        self.session = requests.Session()
        self._token: str | None = None

    def _auth(self) -> None:
        resp = self.session.post(
            "https://id.twitch.tv/oauth2/token",
            data={
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "grant_type": "client_credentials",
            },
            timeout=30,
        )
        resp.raise_for_status()
        self._token = resp.json()["access_token"]

    def get(self, path: str, **params) -> dict:
        if not self._token:
            self._auth()
        for attempt in range(2):
            resp = self.session.get(
                f"{HELIX}/{path}",
                params=params,
                headers={"Client-Id": self.client_id, "Authorization": f"Bearer {self._token}"},
                timeout=30,
            )
            if resp.status_code == 401 and attempt == 0:
                self._auth()
                continue
            resp.raise_for_status()
            return resp.json()
        raise RuntimeError("Twitch auth failed")

    def user(self, login: str) -> dict | None:
        data = self.get("users", login=login).get("data", [])
        return data[0] if data else None

    def last_stream(self, user_id: str, lookback_hours: int = 48) -> tuple[Stream, bool]:
        """Возвращает (стрим, есть_ли_VOD). Без VOD — окно за последние lookback_hours часов."""
        data = self.get("videos", user_id=user_id, type="archive", first=1).get("data", [])
        now = datetime.now(timezone.utc)
        if data:
            v = data[0]
            started = parse_time(v["created_at"])
            ended = started + timedelta(seconds=parse_twitch_duration(v["duration"]))
            return Stream(started, ended, v.get("title", ""), v["id"], v["url"]), True
        return Stream(now - timedelta(hours=lookback_hours), now), False

    def clips(self, broadcaster_id: str, started: datetime, ended: datetime, limit: int = 300) -> list[dict]:
        """Клипы зрителей, созданные во время стрима (+ 6 ч после — клипы из записи)."""
        end = min(ended + timedelta(hours=6), datetime.now(timezone.utc))
        out: list[dict] = []
        cursor = None
        while len(out) < limit:
            params = dict(broadcaster_id=broadcaster_id, started_at=iso(started), ended_at=iso(end), first=100)
            if cursor:
                params["after"] = cursor
            page = self.get("clips", **params)
            out.extend(page.get("data", []))
            cursor = (page.get("pagination") or {}).get("cursor")
            if not cursor or not page.get("data"):
                break
        return out


def download_clip(clip_url: str, dest_dir: Path, name: str) -> Path:
    """Скачивает клип в лучшем качестве через yt-dlp.

    Берётся только обычный горизонтальный вариант: у Twitch есть ещё свой
    вертикальный (format_id "portrait-…") с автоматической обрезкой и
    впечатанными субтитрами — он нам не нужен.
    """
    dest_dir.mkdir(parents=True, exist_ok=True)
    template = str(dest_dir / f"{name}.%(ext)s")
    subprocess.run(
        [
            "yt-dlp", "--no-progress", "--no-playlist", "--retries", "5",
            "-f", CLIP_FORMAT, "-o", template, clip_url,
        ],
        check=True,
    )
    files = sorted(dest_dir.glob(f"{name}.*"))
    if not files:
        raise RuntimeError(f"yt-dlp ничего не скачал: {clip_url}")
    return files[0]


def vod_stream_url(video_id: str, fmt: str = VOD_FORMAT) -> str:
    """Прямая ссылка на поток записи стрима (HLS). ffmpeg читает из неё только нужный отрезок."""
    out = subprocess.run(
        ["yt-dlp", "--no-playlist", "-g", "-f", fmt, f"https://www.twitch.tv/videos/{video_id}"],
        check=True, capture_output=True, text=True, timeout=120,
    ).stdout.strip().splitlines()
    if not out:
        raise RuntimeError("yt-dlp не вернул ссылку на запись")
    return out[0]


def vod_audio_url(video_id: str) -> str:
    """Ссылка только на звук записи стрима — для анализа громкости (в разы меньше видео)."""
    out = subprocess.run(
        ["yt-dlp", "--no-playlist", "-g", "-f", "Audio_Only/bestaudio/worst",
         f"https://www.twitch.tv/videos/{video_id}"],
        check=True, capture_output=True, text=True, timeout=120,
    ).stdout.strip().splitlines()
    if not out:
        raise RuntimeError("yt-dlp не вернул ссылку на звук записи")
    return out[0]


def download_chat(video_id: str, dest: Path, timeout: int = 1800) -> Path:
    """Чат записи стрима через TwitchDownloaderCLI (ставится в workflow; путь — TWITCH_DOWNLOADER)."""
    import os
    cli = os.environ.get("TWITCH_DOWNLOADER", "TwitchDownloaderCLI")
    dest.unlink(missing_ok=True)
    subprocess.run([cli, "chatdownload", "--id", str(video_id), "-o", str(dest)],
                   check=True, timeout=timeout, stdout=subprocess.DEVNULL)
    if not dest.exists():
        raise RuntimeError("TwitchDownloaderCLI не создал файл чата")
    return dest


def parse_chat(path: Path) -> list[tuple[float, str]]:
    """JSON чата TwitchDownloader → [(секунда от начала записи, текст)]."""
    import json
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    out = []
    for c in data.get("comments", []):
        t = c.get("content_offset_seconds")
        msg = c.get("message") or {}
        text = msg.get("body")
        if text is None:
            text = "".join(fr.get("text", "") for fr in msg.get("fragments") or [])
        if t is not None:
            out.append((float(t), text or ""))
    out.sort()
    return out
