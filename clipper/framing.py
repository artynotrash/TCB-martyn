"""Кадрирование 9:16 по людям в кадре (MediaPipe, детектор объектов «person»).

Правила (из ТЗ):
- рамка на всю высоту кадра, двигается только по горизонтали, без зума;
- по умолчанию — по центру и стоит на месте;
- кадры смотрятся раз в 0,5 с; если люди не по центру — рамка один раз сдвигается под них;
- если люди перемещаются — рамка плавно едет за ними (сглаживание, ограничение скорости);
- если двое не помещаются — берём главного (самого крупного) и помечаем «проверь кадр».

Мелкие фигуры (камера стримера в углу поверх игры, люди на фоне) не учитываются —
иначе рамка уезжала бы в угол на игровых стримах.
"""
from __future__ import annotations

import subprocess
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

MODEL_URL = ("https://storage.googleapis.com/mediapipe-models/object_detector/"
             "efficientdet_lite0/int8/latest/efficientdet_lite0.tflite")
MODEL_PATH = Path.home() / ".cache" / "clipper" / "efficientdet_lite0.tflite"
SAMPLE_W = 640


@dataclass
class CropPlan:
    width: int                          # ширина рамки в пикселях исходника
    keyframes: list[tuple[float, float]] = field(default_factory=list)  # (секунда клипа, x левого края)
    check_frame: bool = False           # «проверь кадр»: люди не поместились

    @property
    def static(self) -> bool:
        return len({round(x) for _, x in self.keyframes}) <= 1

    def x_at(self, t: float) -> float:
        ts = [k[0] for k in self.keyframes]
        xs = [k[1] for k in self.keyframes]
        return float(np.interp(t, ts, xs))


def _detector(score: float):
    from mediapipe.tasks.python import BaseOptions, vision  # тяжёлый импорт — только когда нужен
    if not MODEL_PATH.exists():
        MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(MODEL_URL, MODEL_PATH)
    opts = vision.ObjectDetectorOptions(
        base_options=BaseOptions(model_asset_path=str(MODEL_PATH)),
        category_allowlist=["person"], score_threshold=score, max_results=6,
    )
    return vision.ObjectDetector.create_from_options(opts)


def sample_people(src: str, start: float, duration: float, src_w: int, src_h: int,
                  step: float = 0.5, min_score: float = 0.45) -> list[list[tuple[float, float, float]]]:
    """Кадр каждые step секунд → список людей (x0, x1, высота) в долях кадра."""
    import mediapipe as mp
    h = int(round(SAMPLE_W * src_h / src_w / 2) * 2)
    raw = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-ss", f"{start:.3f}", "-i", src, "-t", f"{duration:.3f}",
         "-vf", f"fps={1 / step},scale={SAMPLE_W}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True, capture_output=True,
    ).stdout
    frame_bytes = SAMPLE_W * h * 3
    frames = np.frombuffer(raw[: len(raw) // frame_bytes * frame_bytes], np.uint8).reshape(-1, h, SAMPLE_W, 3)
    out = []
    with _detector(min_score) as det:
        for f in frames:
            res = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(f)))
            people = []
            for d in res.detections:
                b = d.bounding_box
                people.append((b.origin_x / SAMPLE_W, (b.origin_x + b.width) / SAMPLE_W, b.height / h))
            out.append(people)
    return out


def plan_crop(samples: list[list[tuple[float, float, float]]], src_w: int, src_h: int,
              cfg: dict | None = None, step: float = 0.5) -> CropPlan:
    """По найденным людям строит движение рамки (x левого края во времени)."""
    cfg = cfg or {}
    cw = min(src_w, int(src_h * 9 / 16) // 2 * 2)
    max_x = src_w - cw
    center_x = max_x / 2
    plan = CropPlan(width=cw)
    if max_x <= 0 or not samples:
        plan.keyframes = [(0.0, 0.0 if max_x <= 0 else center_x)]
        return plan

    min_h = float(cfg.get("min_person_height", 0.3))
    targets: list[float | None] = []
    for people in samples:
        big = [p for p in people if p[2] >= min_h]
        if not big:
            targets.append(None)
            continue
        x0, x1 = min(p[0] for p in big) * src_w, max(p[1] for p in big) * src_w
        if x1 - x0 <= cw * 0.95:
            targets.append((x0 + x1) / 2)
        else:
            plan.check_frame = True
            main = max(big, key=lambda p: (p[1] - p[0]) * p[2])
            targets.append((main[0] + main[1]) / 2 * src_w)

    known = [t for t in targets if t is not None]
    if not known:
        plan.keyframes = [(0.0, center_x)]
        return plan

    clamp = lambda c: float(min(max_x, max(0.0, c - cw / 2)))  # noqa: E731 — центр → левый край
    spread = max(known) - min(known)
    if spread <= cw * float(cfg.get("static_spread", 0.3)):
        # люди почти не двигаются: один раз ставим рамку под них (или оставляем центр)
        med = float(np.median(known))
        x = center_x if abs(med - src_w / 2) < cw * 0.08 else clamp(med)
        plan.keyframes = [(0.0, x)]
        return plan

    # люди двигаются: плавно едем за ними
    filled, last = [], known[0]
    for t in targets:
        last = t if t is not None else last
        filled.append(last)
    deadzone = cw * float(cfg.get("deadzone", 0.12))
    max_step = cw * float(cfg.get("max_speed", 0.5)) * step      # долей ширины рамки в секунду
    alpha = float(cfg.get("smoothing", 0.35))
    x = clamp(filled[0])
    keys = []
    for i, c in enumerate(filled):
        want = clamp(c)
        if abs(want - x) > deadzone:
            move = alpha * (want - x)
            x += max(-max_step, min(max_step, move))
        keys.append((i * step, float(x)))
    plan.keyframes = keys
    return plan


def sendcmd_script(plan: CropPlan, duration: float, fps: float = 30.0, target: str = "crop@track") -> str:
    """Команды ffmpeg sendcmd: x рамки для каждого кадра (линейная интерполяция ключевых точек)."""
    lines = []
    n = int(duration * fps) + 1
    prev = None
    for i in range(n):
        t = i / fps
        x = int(round(plan.x_at(t) / 2) * 2)
        if x != prev:
            lines.append(f"{t:.4f} {target} x {x};")
            prev = x
    return "\n".join(lines) + "\n"
