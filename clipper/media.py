"""Превью клипа для редактора в приложении: лёгкое видео 360p, картинка и движение рамки по людям.

Всё делается из уже нарезанного сырого фрагмента (локальный файл — быстро) и
отправляется в Worker: видео и картинка хранятся в KV 30 дней, движение рамки —
в записи клипа (чтобы в превью было видно, как рамка поедет за людьми).
"""
from __future__ import annotations

import hashlib
import subprocess
import traceback
from pathlib import Path

import requests

from .framing import plan_crop, sample_people
from .webcam import detect_webcam

MAX_PREVIEW_MB = 20  # больше в KV класть не будем


def preview_video(src: Path, dst: Path) -> Path | None:
    """Лёгкая копия фрагмента: 360p, ~600 кбит/с, моно-звук. Минута ≈ 5 МБ."""
    try:
        subprocess.run([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(src),
            "-vf", "scale=-2:360", "-c:v", "libx264", "-preset", "veryfast", "-crf", "30",
            "-maxrate", "700k", "-bufsize", "1400k", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "64k", "-ac", "1", "-movflags", "+faststart", str(dst),
        ], check=True, timeout=300)
        if dst.stat().st_size > MAX_PREVIEW_MB * 1024 * 1024:
            return None
        return dst
    except Exception:  # noqa: BLE001 — без превью редактор покажет картинку
        traceback.print_exc()
        return None


def poster(src: Path, dst: Path, at: float) -> Path | None:
    """Кадр из середины момента, 640 px в ширину."""
    try:
        subprocess.run([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", f"{max(0.0, at):.2f}", "-i", str(src),
            "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", str(dst),
        ], check=True, timeout=60)
        return dst if dst.exists() and dst.stat().st_size > 0 else None
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        return None


def people_track(src: Path, duration: float, width: int, height: int, cfg: dict | None = None,
                 max_points: int = 240) -> list[list[float]]:
    """Где стоит рамка 9:16 «По людям» во времени: [[секунда, доля 0–1], …] (0 — у левого края)."""
    try:
        cuts: list[float] = []
        samples = sample_people(str(src), 0, duration, width, height, cuts_out=cuts)
        plan = plan_crop(samples, width, height, cfg or {}, cuts=cuts)  # на склейке рамка перескакивает
    except Exception:  # noqa: BLE001 — без детектора превью покажет рамку по центру
        traceback.print_exc()
        return []
    if plan is None or not plan.keyframes:
        return []
    span = max(1, width - plan.width)
    pts = [[round(t, 2), round(min(1.0, max(0.0, x / span)), 3)] for t, x in plan.keyframes]
    if len(pts) > max_points:
        k = len(pts) / max_points
        pts = [pts[int(i * k)] for i in range(max_points)]
    return pts


def clip_media(raw: Path, duration: float, moment: tuple[float, float], width: int, height: int,
               framing_cfg: dict, workdir: Path, name: str) -> tuple[dict, dict]:
    """Для сырого фрагмента → (поля записи клипа, файлы для загрузки {"v": видео, "p": картинка})."""
    extra = {"track": people_track(raw, duration, width, height, framing_cfg)}
    cam = detect_webcam(str(raw), duration, width, height)  # вебка поверх экрана → формат «Вебка + экран»
    if cam:
        extra["cam"] = cam
    files = {
        "v": preview_video(raw, workdir / f"{name}_preview.mp4"),
        "p": poster(raw, workdir / f"{name}_poster.jpg", (moment[0] + moment[1]) / 2),
    }
    return extra, files


def upload_media(report_url: str | None, bot_token: str, clip_id: str, kind: str, path: Path | None) -> bool:
    """Кладёт превью в Worker (POST /media). kind: v — видео, p — картинка, w — слова речи (JSON)."""
    if not report_url or not path:
        return False
    secret = hashlib.sha256(f"report:{bot_token}".encode()).hexdigest()
    try:
        r = requests.post(report_url.rsplit("/report", 1)[0] + "/media", params={"id": clip_id, "kind": kind},
                          data=path.read_bytes(), timeout=120,
                          headers={"X-Report-Secret": secret,
                                   "content-type": {"v": "video/mp4", "w": "application/json"}.get(kind, "image/jpeg")})
        return r.ok
    except requests.RequestException as e:
        print("media upload failed:", e)
        return False
