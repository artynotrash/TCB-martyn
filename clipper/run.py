"""Точка входа обработки одного стримера.

    python -m clipper.run --streamer xqc [--settings '{"max_clips": 5}'] [--report-url URL]

Нужны переменные окружения: TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET,
TELEGRAM_BOT_TOKEN, TELEGRAM_OWNER_ID. Работает одинаково на GitHub Actions и на VPS.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import sys
import tempfile
import time
import threading
import traceback
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

from .config import load_config, streamer_settings
from .detect import (Candidate, Event, Moment, chat_events, loudness_events, loudness_series,
                     merge_candidates, select_viewer_clips)
from .framing import blur_shift, plan_crop, sample_people, shot_centers
from .i18n import Tr
from .media import clip_media, upload_media
from .plate import clean_style, clean_text, render_plate
from .render import kept_duration, output_size, probe, render_vertical
from .webcam import clean_split, default_split, detect_webcam
from .speech import Transcriber, snap_bounds, transcript_text
from .telegram import Telegram, esc
from .twitch import (Twitch, download_chat, download_clip, parse_chat, raw_format, vod_audio_url,
                     vod_stream_url, vod_timecode)


def env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"Не задана переменная окружения {name} (см. README: GitHub Secrets)")
    return value


def caption_for(idx: int, total: int, display: str, m: Moment, tr: Tr | None = None) -> str:
    tr = tr or Tr("ru")
    c = m.clip
    lines = [f"<b>#{idx}/{total} · {esc(display)}</b> · 👁 {c.get('view_count', 0):,}".replace(",", " ")]
    if c.get("title"):
        lines.append(f"«{esc(c['title'])}»")
    lines.append(f"⏱ {m.duration:.0f} {tr('sec')} · " + tr("clip_by", who=esc(c.get("creator_name", "?")))
                 + (tr("similar", n=m.merged - 1) if m.merged > 1 else ""))
    if c.get("video_id") and c.get("vod_offset") is not None:
        t = vod_timecode(int(c["vod_offset"]))
        lines.append(f'📍 <a href="https://www.twitch.tv/videos/{c["video_id"]}?t={t}">VOD {t}</a>')
    lines.append(f'🔗 <a href="{c["url"]}">{tr("orig_clip")}</a>')
    return "\n".join(lines)


def words_file(words, start: float, duration: float, dst: Path) -> Path | None:
    """Слова сырого фрагмента с секундами от его начала → JSON для ИИ-монтажёра."""
    rows = [[round(w.start - start, 2), round(w.end - start, 2), w.text[:40]]
            for w in words if w.start >= start - 0.05 and w.end <= start + duration + 0.05 and w.text]
    if not rows:
        return None
    dst.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return dst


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


def post_clip(url: str | None, bot_token: str, record: dict) -> None:
    """Сохраняет в Worker данные отправленного клипа — для вкладки «Клипы» и редактора."""
    if not url:
        return
    secret = hashlib.sha256(f"report:{bot_token}".encode()).hexdigest()
    try:
        requests.post(url.rsplit("/report", 1)[0] + "/clip", json=record,
                      headers={"X-Report-Secret": secret}, timeout=20)
    except requests.RequestException as e:
        print("clip report failed:", e)


def sent_info(result) -> dict:
    """Из ответа sendVideo: id сообщения и file_id превью (картинка для вкладки «Клипы»)."""
    if not isinstance(result, dict):
        return {}
    video = result.get("video") or {}
    thumb = video.get("thumbnail") or video.get("thumb") or {}
    return {"msg": result.get("message_id"), "thumb": thumb.get("file_id", "")}


def clip_id(job_id: str | None, idx: int) -> str:
    return f"{job_id or secrets.token_hex(5)}{idx:02d}"


class Progress:
    """Ход обработки для мини-приложения: этапы и «клип 3 из 8» (POST {Worker}/progress).

    Шлёт весь список этапов каждый раз — приложению проще. Ошибки сети не мешают нарезке."""

    def __init__(self, report_url: str | None, bot_token: str, job_id: str | None, steps: list[str] | None = None):
        self.url = report_url.rsplit("/report", 1)[0] + "/progress" if report_url and job_id else None
        self.secret = hashlib.sha256(f"report:{bot_token}".encode()).hexdigest()
        self.job_id = job_id
        self.steps: list[dict] = []
        if steps:
            self.plan(steps)

    def plan(self, names: list[str]) -> None:
        self.steps = [{"name": n, "detail": "", "state": "wait", "pct": 0} for n in names]

    def _post(self, **extra) -> None:
        if not self.url:
            return
        try:
            requests.post(self.url, json={"job_id": self.job_id, "steps": self.steps,
                                                "run_id": os.environ.get("GITHUB_RUN_ID", ""), **extra},
                          headers={"X-Report-Secret": self.secret}, timeout=10)
        except requests.RequestException as e:
            print("progress failed:", e)

    def step(self, i: int, state: str = "active", detail: str = "", pct: float = 0, **extra) -> None:
        """Этап i стал state; все до него — сделаны."""
        for j, s in enumerate(self.steps):
            if j < i and s["state"] in ("wait", "active"):
                s["state"] = "done"
        if 0 <= i < len(self.steps):
            s = self.steps[i]
            s["state"], s["pct"] = state, round(pct)
            if detail:
                s["detail"] = detail
        self._post(status="running", **extra)

    def finish(self, sent: int, total: int, detail: str = "") -> None:
        for s in self.steps:
            if s["state"] != "error":
                s["state"] = "done"
        if self.steps and detail:
            self.steps[-1]["detail"] = detail
        self._post(status="done", sent=sent, total=total)

    def fail(self, message: str) -> None:
        for s in self.steps:
            if s["state"] == "active":
                s["state"] = "error"
        self._post(status="error", error=message[:300], log_url=log_url())


def log_url() -> str | None:
    if os.environ.get("GITHUB_RUN_ID") and os.environ.get("GITHUB_REPOSITORY"):
        return (f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/"
                f"{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}")
    return None


NO_PROGRESS = Progress(None, "", None)


def process(login: str, settings_json: str | None, report_url: str | None, workdir: Path,
            progress: Progress = NO_PROGRESS) -> int:
    config = load_config()
    settings = streamer_settings(config, settings_json)
    tr = Tr(settings.get("ui_lang"))
    clip_cfg = config.get("clips", {})
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "")
    tg = Telegram(env("TELEGRAM_BOT_TOKEN"), env("TELEGRAM_OWNER_ID"))
    tw = Twitch(env("TWITCH_CLIENT_ID"), env("TWITCH_CLIENT_SECRET"))

    def sink(record: dict, media: dict | None = None) -> None:
        # сначала превью (видео и картинка), потом запись клипа с отметкой, что они есть
        flags = {}
        for kind, path in (media or {}).items():
            if upload_media(report_url, token, record["id"], kind, path):
                flags["p" + kind] = True
        post_clip(report_url, token, {**record, **flags, "login": login})

    if settings.get("mode") == "build":
        # Кнопка «Собрать» в редакторе: один клип из записи по заданным границам, формату и тексту.
        ok = process_build(tg, settings, config, workdir, progress, sink)
        report(report_url, token, login, int(ok), None)
        return int(ok)

    user = tw.user(login)
    if not user:
        tg.message(tr("not_found", login=esc(login)))
        progress.fail(tr("not_found_short"))
        return 0
    display = user["display_name"]

    progress.plan([tr("step_find")])
    progress.step(0)
    stream, has_vod = tw.last_stream(user["id"], clip_cfg.get("no_vod_lookback_hours", 48))

    if settings.get("mode") == "top":
        clips = tw.clips(user["id"], stream.started, stream.ended)
        # /topN и кнопка «Топ»: только клипы зрителей этого стрима, по просмотрам.
        # Стрим не помечаем обработанным — автозапуск всё равно сделает свою нарезку.
        sent = process_top(tg, display, stream, has_vod, clips, settings, config, workdir, progress, sink)
        report(report_url, token, login, sent, None)
        return sent

    # Нарезка (кнопка «Нарезать», /run, автозапуск): свои моменты из записи по чату,
    # громкости и речи. Клипы зрителей тут не учитываются — для них есть «Топ».
    vod_url = None
    if has_vod:
        try:
            vod_url = vod_stream_url(stream.video_id)
        except Exception as e:  # noqa: BLE001 — запись только для подписчиков, удалена и т. п.
            print("VOD недоступен:", e)
    if not vod_url:
        tg.message(tr("no_vod", display=esc(display)))
        progress.finish(0, 0, tr("no_vod_short"))
        report(report_url, token, login, 0, None)
        return 0
    sent = process_vod(tg, display, stream, vod_url, settings, config, workdir, progress, sink)
    report(report_url, token, login, sent, stream.video_id)
    return sent


# ---------------------------------------------------------------------------
# Свои моменты из записи стрима

def vod_link(video_id: str, seconds: float) -> str:
    t = vod_timecode(int(seconds))
    return f'<a href="https://www.twitch.tv/videos/{video_id}?t={t}">VOD {t}</a>'


def find_candidates(tg: Telegram, stream, settings: dict, config: dict,
                    workdir: Path, progress: Progress = NO_PROGRESS) -> tuple[list[Candidate], list[str]]:
    """Собирает события всех сигналов и возвращает кандидатов + заметки о том, что не сработало."""
    tr = Tr(settings.get("ui_lang"))
    weights = config.get("signals", {})
    duration = (stream.ended - stream.started).total_seconds()
    events: list[Event] = []
    notes: list[str] = []

    progress.step(1, detail=tr("chat_loading"))
    t0 = time.time()
    try:
        chat_file = download_chat(stream.video_id, workdir / "chat.json")
        messages = parse_chat(chat_file)
        events += chat_events(messages, duration, config.get("chat", {}), float(weights.get("chat_spike", 2.0)))
        print(f"чат: {len(messages)} сообщений за {time.time() - t0:.0f} с")
        spikes = sum(1 for e in events if e.kind == "chat_spike")
        progress.steps[1]["detail"] = tr("chat_done", n=f"{len(messages):,}".replace(",", " "), spikes=spikes)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        notes.append(tr("chat_note", err=str(e)[:80]))
        progress.steps[1]["detail"] = tr("chat_failed")

    progress.step(2, detail=tr("loud_loading"))
    t0 = time.time()
    try:
        db = loudness_series(vod_audio_url(stream.video_id))
        events += loudness_events(db, config.get("loudness", {}), float(weights.get("loudness", 1.0)))
        print(f"громкость: {len(db) / 2 / 3600:.1f} ч звука за {time.time() - t0:.0f} с")
        jumps = sum(1 for e in events if e.kind == "loudness")
        hours = f"{len(db) / 2 / 3600:.1f}"
        progress.steps[2]["detail"] = tr("loud_done", hours=hours.replace(".", ",") if tr.lang == "ru" else hours,
                                         jumps=jumps)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        notes.append(tr("loud_note", err=str(e)[:80]))
        progress.steps[2]["detail"] = tr("loud_failed")

    kinds = Counter(e.kind for e in events)
    print("события:", dict(kinds))
    candidates = merge_candidates(events, settings, config.get("clips", {}).get("merge_window_sec", 30))
    # «пустые» моменты, где сработала только громкость и слабо, не берём
    min_score = float(config.get("signals", {}).get("min_score", 1.0))
    candidates = [c for c in candidates if c.score >= min_score]
    return candidates, notes


def process_vod(tg: Telegram, display: str, stream, vod_url: str, settings: dict,
                config: dict, workdir: Path, progress: Progress = NO_PROGRESS, sink=None) -> int:
    """Свои моменты из записи. Всегда сырые горизонтальные фрагменты (момент ±15 с):
    вертикальный клип с текстом собирается потом в редакторе приложения (режим build)."""
    tr = Tr(settings.get("ui_lang"))
    when = stream.started.strftime("%d.%m %H:%M UTC")
    kind = "auto" if settings.get("mode") == "auto" else "cut"
    tg.message(tr("vod_start", display=esc(display), when=when,
                  title=f'<a href="{stream.vod_url}">{esc(stream.title)}</a>'))

    progress.plan([tr("step_stream"), tr("step_chat"), tr("step_loud"), tr("step_moments"), tr("step_send")])
    progress.steps[0]["detail"] = stream.title[:80]
    candidates, notes = find_candidates(tg, stream, settings, config, workdir, progress)
    top = candidates[: settings["max_clips"]]
    progress.step(3, "done", detail=tr("moments_found", found=len(candidates), n=len(top)))
    if not top:
        progress.finish(0, 0, tr("nothing_short"))
        tg.message(tr("nothing", display=esc(display)) + (f"\n⚠️ {'; '.join(notes)}" if notes else ""))
        return 0
    info = probe(vod_url)
    speech_cfg = config.get("speech", {})
    render_cfg = config.get("render", {})
    clips_cfg = config.get("clips", {})
    raw_pad = float(clips_cfg.get("raw_padding_sec", 15))
    # сырые фрагменты — в качестве стрима; raw_height: 720 в config.yaml — из потока 720p30 (быстрее, но хуже)
    raw_url = vod_url
    if int(clips_cfg.get("raw_height", 0) or 0):
        try:
            raw_url = vod_stream_url(stream.video_id, raw_format(int(clips_cfg.get("raw_height", 0))))
        except Exception as e:  # noqa: BLE001 — нет такого потока: режем из основного
            print("raw stream:", e)
    raw_info = info if raw_url == vod_url else probe(raw_url)
    tg.message(tr("found", found=len(candidates), n=len(top), pad=f"{raw_pad:.0f}")
               + (f"\n⚠️ {'; '.join(notes)}" if notes else ""))

    transcriber = Transcriber(speech_cfg)
    min_len, max_len = float(settings["min_len"]), float(settings["max_len"])

    sent = 0
    done = 0
    lock = threading.Lock()

    def one(idx: int, c) -> None:
        nonlocal sent, done
        try:
            # 1. Речь вокруг момента → границы на паузах
            words = []
            try:
                # речь на весь сырой фрагмент (с запасом на сдвиг границ): по ней режем на паузах,
                # а ИИ в редакторе видит точные секунды фраз
                words = transcriber.words(raw_url, c.start - 45, (c.end - c.start) + 90)
            except Exception:  # noqa: BLE001 — без речи режем по предварительным границам
                traceback.print_exc()
            start, end = snap_bounds(c.start, c.end, words, min_len, max_len, speech_cfg)
            said = transcript_text(words, start, end)

            # 2. Сырой фрагмент: момент ±15 с, горизонтально, как в стриме
            raw_start = max(0.0, start - raw_pad)
            raw_dur = (end + raw_pad) - raw_start
            lines = [f"<b>#{idx}/{len(top)} · {esc(display)}</b> · ⭐ {c.score:.1f}",
                     f"📍 {vod_link(stream.video_id, start)} · ⏱ {end - start:.0f} {tr('sec')}",
                     f"📈 {esc(c.describe(tr.lang))}"]
            if said:
                lines.append(f"💬 «{esc(said)}»")
            lines.append(tr("raw_hint", pad=f"{raw_pad:.0f}"))
            raw = workdir / f"{idx:02d}_raw.mp4"
            render_vertical(raw_url, raw, raw_start, raw_dur, "original", render_cfg, info=raw_info)
            rd = probe(raw)
            result = tg.video(raw, "\n".join(lines), width=rd["width"], height=rd["height"], duration=raw_dur)
            with lock:
                sent += 1
            if sink:
                extra, media = clip_media(raw, raw_dur, (start - raw_start, end - raw_start), rd["width"],
                                          rd["height"], config.get("framing", {}), workdir, f"{idx:02d}")
                wfile = words_file(words, raw_start, raw_dur, workdir / f"{idx:02d}_words.json")
                if wfile:
                    media = {**media, "w": wfile}
                with lock:  # Worker хранит список клипов целиком — отправляем по одному
                    sink({
                        "id": clip_id(settings.get("job_id"), idx), "kind": kind, "display": display,
                        "video_id": stream.video_id, "vod": True, "n": idx,
                        "win": [round(raw_start, 2), round(raw_start + raw_dur, 2)],
                        "sel": [round(start, 2), round(end, 2)], "src": [info["width"], info["height"]],
                        "quote": said[:200], "why": c.describe(tr.lang)[:120], "score": round(c.score, 1),
                        "stream_title": (stream.title or "")[:100], **sent_info(result), **extra,
                    }, media)
        except Exception as e:  # noqa: BLE001 — один сломанный момент не останавливает остальные
            traceback.print_exc()
            tg.message(tr("moment_failed", i=idx, link=vod_link(stream.video_id, c.start), err=esc(str(e)[:300])))
        finally:
            with lock:
                done += 1
                progress.step(4, detail=tr("clip_progress", i=min(done + 1, len(top)), n=len(top)), pct=100 * done / len(top))

    # несколько клипов сразу: пока один кодируется, следующий слушает речь (ядер у сервера 4)
    progress.step(4, detail=tr("clip_progress", i=1, n=len(top)), pct=0)
    workers = max(1, int(clips_cfg.get("parallel", 2)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        list(pool.map(lambda a: one(*a), enumerate(top, 1)))
    tg.message(tr("done", display=esc(display), sent=sent, total=len(top)))
    progress.finish(sent, len(top), tr("sent_of", sent=sent, total=len(top)))
    return sent


# ---------------------------------------------------------------------------
# /topN и кнопка «Топ»: самые просматриваемые клипы зрителей за последний стрим

def top_selection(clips: list[dict], n: int, merge_window: float) -> list:
    """Топ-N клипов по просмотрам; клипы одного и того же момента сливаются в один.
    Клип берётся целиком, какой бы длины он ни был (до 60 с — больше Twitch не даёт)."""
    return select_viewer_clips(clips, {"min_len": 0, "max_len": 60, "max_clips": n}, merge_window)


def process_top(tg: Telegram, display: str, stream, has_vod: bool, clips: list[dict], settings: dict,
                config: dict, workdir: Path, progress: Progress = NO_PROGRESS, sink=None) -> int:
    tr = Tr(settings.get("ui_lang"))
    n = settings["max_clips"]
    when = stream.started.strftime("%d.%m %H:%M UTC")
    moments = top_selection(clips, n, config.get("clips", {}).get("merge_window_sec", 30))
    progress.plan([tr("step_viewer"), tr("step_send")])
    progress.step(0, "done", detail=tr("top_take", clips=len(clips), n=len(moments)))
    title = f'<a href="{stream.vod_url}">{esc(stream.title)}</a>' if has_vod else esc(stream.title or "")
    head = tr("top_head", display=esc(display), when=when) + (f": {title}" if title else "")
    if not moments:
        tg.message(head + tr("top_none"))
        progress.finish(0, 0, tr("top_none_short"))
        return 0
    note = "" if has_vod else tr("top_no_vod")
    tg.message(head + tr("top_intro", clips=len(clips), n=len(moments)) + note)
    return send_viewer_moments(tg, display, moments, "original", config.get("render", {}), workdir, progress, 1,
                               sink=sink, settings=settings)


def send_viewer_moments(tg: Telegram, display: str, moments: list, layout: str, render_cfg: dict,
                        workdir: Path, progress: Progress = NO_PROGRESS, step: int = 1,
                        sink=None, settings: dict | None = None) -> int:
    """Режет клипы зрителей из записи стрима (а если её нет — из файла клипа) и шлёт в Telegram.
    Сам клип присылается как есть; в редакторе монтируется ровно он."""
    settings = settings or {}
    tr = Tr(settings.get("ui_lang"))
    sent = 0
    vod_urls: dict[str, str | None] = {}
    for idx, m in enumerate(moments, 1):
        progress.step(step, detail=tr("clip_n", i=idx, n=len(moments)), pct=100 * (idx - 1) / len(moments))
        try:
            out = workdir / f"{idx:02d}_{m.clip['id']}.mp4"
            note = ""
            from_vod = render_from_vod(m, out, vod_urls, layout, render_cfg)
            if not from_vod:
                # Файл самого клипа. В него Twitch впечатывает субтитры,
                # если автор клипа их включил, — чистой версии у клипа нет.
                src = download_clip(m.clip["url"], workdir / "src", m.clip["id"])
                info = probe(src)
                if info["width"] <= info["height"]:
                    raise RuntimeError(tr("top_vertical_only"))
                render_vertical(src, out, m.start, m.duration, layout, render_cfg)
                note = tr("top_from_clip")
            dims = probe(out)
            result = tg.video(out, caption_for(idx, len(moments), display, m, tr) + note,
                              width=dims["width"], height=dims["height"], duration=m.duration)
            sent += 1
            if sink:
                c = m.clip
                start = float(c.get("vod_offset") or 0) + m.start
                extra, media = clip_media(out, m.duration, (0.0, m.duration), dims["width"], dims["height"],
                                          {}, workdir, f"{idx:02d}")
                # превью и материал для монтажа — ровно присланный клип
                extra["pv_off"] = 0.0
                sink({
                    "id": clip_id(settings.get("job_id"), idx), "kind": "top", "display": display,
                    "video_id": c.get("video_id") or "", "vod": from_vod, "n": idx,
                    "win": [round(start, 2), round(start + m.duration, 2)],
                    "sel": [round(start, 2), round(start + m.duration, 2)],
                    "src": [dims["width"], dims["height"]], "quote": "", "why": "",
                    "title": (c.get("title") or "")[:100], "views": int(c.get("view_count") or 0),
                    "url": c.get("url", ""), **sent_info(result), **extra,
                }, media)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            tg.message(tr("top_failed", i=idx, url=esc(m.clip.get("url")), err=esc(str(e)[:300])))
    tg.message(tr("done", display=esc(display), sent=sent, total=len(moments)))
    progress.finish(sent, len(moments), tr("sent_of", sent=sent, total=len(moments)))
    return sent


# ---------------------------------------------------------------------------
# «Собрать» в редакторе: готовый клип из записи по параметрам из приложения

FORMATS = {"wide": "original", "crop": "crop", "blur": "blur", "split": "split"}


def _cam(v) -> list[float] | None:
    try:
        box = [min(1.0, max(0.0, float(t))) for t in list(v)[:4]]
    except (TypeError, ValueError):
        return None
    return box if len(box) == 4 and box[2] > 0 and box[3] > 0 else None


def build_params(raw: dict | None) -> dict:
    """Проверяет параметры сборки из приложения (Worker проверяет их тоже)."""
    b = dict(raw or {})
    start, end = float(b.get("start", 0)), float(b.get("end", 0))
    if not b.get("video_id") or not (start >= 0 and 3 <= end - start <= 180):
        raise ValueError(f"bad build params: {b}")
    fmt = b.get("format") if b.get("format") in FORMATS else "crop"
    frame = b.get("frame", 0.5)
    if frame != "auto":
        try:
            frame = max(0.0, min(1.0, float(frame)))
        except (TypeError, ValueError):
            frame = 0.5
    def num(key, lo, hi, default):
        try:
            v = float(b.get(key, default))
        except (TypeError, ValueError):
            return default
        return max(lo, min(hi, v)) if v == v else default

    skips = []
    for x in (b.get("skips") or [])[:30]:
        try:
            a, z = max(start, float(x[0])), min(end, float(x[1]))
        except (TypeError, ValueError, IndexError):
            continue
        if z - a >= 0.3 and (not skips or a - start >= skips[-1][1]):
            skips.append((round(a - start, 3), round(z - start, 3)))  # секунды от начала клипа
    return {"id": str(b.get("id") or ""), "video_id": str(b["video_id"]), "start": start, "end": end, "skips": skips, "bauto": bool(b.get("bauto")),
            "format": fmt, "frame": frame, "zoom": num("zoom", 0.5, 3.0, 1.35), "bx": num("bx", 0.0, 1.0, 0.5), "split": clean_split(b.get("split")), "cam": _cam(b.get("cam")), "text": clean_text(b.get("text", "")),
            "style": clean_style(b.get("style")), "display": str(b.get("display") or ""),
            "reply_to": b.get("msg")}


def process_build(tg: Telegram, settings: dict, config: dict, workdir: Path,
                  progress: Progress = NO_PROGRESS, sink=None) -> bool:
    tr = Tr(settings.get("ui_lang"))
    b = build_params(settings.get("build"))
    render_cfg = config.get("render", {})
    layout = FORMATS[b["format"]]
    dur = b["end"] - b["start"]
    progress.plan([tr("step_vod"), tr("step_frame"), tr("step_render"), tr("step_upload")])
    progress.step(0)
    try:
        vod_url = vod_stream_url(b["video_id"])
        info = probe(vod_url)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        tg.message(tr("build_vod_gone"))
        progress.fail(tr("build_vod_gone_short") + f": {str(e)[:120]}")
        return False

    plan, frame_x = None, None
    if layout == "crop":
        if b["frame"] == "auto":
            progress.step(1, detail=tr("build_frame_people"))
            try:
                cuts: list[float] = []
                samples = sample_people(vod_url, b["start"], dur, info["width"], info["height"], cuts_out=cuts)
                plan = plan_crop(samples, info["width"], info["height"], config.get("framing", {}), cuts=cuts)
            except Exception:  # noqa: BLE001 — без детектора рамка по центру
                traceback.print_exc()
        else:
            frame_x = b["frame"]
            progress.step(1, detail=tr("build_frame_static"))
    elif layout == "blur" and b["bauto"] and b["zoom"] > 1.0:
        # «Центр внимания»: на каждом плане (между сменами кадра) человек посередине, край картинки не виден
        progress.step(1, detail=tr("build_frame_people"))
        try:
            cuts = []
            samples = sample_people(vod_url, b["start"], dur, info["width"], info["height"], cuts_out=cuts)
            shots = shot_centers(samples, cuts, 1.0 / b["zoom"], config.get("framing", {}))
            b["bx"] = [(t, blur_shift(c, b["zoom"], b["bx"])) for t, c in shots]
        except Exception:  # noqa: BLE001 — без детектора — как поставили в редакторе
            traceback.print_exc()
    elif layout == "split" and not b["split"] and not b["cam"]:
        progress.step(1, detail=tr("build_frame_cam"))
        b["cam"] = detect_webcam(vod_url, dur, info["width"], info["height"], start=b["start"])
    else:
        progress.step(1, detail=tr("build_frame_none"))

    progress.step(2)
    ow, oh = output_size(info["width"], info["height"], layout, render_cfg.get("width", 1080),
                         render_cfg.get("height", 1920))
    plate = render_plate(b["text"], b["style"], ow, oh, workdir / "plate.png")
    out = workdir / "built.mp4"
    render_vertical(vod_url, out, b["start"], dur, layout, render_cfg, crop_plan=plan, info=info,
                    frame_x=frame_x, overlay=plate, blur=(b["zoom"], b["bx"]), skips=b["skips"],
                    split=b["split"] or default_split(b["cam"], info["width"], info["height"],
                                                     render_cfg.get("width", 1080), render_cfg.get("height", 1920)))

    dur = kept_duration(dur, b["skips"])
    progress.step(3)
    lines = [tr("build_done", display=esc(b["display"]), fmt=tr("fmt_" + b["format"]), dur=f"{dur:.0f}")]
    if b["text"]:
        lines.append(f"«{esc(b['text'])}»")
    lines.append(f"📍 {vod_link(b['video_id'], b['start'])}")
    if plan is not None and plan.check_frame:
        lines.append(tr("check_frame"))
    dims = probe(out)
    result = tg.video(out, "\n".join(lines), width=dims["width"], height=dims["height"], duration=dur,
                      reply_to=b["reply_to"])
    if sink and b["id"]:
        sink({"id": b["id"], "built": {
            "format": b["format"], "text": b["text"], "start": b["start"], "end": b["end"],
            "at": int(time.time()), **sent_info(result)}})
    progress.finish(1, 1, tr("sent_of", sent=1, total=1))
    return True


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
    job_id = None
    try:
        job_id = (json.loads(a.settings) if a.settings else {}).get("job_id")
    except (json.JSONDecodeError, AttributeError):
        pass
    progress = Progress(a.report_url or None, os.environ.get("TELEGRAM_BOT_TOKEN", ""), job_id)
    try:
        process(login, a.settings or None, a.report_url or None, workdir, progress)
    except BaseException as e:
        progress.fail(str(e) or type(e).__name__)
        raise


if __name__ == "__main__":
    main()
