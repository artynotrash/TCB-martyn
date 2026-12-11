"""Поиск моментов. Этап 1: только клипы зрителей (самый надёжный сигнал)."""
from __future__ import annotations

from dataclasses import dataclass

from .twitch import parse_time


@dataclass
class Moment:
    clip: dict
    start: float = 0.0          # откуда резать внутри файла клипа, секунд
    duration: float = 0.0       # сколько секунд брать
    merged: int = 1             # сколько клипов зрителей слилось в этот момент


def _position(clip: dict) -> float | None:
    """Где клип находится во времени: смещение в VOD, иначе время создания."""
    if clip.get("vod_offset") is not None:
        return float(clip["vod_offset"])
    if clip.get("created_at"):
        return parse_time(clip["created_at"]).timestamp()
    return None


def select_viewer_clips(clips: list[dict], settings: dict, merge_window: float = 30) -> list[Moment]:
    """Сортирует клипы по просмотрам, сливает близкие (< merge_window с), берёт топ-N.

    Клип короче min_len пропускается. Длиннее max_len — обрезается: берутся
    последние max_len секунд (клип зрителя заканчивается на моменте, когда нажали «клип»).
    """
    min_len, max_len, top_n = settings["min_len"], settings["max_len"], settings["max_clips"]
    ordered = sorted(clips, key=lambda c: c.get("view_count", 0), reverse=True)
    chosen: list[Moment] = []
    for clip in ordered:
        pos = _position(clip)
        dup = None
        for m in chosen:
            other = _position(m.clip)
            same_vod = clip.get("video_id") == m.clip.get("video_id") or clip.get("vod_offset") is None
            if pos is not None and other is not None and same_vod and abs(pos - other) < merge_window:
                dup = m
                break
        if dup:
            dup.merged += 1
            continue
        dur = float(clip.get("duration") or 0)
        if dur < min_len:
            continue
        take = min(dur, float(max_len))
        chosen.append(Moment(clip=clip, start=dur - take, duration=take))
        if len(chosen) >= top_n:
            break
    return chosen


# ---------------------------------------------------------------------------
# Этап 2: свои моменты из записи стрима (VOD).
#
# Каждый сигнал даёт события Event(t, score). События ближе merge_window секунд
# сливаются в одного кандидата; у кандидата — сумма лучших баллов каждого
# сигнала (вес сигнала задан в config.yaml → signals).

import math
import subprocess
from collections import Counter

import numpy as np


@dataclass
class Event:
    t: float                    # момент в записи стрима, секунд от начала
    score: float
    kind: str                   # viewer_clip | chat_spike | loudness
    info: dict


@dataclass
class Candidate:
    peak: float                 # самый сильный момент
    start: float                # предварительные границы (уточняются по речи)
    end: float
    score: float
    signals: dict               # kind -> лучший Event этого сигнала
    clip: dict | None = None    # лучший клип зрителей, если есть

    def describe(self, lang: str = "ru") -> str:
        en = lang == "en"
        parts = []
        if (e := self.signals.get("viewer_clip")):
            parts.append(f"{'viewer clip' if en else 'клип зрителей'} {e.info.get('views', 0):,} 👁".replace(",", " "))
        if (e := self.signals.get("chat_spike")):
            emotes = ", ".join(f"{k}×{v}" for k, v in e.info.get("emotes", [])[:2])
            parts.append(f"{'chat' if en else 'чат'} ×{e.info['ratio']:.1f}" + (f" ({emotes})" if emotes else ""))
        if (e := self.signals.get("loudness")):
            parts.append(f"{'loudness' if en else 'громкость'} +{e.info['db']:.0f} {'dB' if en else 'дБ'}")
        return " · ".join(parts)


def viewer_clip_events(clips: list[dict], video_id: str, weight: float) -> list[Event]:
    """Клипы зрителей этого стрима. Момент — ближе к концу клипа: зритель
    жмёт «клип», когда интересное уже случилось."""
    own = [c for c in clips if c.get("video_id") == video_id and c.get("vod_offset") is not None]
    if not own:
        return []
    top = max(math.log1p(c.get("view_count", 0)) for c in own) or 1.0
    events = []
    for c in own:
        start, dur = float(c["vod_offset"]), float(c.get("duration") or 30)
        rel = math.log1p(c.get("view_count", 0)) / top
        events.append(Event(start + dur * 0.7, weight * (0.3 + 0.7 * rel), "viewer_clip",
                            {"views": c.get("view_count", 0), "start": start, "end": start + dur, "clip": c}))
    return events


def chat_events(messages: list[tuple[float, str]], duration: float, cfg: dict, weight: float) -> list[Event]:
    """Всплески чата: сообщений в окне window секунд в ratio раз больше среднего.
    Бонус за эмоуты-реакции. Чат отстаёт от события на несколько секунд — сдвигаем назад."""
    if not messages or duration <= 0:
        return []
    window = float(cfg.get("spike_window_sec", 10))
    ratio_min = float(cfg.get("spike_ratio", 3.0))
    lag = float(cfg.get("reaction_lag_sec", 4))
    emotes = {e.lower() for e in cfg.get("reaction_emotes", [])}
    emote_weight = float(cfg.get("emote_bonus", 0.5))

    seconds = int(duration) + 1
    per_sec = np.zeros(seconds)
    emote_sec = np.zeros(seconds)
    for t, text in messages:
        i = int(t)
        if 0 <= i < seconds:
            per_sec[i] += 1
            words = text.split()
            if words and any(w.lower() in emotes for w in words):
                emote_sec[i] += 1
    w = int(window)
    counts = np.convolve(per_sec, np.ones(w), mode="valid")       # сообщений в окне, начиная с секунды i
    mean = counts.mean()
    if mean <= 0:
        return []
    ratio = counts / mean
    min_msgs = float(cfg.get("min_messages", 5))
    hot = (ratio >= ratio_min) & (counts >= min_msgs)

    events, i = [], 0
    while i < len(hot):
        if not hot[i]:
            i += 1
            continue
        j = i
        while j + 1 < len(hot) and hot[j + 1]:
            j += 1
        k = i + int(np.argmax(ratio[i:j + 1]))                      # пик всплеска
        lo, hi = k, k + w
        emote_share = emote_sec[lo:hi].sum() / max(1.0, per_sec[lo:hi].sum())
        found = Counter()
        for t, text in messages:
            if lo <= t < hi:
                for word in text.split():
                    if word.lower() in emotes:
                        found[word] += 1
        r = float(ratio[k])
        score = weight * min(3.0, r / ratio_min) + emote_weight * weight * emote_share
        events.append(Event(max(0.0, k - lag), score, "chat_spike",
                            {"ratio": r, "messages": int(counts[k]), "emotes": found.most_common(3)}))
        i = j + 1
    return events


