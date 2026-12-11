"""Точка входа обработки одного стримера.

    python -m clipper.run --streamer xqc [--settings '{"max_clips": 5}'] [--report-url URL]

Нужны переменные окружения: TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET,
TELEGRAM_BOT_TOKEN, TELEGRAM_OWNER_ID. Работает одинаково на GitHub Actions и на VPS.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import sys
import tempfile
import traceback
from pathlib import Path

import requests

from .config import load_config, streamer_settings
from .detect import Moment, select_viewer_clips
from .render import probe, render_vertical
from .telegram import Telegram, esc
from .twitch import Twitch, download_clip, vod_stream_url, vod_timecode


def env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"Не задана переменная окружения {name} (см. README: GitHub Secrets)")
    return value


def caption_for(idx: int, total: int, display: str, m: Moment) -> str:
    c = m.clip
    lines = [f"<b>#{idx}/{total} · {esc(display)}</b> · 👁 {c.get('view_count', 0):,}".replace(",", " ")]
    if c.get("title"):
        lines.append(f"«{esc(c['title'])}»")
    lines.append(f"⏱ {m.duration:.0f} с · ✂️ клип от {esc(c.get('creator_name', '?'))}"
                 + (f" (+{m.merged - 1} похожих)" if m.merged > 1 else ""))
    if c.get("video_id") and c.get("vod_offset") is not None:
        t = vod_timecode(int(c["vod_offset"]))
        lines.append(f'📍 <a href="https://www.twitch.tv/videos/{c["video_id"]}?t={t}">VOD {t}</a>')
    lines.append(f'🔗 <a href="{c["url"]}">оригинальный клип</a>')
    return "\n".join(lines)


def render_from_vod(m: Moment, out: Path, vod_urls: dict, layout: str, render_cfg: dict) -> bool:
    """Режет момент прямо из записи стрима: там нет субтитров, которые Twitch
    впечатывает в клипы. False — записи нет (удалена, только для подписчиков и т. п.)."""
    video_id, offset = m.clip.get("video_id"), m.clip.get("vod_offset")
    if not video_id or offset is None:
        return False
    if video_id not in vod_urls:
        try:
            vod_urls[video_id] = vod_stream_url(video_id)
        except Exception as e:  # noqa: BLE001 — любая ошибка = записи нет, берём клип
            print(f"VOD {video_id} недоступен: {e}")
            vod_urls[video_id] = None
    url = vod_urls[video_id]
    if not url:
        return False
    try:
        render_vertical(url, out, float(offset) + m.start, m.duration, layout, render_cfg)
        return True
    except Exception as e:  # noqa: BLE001
        print(f"Не вышло вырезать из VOD {video_id}: {e}")
        return False


def report(url: str | None, bot_token: str, streamer: str, clips: int) -> None:
    if not url:
        return
    secret = hashlib.sha256(f"report:{bot_token}".encode()).hexdigest()
    try:
        requests.post(url, json={"streamer": streamer, "clips": clips},
                      headers={"X-Report-Secret": secret}, timeout=20)
    except requests.RequestException as e:
        print("report failed:", e)


def process(login: str, settings_json: str | None, report_url: str | None, workdir: Path) -> int:
    config = load_config()
    settings = streamer_settings(config, settings_json)
    clip_cfg = config.get("clips", {})
    tg = Telegram(env("TELEGRAM_BOT_TOKEN"), env("TELEGRAM_OWNER_ID"))
    tw = Twitch(env("TWITCH_CLIENT_ID"), env("TWITCH_CLIENT_SECRET"))

    user = tw.user(login)
    if not user:
        tg.message(f"❌ Канал <b>{esc(login)}</b> не найден на Twitch.")
        return 0
    display = user["display_name"]

    stream, has_vod = tw.last_stream(user["id"], clip_cfg.get("no_vod_lookback_hours", 48))
    clips = tw.clips(user["id"], stream.started, stream.ended)
    moments = select_viewer_clips(clips, settings, clip_cfg.get("merge_window_sec", 30))

    when = stream.started.strftime("%d.%m %H:%M UTC")
    if has_vod:
        head = f'🎬 <b>{esc(display)}</b> — стрим от {when}: <a href="{stream.vod_url}">{esc(stream.title)}</a>'
    else:
        head = (f"🎬 <b>{esc(display)}</b> — запись (VOD) не найдена: удалена, только для подписчиков "
                f"или стримы не сохраняются. Беру клипы зрителей за последние "
                f"{clip_cfg.get('no_vod_lookback_hours', 48)} ч.")
    if not moments:
        tg.message(head + f"\n\nКлипов зрителей длиннее {settings['min_len']} с не нашлось "
                          f"(всего клипов: {len(clips)}).")
        return 0
    fmt = "в горизонтальном формате" if settings.get("layout") == "original" else "в вертикальном формате"
    tg.message(head + f"\n\nКлипов зрителей: {len(clips)}. Присылаю топ-{len(moments)} {fmt}.")

    sent = 0
    vod_urls: dict[str, str | None] = {}
    layout, render_cfg = settings.get("layout", "crop"), config.get("render", {})
    for idx, m in enumerate(moments, 1):
        try:
            out = workdir / f"{idx:02d}_{login}_{m.clip['id']}.mp4"
            note = ""
            if not render_from_vod(m, out, vod_urls, layout, render_cfg):
                # Запасной путь: файл самого клипа. В него Twitch впечатывает субтитры,
                # если автор клипа их включил, — чистой версии у клипа нет.
                src = download_clip(m.clip["url"], workdir / "src", m.clip["id"])
                info = probe(src)
                if info["width"] <= info["height"]:
                    raise RuntimeError("Twitch отдал только вертикальную версию клипа, пропускаю")
                render_vertical(src, out, m.start, m.duration, layout, render_cfg)
                note = "\n⚠️ Взято из клипа, а не из записи стрима: возможны титры автора клипа."
            dims = probe(out)
            tg.video(out, caption_for(idx, len(moments), display, m) + note,
                     width=dims["width"], height=dims["height"], duration=m.duration)
            sent += 1
        except Exception as e:  # один сломанный клип не должен останавливать остальные
            traceback.print_exc()
            tg.message(f"⚠️ Клип #{idx} ({esc(m.clip.get('url'))}) не получился: {esc(str(e)[:300])}")
    report(report_url, os.environ.get("TELEGRAM_BOT_TOKEN", ""), login, sent)
    tg.message(f"✅ {esc(display)}: готово, отправлено {sent} из {len(moments)}.")
    return sent


def main() -> None:
    p = argparse.ArgumentParser(description="Нарезка клипов одного стримера")
    p.add_argument("--streamer", required=True, help="ник на Twitch")
    p.add_argument("--settings", default="", help="JSON с настройками стримера")
    p.add_argument("--report-url", default="", help="куда сообщить итог (Worker /report)")
    p.add_argument("--workdir", default="", help="папка для временных файлов")
    a = p.parse_args()
    login = a.streamer.strip().lower().lstrip("@")
    workdir = Path(a.workdir) if a.workdir else Path(tempfile.mkdtemp(prefix="clipper_"))
    workdir.mkdir(parents=True, exist_ok=True)
    process(login, a.settings or None, a.report_url or None, workdir)


if __name__ == "__main__":
    main()
