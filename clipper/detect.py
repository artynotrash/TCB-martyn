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