def loudness_series(audio_url: str, step: float = 0.5, rate: int = 8000) -> np.ndarray:
    """Громкость (дБ) каждые step секунд по аудиодорожке; читается потоком, на диск не пишется."""
    proc = subprocess.Popen(
        ["ffmpeg", "-loglevel", "error", "-i", audio_url, "-vn", "-ac", "1", "-ar", str(rate),
         "-f", "s16le", "-"],
        stdout=subprocess.PIPE,
    )
    block = int(rate * step) * 2
    out: list[float] = []
    buf = b""
    assert proc.stdout is not None
    while True:
        chunk = proc.stdout.read(block * 256)
        if not chunk:
            break
        buf += chunk
        n = len(buf) // block
        if n:
            a = np.frombuffer(buf[: n * block], np.int16).astype(np.float32).reshape(n, -1) / 32768.0
            rms = np.sqrt((a * a).mean(axis=1) + 1e-12)
            out.extend((20 * np.log10(rms)).tolist())
            buf = buf[n * block:]
    if proc.wait() != 0 and not out:
        raise RuntimeError("ffmpeg не смог прочитать звук записи")
    return np.array(out)


def loudness_events(db: np.ndarray, cfg: dict, weight: float, step: float = 0.5) -> list[Event]:
    """Резкие скачки громкости: громкость за 1 с выше фона (медиана за 2 мин) на threshold_db
    и при этом среди самых громких мест стрима (выше level_percentile всех замеров).
    Второе условие отсекает обычную речь после тишины (включил микрофон, вернулся с паузы)."""
    if len(db) < 10:
        return []
    thr = float(cfg.get("threshold_db", 12))
    floor = max(float(cfg.get("min_level_db", -40)),
                float(np.percentile(db, float(cfg.get("level_percentile", 95)))))
    short = (db + np.append(db[1:], db[-1])) / 2          # громкость за 1 с (без нулей на краях)
    base_n = int(cfg.get("baseline_sec", 120) / step)
    # медиана скользящего окна — по прореженному ряду, чтобы было быстро на 8-часовом стриме
    stride = max(1, int(5 / step))
    coarse = db[::stride]
    half = max(1, base_n // stride // 2)
    padded = np.pad(coarse, half, mode="edge")
    windows = np.lib.stride_tricks.sliding_window_view(padded, 2 * half + 1)
    base = np.repeat(np.median(windows, axis=1), stride)[: len(db)]
    if len(base) < len(db):
        base = np.pad(base, (0, len(db) - len(base)), mode="edge")
    excess = short - base
    hot = np.flatnonzero((excess >= thr) & (short >= floor))
    if not len(hot):
        return []
    # точки ближе 10 с друг к другу — один всплеск
    groups = np.split(hot, np.flatnonzero(np.diff(hot) > int(10 / step)) + 1)
    events = []
    for g in groups:
        k = int(g[np.argmax(excess[g])])
        e = float(excess[k])
        events.append(Event(k * step, weight * min(3.0, e / thr), "loudness", {"db": e}))
    return events


def merge_candidates(events: list[Event], settings: dict, merge_window: float = 30) -> list[Candidate]:
    """Сливает близкие события в кандидатов и сортирует по сумме сигналов."""
    min_len, max_len = float(settings["min_len"]), float(settings["max_len"])
    target = max(min_len, min(max_len, float(settings.get("target_len", 30))))
    groups: list[list[Event]] = []
    for e in sorted(events, key=lambda e: e.t):
        if groups and e.t - groups[-1][-1].t < merge_window:
            groups[-1].append(e)
        else:
            groups.append([e])

    out = []
    for g in groups:
        best: dict[str, Event] = {}
        for e in g:
            if e.kind not in best or e.score > best[e.kind].score:
                best[e.kind] = e
        score = sum(e.score for e in best.values())
        peak_event = max(best.values(), key=lambda e: e.score)
        clip_ev = best.get("viewer_clip")
        if clip_ev:
            # границы клипа зрителя — хорошая заготовка: в нём уже есть момент
            start, end = clip_ev.info["start"], clip_ev.info["end"]
            peak = clip_ev.t
        else:
            peak = peak_event.t
            start, end = peak - 0.65 * target, peak + 0.35 * target
        if end - start > max_len:
            start = max(start, peak - 0.7 * max_len)
            end = start + max_len
        if end - start < min_len:
            end = start + min_len
        start = max(0.0, start)
        out.append(Candidate(peak, start, end, score, best, clip_ev.info["clip"] if clip_ev else None))
    out.sort(key=lambda c: c.score, reverse=True)
    return out
