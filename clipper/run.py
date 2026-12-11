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
import sys
import tempfile
import time
import traceback
from collections import Counter
from pathlib import Path

import requests

from .config import load_config, streamer_settings
from .detect import (Candidate, Event, Moment, chat_events, loudness_events, loudness_series,
                     merge_candidates, select_viewer_clips)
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
            requests.post(self.url, json={"job_id": self.job_id, "steps": self.steps, **extra},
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
    clip_cfg = config.get("clips", {})
    tg = Telegram(env("TELEGRAM_BOT_TOKEN"), env("TELEGRAM_OWNER_ID"))
    tw = Twitch(env("TWITCH_CLIENT_ID"), env("TWITCH_CLIENT_SECRET"))

    user = tw.user(login)
    if not user:
        tg.message(f"❌ Канал <b>{esc(login)}</b> не найден на Twitch.")
        progress.fail("канал не найден на Twitch")
        return 0
    display = user["display_name"]

    progress.plan(["Ищу последний стрим"])
    progress.step(0)
    stream, has_vod = tw.last_stream(user["id"], clip_cfg.get("no_vod_lookback_hours", 48))

    if settings.get("mode") == "top":
        clips = tw.clips(user["id"], stream.started, stream.ended)
        # /topN и кнопка «Топ»: только клипы зрителей этого стрима, по просмотрам.
        # Стрим не помечаем обработанным — автозапуск всё равно сделает полную нарезку.
        sent = process_top(tg, display, stream, has_vod, clips, settings, config, workdir, progress)
        report(report_url, os.environ.get("TELEGRAM_BOT_TOKEN", ""), login, sent, None)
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
        tg.message(f"🎬 <b>{esc(display)}</b>: записи последнего стрима нет (удалена, только для подписчиков "
                   "или стримы не сохраняются) — нарезать нечего.\n"
                   "Топ клипов зрителей работает и без записи.")
        progress.finish(0, 0, "записи стрима нет")
        report(report_url, os.environ.get("TELEGRAM_BOT_TOKEN", ""), login, 0, None)
        return 0
    sent = process_vod(tg, display, stream, vod_url, settings, config, workdir, progress)
    report(report_url, os.environ.get("TELEGRAM_BOT_TOKEN", ""), login, sent, stream.video_id)
    return sent


# ---------------------------------------------------------------------------
# Этап 2: моменты из записи стрима

def vod_link(video_id: str, seconds: float) -> str:
    t = vod_timecode(int(seconds))
    return f'<a href="https://www.twitch.tv/videos/{video_id}?t={t}">VOD {t}</a>'


def find_candidates(tg: Telegram, stream, settings: dict, config: dict,
                    workdir: Path, progress: Progress = NO_PROGRESS) -> tuple[list[Candidate], list[str]]:
    """Собирает события всех сигналов и возвращает кандидатов + заметки о том, что не сработало."""
    weights = config.get("signals", {})
    duration = (stream.ended - stream.started).total_seconds()
    events: list[Event] = []
    notes: list[str] = []

    progress.step(1, detail="скачиваю сообщения")
    t0 = time.time()
    try:
        chat_file = download_chat(stream.video_id, workdir / "chat.json")
        messages = parse_chat(chat_file)
        events += chat_events(messages, duration, config.get("chat", {}), float(weights.get("chat_spike", 2.0)))
        print(f"чат: {len(messages)} сообщений за {time.time() - t0:.0f} с")
        spikes = sum(1 for e in events if e.kind == "chat_spike")
        progress.steps[1]["detail"] = f"{len(messages):,} сообщений · всплесков: {spikes}".replace(",", " ")
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        notes.append(f"чат не скачался ({str(e)[:80]})")
        progress.steps[1]["detail"] = "не скачался — работаю без чата"

    progress.step(2, detail="слушаю запись")
    t0 = time.time()
    try:
        db = loudness_series(vod_audio_url(stream.video_id))
        events += loudness_events(db, config.get("loudness", {}), float(weights.get("loudness", 1.0)))
        print(f"громкость: {len(db) / 2 / 3600:.1f} ч звука за {time.time() - t0:.0f} с")
        jumps = sum(1 for e in events if e.kind == "loudness")
        progress.steps[2]["detail"] = f"{len(db) / 2 / 3600:.1f} ч звука · скачков: {jumps}".replace(".", ",")
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        notes.append(f"громкость не посчиталась ({str(e)[:80]})")
        progress.steps[2]["detail"] = "не посчиталась — работаю без звука"

    kinds = Counter(e.kind for e in events)
    print("события:", dict(kinds))
    candidates = merge_candidates(events, settings, config.get("clips", {}).get("merge_window_sec", 30))
    # «пустые» моменты, где сработала только громкость и слабо, не берём
    min_score = float(config.get("signals", {}).get("min_score", 1.0))
    candidates = [c for c in candidates if c.score >= min_score]
    return candidates, notes


def process_vod(tg: Telegram, display: str, stream, vod_url: str, settings: dict,
                config: dict, workdir: Path, progress: Progress = NO_PROGRESS) -> int:
    """Свои моменты из записи. Автозапуск (mode=auto) шлёт только сырые горизонтальные
    фрагменты; ручная нарезка — вертикальный клип + сырой фрагмент к каждому."""
    when = stream.started.strftime("%d.%m %H:%M UTC")
    raw_only = settings.get("mode") == "auto"
    tg.message(f'🎬 <b>{esc(display)}</b> — стрим от {when}: <a href="{stream.vod_url}">{esc(stream.title)}</a>\n'
               "Ищу моменты по чату, громкости и речи. Это займёт 10–30 минут.")

    progress.plan(["Стрим найден", "Чат", "Громкость", "Моменты", "Нарезка и отправка"])
    progress.steps[0]["detail"] = stream.title[:80]
    candidates, notes = find_candidates(tg, stream, settings, config, workdir, progress)
    top = candidates[: settings["max_clips"]]
    progress.step(3, "done", detail=f"найдено {len(candidates)}, беру топ-{len(top)}")
    if not top:
        progress.finish(0, 0, "стоящих моментов не нашлось")
        tg.message(f"🤷 {esc(display)}: стоящих моментов не нашлось."
                   + (f"\n⚠️ {'; '.join(notes)}" if notes else ""))
        return 0
    info = probe(vod_url)
    fmt = "сырые фрагменты, горизонтально" if raw_only else "вертикально + сырой фрагмент"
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
        what = "речь, рендер" if raw_only else "речь, рамка, рендер"
        progress.step(4, detail=f"клип {idx} из {len(top)} · {what}", pct=100 * (idx - 1) / len(top))
        try:
            # 1. Речь вокруг момента → границы на паузах
            words = []
            try:
                words = transcriber.words(vod_url, c.start - 15, (c.end - c.start) + 30)
            except Exception:  # noqa: BLE001 — без речи режем по предварительным границам
                traceback.print_exc()
            start, end = snap_bounds(c.start, c.end, words, min_len, max_len, speech_cfg)
            dur = end - start

            lines = [f"<b>#{idx}/{len(top)} · {esc(display)}</b> · ⭐ {c.score:.1f}",
                     f"📍 {vod_link(stream.video_id, start)} · ⏱ {dur:.0f} с",
                     f"📈 {esc(c.describe())}"]
            said = transcript_text(words, start, end)
            if said:
                lines.append(f"💬 «{esc(said)}»")

            # 2. Вертикальный клип (только при ручной нарезке)
            if not raw_only:
                plan = None
                layout = settings.get("layout", "crop")
                if layout == "crop":
                    try:  # рамка по людям; без детектора — по центру
                        samples = sample_people(vod_url, start, dur, info["width"], info["height"])
                        plan = plan_crop(samples, info["width"], info["height"], framing_cfg)
                    except Exception:  # noqa: BLE001
                        traceback.print_exc()
                out = workdir / f"{idx:02d}_clip.mp4"
                render_vertical(vod_url, out, start, dur, layout, render_cfg, crop_plan=plan, info=info)
                if plan is not None and plan.check_frame:
                    lines.append("⚠️ проверь кадр: люди не поместились в рамку")
                dims = probe(out)
                tg.video(out, "\n".join(lines), width=dims["width"], height=dims["height"], duration=dur)

            # 3. Сырой фрагмент: те же границы ±15 с, горизонтально, как в стриме
            raw_start = max(0.0, start - raw_pad)
            raw_dur = (end + raw_pad) - raw_start
            raw = workdir / f"{idx:02d}_raw.mp4"
            render_vertical(vod_url, raw, raw_start, raw_dur, "original", render_cfg, info=info)
            rd = probe(raw)
            raw_caption = ("\n".join(lines) + f"\n✂️ сырой фрагмент ±{raw_pad:.0f} с" if raw_only else
                           f"#{idx} · сырой фрагмент (±{raw_pad:.0f} с) · {vod_link(stream.video_id, raw_start)}")
            tg.video(raw, raw_caption, width=rd["width"], height=rd["height"], duration=raw_dur)
            sent += 1
        except Exception as e:  # noqa: BLE001 — один сломанный момент не останавливает остальные
            traceback.print_exc()
            tg.message(f"⚠️ Момент #{idx} ({vod_link(stream.video_id, c.start)}) не получился: "
                       f"{esc(str(e)[:300])}")
    tg.message(f"✅ {esc(display)}: готово, отправлено {sent} из {len(top)}.")
    progress.finish(sent, len(top), f"отправлено {sent} из {len(top)}")
    return sent


# ---------------------------------------------------------------------------
# /topN и кнопка «Топ»: самые просматриваемые клипы зрителей за последний стрим

def top_selection(clips: list[dict], n: int, merge_window: float) -> list:
    """Топ-N клипов по просмотрам; клипы одного и того же момента сливаются в один.
    Клип берётся целиком, какой бы длины он ни был (до 60 с — больше Twitch не даёт)."""
    return select_viewer_clips(clips, {"min_len": 0, "max_len": 60, "max_clips": n}, merge_window)


def process_top(tg: Telegram, display: str, stream, has_vod: bool, clips: list[dict], settings: dict,
                config: dict, workdir: Path, progress: Progress = NO_PROGRESS) -> int:
    n = settings["max_clips"]
    when = stream.started.strftime("%d.%m %H:%M UTC")
    moments = top_selection(clips, n, config.get("clips", {}).get("merge_window_sec", 30))
    progress.plan(["Клипы зрителей", "Нарезка и отправка"])
    progress.step(0, "done", detail=f"клипов: {len(clips)} · беру топ-{len(moments)}")
    title = f'<a href="{stream.vod_url}">{esc(stream.title)}</a>' if has_vod else esc(stream.title or "")
    head = f"🏆 <b>{esc(display)}</b> — топ клипов зрителей за стрим от {when}" + (f": {title}" if title else "")
    if not moments:
        tg.message(head + "\n\nЗрители не сделали ни одного клипа на этом стриме.")
        progress.finish(0, 0, "зрители не сделали клипов")
        return 0
    note = "" if has_vod else "\n⚠️ Записи стрима нет — беру файлы клипов, в них могут быть титры автора клипа."
    tg.message(head + f"\n\nКлипов зрителей: {len(clips)}. Присылаю топ-{len(moments)} горизонтально, "
               "из записи стрима, без титров." + note)
    return send_viewer_moments(tg, display, moments, "original", config.get("render", {}), workdir, progress, 1)


def send_viewer_moments(tg: Telegram, display: str, moments: list, layout: str, render_cfg: dict,
                        workdir: Path, progress: Progress = NO_PROGRESS, step: int = 1) -> int:
    """Режет клипы зрителей из записи стрима (а если её нет — из файла клипа) и шлёт в Telegram."""
    sent = 0
    vod_urls: dict[str, str | None] = {}
    for idx, m in enumerate(moments, 1):
        progress.step(step, detail=f"клип {idx} из {len(moments)}", pct=100 * (idx - 1) / len(moments))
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
    progress.finish(sent, len(moments), f"отправлено {sent} из {len(moments)}")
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
