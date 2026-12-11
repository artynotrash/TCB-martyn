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
import time
import traceback
from collections import Counter
from pathlib import Path

import requests

from .config import load_config, streamer_settings
from .detect import (Candidate, Event, Moment, chat_events, loudness_events, loudness_series,
                     merge_candidates, select_viewer_clips, viewer_clip_events)
from .framing import plan_crop, sample_people
from .render import probe, render_vertical
from .speech import Transcriber, snap_bounds, transcript_text
from .telegram import Telegram, esc
from .twitch import (Twitch, download_chat, download_clip, parse_chat, vod_audio_url, vod_stream_url,
                     vod_timecode)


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


def report(url: str | None, bot_token: str, streamer: str, clips: int, video_id: str | None = None) -> None:
    """Сообщает Worker'у итог: для /status и чтобы автозапуск не обработал этот стрим ещё раз."""
    if not url:
        return
    secret = hashlib.sha256(f"report:{bot_token}".encode()).hexdigest()
    try:
        requests.post(url, json={"streamer": streamer, "clips": clips, "video_id": video_id},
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

    if settings.get("mode") == "top":
        # /topN и кнопка «Топ»: только клипы зрителей этого стрима, по просмотрам.
        # Стрим не помечаем обработанным — автозапуск всё равно сделает полную нарезку.
        sent = process_top(tg, display, stream, has_vod, clips, settings, config, workdir)
        report(report_url, os.environ.get("TELEGRAM_BOT_TOKEN", ""), login, sent, None)
        return sent

    sent, video_id = 0, None
    if has_vod:
        try:
            vod_url = vod_stream_url(stream.video_id)
        except Exception as e:  # noqa: BLE001 — запись только для подписчиков, удалена и т. п.
            print("VOD недоступен:", e)
            vod_url = None
            has_vod = False
        if vod_url:
            sent = process_vod(tg, display, stream, clips, vod_url, settings, config, workdir)
            video_id = stream.video_id
    if not has_vod:
        sent = process_clips_only(tg, display, stream, clips, settings, config, workdir)
    report(report_url, os.environ.get("TELEGRAM_BOT_TOKEN", ""), login, sent, video_id)
    return sent


# ---------------------------------------------------------------------------
# Этап 2: моменты из записи стрима

def vod_link(video_id: str, seconds: float) -> str:
    t = vod_timecode(int(seconds))
    return f'<a href="https://www.twitch.tv/videos/{video_id}?t={t}">VOD {t}</a>'


def find_candidates(tg: Telegram, stream, clips: list[dict], settings: dict, config: dict,
                    workdir: Path) -> tuple[list[Candidate], list[str]]:
    """Собирает события всех сигналов и возвращает кандидатов + заметки о том, что не сработало."""
    weights = config.get("signals", {})
    duration = (stream.ended - stream.started).total_seconds()
    events: list[Event] = []
    notes: list[str] = []

    events += viewer_clip_events(clips, stream.video_id, float(weights.get("viewer_clips", 3.0)))

    t0 = time.time()
    try:
        chat_file = download_chat(stream.video_id, workdir / "chat.json")
        messages = parse_chat(chat_file)
        events += chat_events(messages, duration, config.get("chat", {}), float(weights.get("chat_spike", 2.0)))
        print(f"чат: {len(messages)} сообщений за {time.time() - t0:.0f} с")
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        notes.append(f"чат не скачался ({str(e)[:80]})")

    t0 = time.time()
    try:
        db = loudness_series(vod_audio_url(stream.video_id))
        events += loudness_events(db, config.get("loudness", {}), float(weights.get("loudness", 1.0)))
        print(f"громкость: {len(db) / 2 / 3600:.1f} ч звука за {time.time() - t0:.0f} с")
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        notes.append(f"громкость не посчиталась ({str(e)[:80]})")

    kinds = Counter(e.kind for e in events)
    print("события:", dict(kinds))
    candidates = merge_candidates(events, settings, config.get("clips", {}).get("merge_window_sec", 30))
    # «пустые» моменты, где сработала только громкость и слабо, не берём
    min_score = float(config.get("signals", {}).get("min_score", 1.0))
    candidates = [c for c in candidates if c.score >= min_score]
    return candidates, notes


def process_vod(tg: Telegram, display: str, stream, clips: list[dict], vod_url: str, settings: dict,
                config: dict, workdir: Path) -> int:
    when = stream.started.strftime("%d.%m %H:%M UTC")
    horizontal = settings.get("layout") == "original"
    tg.message(f'🎬 <b>{esc(display)}</b> — стрим от {when}: <a href="{stream.vod_url}">{esc(stream.title)}</a>\n'
               "Ищу моменты по клипам зрителей, чату и громкости. Это займёт 10–30 минут.")

    candidates, notes = find_candidates(tg, stream, clips, settings, config, workdir)
    top = candidates[: settings["max_clips"]]
    if not top:
        tg.message(f"🤷 {esc(display)}: стоящих моментов не нашлось."
                   + (f"\n⚠️ {'; '.join(notes)}" if notes else ""))
        return 0
    info = probe(vod_url)
    fmt = "горизонтально" if horizontal else "вертикально + сырой фрагмент"
    tg.message(f"Нашёл {len(candidates)} моментов, присылаю топ-{len(top)} ({fmt})."
               + (f"\n⚠️ {'; '.join(notes)}" if notes else ""))

    speech_cfg = config.get("speech", {})
    framing_cfg = config.get("framing", {})
    render_cfg = config.get("render", {})
    transcriber = Transcriber(speech_cfg)
    min_len, max_len = float(settings["min_len"]), float(settings["max_len"])
    raw_pad = float(config.get("clips", {}).get("raw_padding_sec", 15))

    sent = 0
    for idx, c in enumerate(top, 1):
        try:
            # 1. Речь вокруг момента → границы на паузах
            words = []
            try:
                words = transcriber.words(vod_url, c.start - 15, (c.end - c.start) + 30)
            except Exception:  # noqa: BLE001 — без речи режем по предварительным границам
                traceback.print_exc()
            start, end = snap_bounds(c.start, c.end, words, min_len, max_len, speech_cfg)
            dur = end - start

            # 2. Рамка по людям (только для вертикали с рамкой)
            plan = None
            layout = settings.get("layout", "crop")
            if layout == "crop":
                try:
                    samples = sample_people(vod_url, start, dur, info["width"], info["height"])
                    plan = plan_crop(samples, info["width"], info["height"], framing_cfg)
                except Exception:  # noqa: BLE001 — без детектора рамка по центру
                    traceback.print_exc()

            # 3. Готовый клип
            out = workdir / f"{idx:02d}_clip.mp4"
            render_vertical(vod_url, out, start, dur, layout, render_cfg, crop_plan=plan, info=info)
            lines = [f"<b>#{idx}/{len(top)} · {esc(display)}</b> · ⭐ {c.score:.1f}",
                     f"📍 {vod_link(stream.video_id, start)} · ⏱ {dur:.0f} с",
                     f"📈 {esc(c.describe())}"]
            said = transcript_text(words, start, end)
            if said:
                lines.append(f"💬 «{esc(said)}»")
            if c.clip:
                lines.append(f'🔗 <a href="{c.clip["url"]}">клип зрителей</a>')
            if plan is not None and plan.check_frame:
                lines.append("⚠️ проверь кадр: люди не поместились в рамку")
            dims = probe(out)
            tg.video(out, "\n".join(lines), width=dims["width"], height=dims["height"], duration=dur)

            # 4. Сырой фрагмент: те же границы ±15 с, горизонтально
            if not horizontal:
                raw_start = max(0.0, start - raw_pad)
                raw_dur = (end + raw_pad) - raw_start
                raw = workdir / f"{idx:02d}_raw.mp4"
                render_vertical(vod_url, raw, raw_start, raw_dur, "original", render_cfg, info=info)
                rd = probe(raw)
                tg.video(raw, f"#{idx} · сырой фрагмент (±{raw_pad:.0f} с) · {vod_link(stream.video_id, raw_start)}",
                         width=rd["width"], height=rd["height"], duration=raw_dur)
            sent += 1
        except Exception as e:  # noqa: BLE001 — один сломанный момент не останавливает остальные
            traceback.print_exc()
            tg.message(f"⚠️ Момент #{idx} ({vod_link(stream.video_id, c.start)}) не получился: "
                       f"{esc(str(e)[:300])}")
    tg.message(f"✅ {esc(display)}: готово, отправлено {sent} из {len(top)}.")
    return sent


# ---------------------------------------------------------------------------
# Записи нет: только клипы зрителей (как на этапе 1)

def process_clips_only(tg: Telegram, display: str, stream, clips: list[dict], settings: dict,
                       config: dict, workdir: Path) -> int:
    clip_cfg = config.get("clips", {})
    moments = select_viewer_clips(clips, settings, clip_cfg.get("merge_window_sec", 30))
    head = (f"🎬 <b>{esc(display)}</b> — запись (VOD) недоступна: удалена, только для подписчиков "
            f"или стримы не сохраняются. Работаю только по клипам зрителей за последние "
            f"{clip_cfg.get('no_vod_lookback_hours', 48)} ч.")
    if not moments:
        tg.message(head + f"\n\nКлипов зрителей длиннее {settings['min_len']} с не нашлось "
                          f"(всего клипов: {len(clips)}).")
        return 0
    fmt = "в горизонтальном формате" if settings.get("layout") == "original" else "в вертикальном формате"
    tg.message(head + f"\n\nКлипов зрителей: {len(clips)}. Присылаю топ-{len(moments)} {fmt}.")

    return send_viewer_moments(tg, display, moments, settings.get("layout", "crop"),
                               config.get("render", {}), workdir)


# ---------------------------------------------------------------------------
# /topN и кнопка «Топ»: самые просматриваемые клипы зрителей за последний стрим

def top_selection(clips: list[dict], n: int, merge_window: float) -> list:
    """Топ-N клипов по просмотрам; клипы одного и того же момента сливаются в один.
    Клип берётся целиком, какой бы длины он ни был (до 60 с — больше Twitch не даёт)."""
    return select_viewer_clips(clips, {"min_len": 0, "max_len": 60, "max_clips": n}, merge_window)


def process_top(tg: Telegram, display: str, stream, has_vod: bool, clips: list[dict], settings: dict,
                config: dict, workdir: Path) -> int:
    n = settings["max_clips"]
    when = stream.started.strftime("%d.%m %H:%M UTC")
    moments = top_selection(clips, n, config.get("clips", {}).get("merge_window_sec", 30))
    title = f'<a href="{stream.vod_url}">{esc(stream.title)}</a>' if has_vod else esc(stream.title or "")
    head = f"🏆 <b>{esc(display)}</b> — топ клипов зрителей за стрим от {when}" + (f": {title}" if title else "")
    if not moments:
        tg.message(head + "\n\nЗрители не сделали ни одного клипа на этом стриме.")
        return 0
    note = "" if has_vod else "\n⚠️ Записи стрима нет — беру файлы клипов, в них могут быть титры автора клипа."
    tg.message(head + f"\n\nКлипов зрителей: {len(clips)}. Присылаю топ-{len(moments)} горизонтально, "
               "из записи стрима, без титров." + note)
    return send_viewer_moments(tg, display, moments, "original", config.get("render", {}), workdir)


def send_viewer_moments(tg: Telegram, display: str, moments: list, layout: str, render_cfg: dict,
                        workdir: Path) -> int:
    """Режет клипы зрителей из записи стрима (а если её нет — из файла клипа) и шлёт в Telegram."""
    sent = 0
    vod_urls: dict[str, str | None] = {}
    for idx, m in enumerate(moments, 1):
        try:
            out = workdir / f"{idx:02d}_{m.clip['id']}.mp4"
            note = ""
            if not render_from_vod(m, out, vod_urls, layout, render_cfg):
                # Файл самого клипа. В него Twitch впечатывает субтитры,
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
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            tg.message(f"⚠️ Клип #{idx} ({esc(m.clip.get('url'))}) не получился: {esc(str(e)[:300])}")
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
