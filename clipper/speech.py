"""Речь: расшифровка окна вокруг момента (faster-whisper на CPU) и разрезы на паузах.

Модель грузится один раз на запуск. Звук читается ffmpeg'ом прямо из записи стрима
(только нужный отрезок) и передаётся в модель массивом.
"""
from __future__ import annotations

import subprocess
import threading
from dataclasses import dataclass

import numpy as np

RATE = 16000


@dataclass
class Word:
    start: float    # секунды от начала записи стрима
    end: float
    text: str


def read_audio(url: str, start: float, duration: float) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-ss", f"{max(0.0, start):.3f}", "-i", url, "-t", f"{duration:.3f}",
         "-vn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0


class Transcriber:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self._model = None
        self._lock = threading.Lock()  # клипы режутся параллельно, а модель одна

    def _load(self):
        if self._model is None:
            from faster_whisper import WhisperModel  # тяжёлый импорт — только когда нужен
            self._model = WhisperModel(self.cfg.get("model", "small"), device="cpu",
                                       compute_type="int8", cpu_threads=int(self.cfg.get("threads", 4)))
        return self._model

    def words(self, url: str, start: float, duration: float) -> list[Word]:
        if start < 0:                       # момент в самом начале стрима
            duration, start = duration + start, 0.0
        audio = read_audio(url, start, duration)
        if len(audio) < RATE:
            return []
        with self._lock:
            segments, _ = self._load().transcribe(
                audio, word_timestamps=True, vad_filter=True, beam_size=1,
                language=self.cfg.get("language") or None,
            )
            out = []
            for seg in segments:  # распознавание идёт здесь, при переборе
                for w in seg.words or []:
                    out.append(Word(start + w.start, start + w.end, w.word.strip()))
        return out


def pauses(words: list[Word], min_gap: float = 0.3) -> list[float]:
    """Точки разреза: середины пауз между словами (и края речи)."""
    if not words:
        return []
    points = [words[0].start - 0.15]
    for a, b in zip(words, words[1:]):
        if b.start - a.end >= min_gap:
            points.append((a.end + b.start) / 2)
    points.append(words[-1].end + 0.15)
    return points


def _inside_word(t: float, words: list[Word]) -> Word | None:
    for w in words:
        if w.start < t < w.end:
            return w
    return None


def snap_bounds(start: float, end: float, words: list[Word], min_len: float, max_len: float,
                cfg: dict | None = None) -> tuple[float, float]:
    """Двигает начало и конец на ближайшие паузы в речи, не посреди слова.

    Начало ищется чуть раньше или позже (старт сразу с действия), конец — скорее позже,
    чтобы договорить фразу и показать развязку. Длина остаётся в пределах min_len..max_len.
    """
    cfg = cfg or {}
    cuts = pauses(words, float(cfg.get("min_pause", 0.3)))
    if not cuts:
        return start, end
    back, fwd = float(cfg.get("start_back", 4)), float(cfg.get("start_fwd", 2))
    e_back, e_fwd = float(cfg.get("end_back", 2)), float(cfg.get("end_fwd", 5))

    near_start = [p for p in cuts if start - back <= p <= start + fwd]
    if near_start:
        start = min(near_start, key=lambda p: abs(p - start))
    elif (w := _inside_word(start, words)):
        start = w.start - 0.05

    near_end = [p for p in cuts if end - e_back <= p <= end + e_fwd and p > start]
    if near_end:
        # предпочитаем паузу после конца — чтобы фраза закончилась
        after = [p for p in near_end if p >= end]
        end = min(after) if after else max(near_end)
    elif (w := _inside_word(end, words)):
        end = w.end + 0.05

    if end - start > max_len:
        fit = [p for p in cuts if start + min_len <= p <= start + max_len]
        end = max(fit) if fit else start + max_len
    if end - start < min_len:
        fit = [p for p in cuts if start + min_len <= p <= start + max_len]
        end = min(fit) if fit else start + min_len
    return max(0.0, start), end


def transcript_text(words: list[Word], start: float, end: float, limit: int = 160) -> str:
    text = " ".join(w.text for w in words if start <= w.start < end).strip()
    return text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…"
