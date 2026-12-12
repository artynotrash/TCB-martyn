"""Кадрирование 9:16 по людям в кадре (MediaPipe, детектор объектов «person»).

Правила (из ТЗ):
- рамка на всю высоту кадра, двигается только по горизонтали, без зума;
- по умолчанию — по центру и стоит на месте;
- кадры смотрятся раз в 0,5 с; если люди не по центру — рамка один раз сдвигается под них;
- если люди перемещаются — рамка плавно едет за ними (сглаживание, ограничение скорости);
- если двое не помещаются — берём главного (самого крупного) и помечаем «проверь кадр»;
- резкая смена кадра (переключили камеру, сменился ракурс) — рамка в тот же кадр встаёт
  на новое место, а не едет к нему через весь экран; каждый «план» между склейками считается отдельно.

Мелкие фигуры (камера стримера в углу поверх игры, люди на фоне) не учитываются —
иначе рамка уезжала бы в угол на игровых стримах.
"""
from __future__ import annotations

import re
import subprocess
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

MODEL_URL = ("https://storage.googleapis.com/mediapipe-models/object_detector/"
             "efficientdet_lite0/int8/latest/efficientdet_lite0.tflite")
MODEL_PATH = Path.home() / ".cache" / "clipper" / "efficientdet_lite0.tflite"
SAMPLE_W = 640
SCENE_THRESHOLD = 0.32   # насколько сильно меняется картинка, чтобы считать это сменой кадра (0–1)
MIN_SHOT = 0.4           # склейки чаще этого не считаем (мигание, вспышки)
JUMP = 0.001             # рамка перескакивает за 1 мс — внутри одного кадра видео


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


def parse_cuts(log: str, min_gap: float = MIN_SHOT) -> list[float]:
    """Секунды склеек из лога showinfo (pts_time:…), без слишком частых."""
    cuts: list[float] = []
    for m in re.finditer(r"pts_time:\s*([0-9.]+)", log):
        t = float(m.group(1))
        if t >= min_gap and (not cuts or t - cuts[-1] >= min_gap):
            cuts.append(round(t, 3))
    return cuts


def sample_people(src: str, start: float, duration: float, src_w: int, src_h: int,
                  step: float = 0.5, min_score: float = 0.45, cuts_out: list | None = None
                  ) -> list[list[tuple[float, float, float]]]:
    """Кадр каждые step секунд → список людей (x0, x1, высота) в долях кадра.
    cuts_out — сюда кладутся секунды резких смен кадра (за тот же проход по видео)."""
    import mediapipe as mp
    h = int(round(SAMPLE_W * src_h / src_w / 2) * 2)
    base = ["ffmpeg", "-hide_banner", "-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", src]
    frames_out = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    raw = None
    if cuts_out is not None:
        # Первый кадр проходит всегда (eq(n,0)): если склеек нет совсем, новый ffmpeg иначе падает,
        # потому что во второй выход не пришло ни одного кадра. Секунда 0 склейкой не считается.
        proc = subprocess.run(
            base[:2] + ["-loglevel", "info"] + base[2:] + [
                "-filter_complex",
                f"[0:v]split=2[a][b];[a]fps={1 / step},scale={SAMPLE_W}:{h}[o];"
                f"[b]scale=160:90,select='eq(n,0)+gt(scene,{SCENE_THRESHOLD})',showinfo[s]",
                "-map", "[o]", *frames_out, "-map", "[s]", "-f", "null", "-"],
            capture_output=True,
        )
        if proc.returncode == 0:
            raw = proc.stdout
            cuts_out.extend(parse_cuts(proc.stderr.decode("utf-8", "replace")))
        else:  # не вышло — кадрируем без склеек, как раньше
            print("scene detection failed:", proc.stderr.decode("utf-8", "replace")[-400:])
    if raw is None:
        raw = subprocess.run(base[:2] + ["-loglevel", "error"] + base[2:] + [
            "-vf", f"fps={1 / step},scale={SAMPLE_W}:{h}", *frames_out], check=True, capture_output=True).stdout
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
              cfg: dict | None = None, step: float = 0.5, cuts: list[float] | None = None) -> CropPlan:
    """По найденным людям строит движение рамки (x левого края во времени).
    cuts — секунды резких смен кадра: там рамка перескакивает сразу, а планы считаются отдельно."""
    cfg = cfg or {}
    cw = min(src_w, int(src_h * 9 / 16) // 2 * 2)
    max_x = src_w - cw
    center_x = max_x / 2
    plan = CropPlan(width=cw)
    if max_x <= 0 or not samples:
        plan.keyframes = [(0.0, 0.0 if max_x <= 0 else center_x)]
        return plan
    cuts = sorted(c for c in (cuts or []) if 0 < c < len(samples) * step)
    if cuts:
        bounds = [0.0] + cuts + [float("inf")]
        keys: list[tuple[float, float]] = []
        for a, b in zip(bounds, bounds[1:]):
            # кадры плана: сэмплы после склейки (с запасом в кадр) и до следующей
            idx = [i for i in range(len(samples)) if a + (0.05 if a else 0) <= i * step < b]
            sub = plan_crop([samples[i] for i in idx], src_w, src_h, cfg, step) if idx else None
            part = sub.keyframes if sub else [(0.0, keys[-1][1] if keys else center_x)]
            plan.check_frame = plan.check_frame or bool(sub and sub.check_frame)
            t0 = idx[0] * step if idx else a
            shifted = [(max(a, t0 + t), x) for t, x in part]
            if keys:
                keys.append((a - JUMP, keys[-1][1]))   # до склейки — где была
                shifted[0] = (a, shifted[0][1])       # в момент склейки — сразу на новом месте
            keys.extend(shifted)
        plan.keyframes = keys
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


def shot_centers(samples: list[list[tuple[float, float, float]]], cuts: list[float] | None,
                 visible: float = 1.0, cfg: dict | None = None, step: float = 0.5) -> list[tuple[float, float | None]]:
    """Центр внимания каждого плана (между склейками): [(начало плана, центр 0–1 или None — людей нет)].
    Без слежения: на весь план одно место (медиана). visible — какая доля ширины кадра видна;
    если люди не помещаются, берём главного (самого крупного)."""
    min_h = float((cfg or {}).get("min_person_height", 0.3))
    bounds = [0.0] + sorted(c for c in (cuts or []) if c > 0) + [float("inf")]
    out: list[tuple[float, float | None]] = []
    for a, b in zip(bounds, bounds[1:]):
        centers = []
        for i, people in enumerate(samples):
            if not (a + (0.05 if a else 0) <= i * step < b):
                continue
            big = [p for p in people if p[2] >= min_h]
            if not big:
                continue
            x0, x1 = min(p[0] for p in big), max(p[1] for p in big)
            if x1 - x0 <= visible * 0.95:
                centers.append((x0 + x1) / 2)
            else:
                m = max(big, key=lambda p: (p[1] - p[0]) * p[2])
                centers.append((m[0] + m[1]) / 2)
        if a == 0.0 or centers or out:
            out.append((a, float(np.median(centers)) if centers else None))
    return out


def blur_shift(center: float | None, zoom: float, default: float = 0.5) -> float:
    """Сдвиг картинки в режиме «размытие» (0 — левый край, 1 — правый), чтобы center был посередине.
    Край картинки на экран не выходит (сдвиг ограничен 0–1); если картинка не шире экрана — не двигаем."""
    if center is None or zoom <= 1.0:
        return default
    return round(max(0.0, min(1.0, (center * zoom - 0.5) / (zoom - 1))), 4)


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
