"""Вебка поверх игры / рабочего стола: где она на кадре.

Для формата «Вебка + экран» (split): вебка вырезается и идёт наверх, экран — вниз,
как в большинстве нарезок. Как ищем:

1. Несколько кадров клипа → детектор людей (MediaPipe). Вебка — это небольшой человек,
   который стоит на одном месте почти во всех кадрах. Если человек крупный (полкадра и больше) —
   это IRL / камера на весь экран, вебки нет.
2. Края окна вебки: у оверлея ровные края, которые не двигаются, а игра под ним всё время меняется.
   Усредняем перепады яркости по кадрам и ищем самые сильные вертикальные и горизонтальные линии
   рядом с человеком. Не нашли край — берём разумный запас вокруг человека.

Результат — [x, y, w, h] в долях кадра (0–1) или None.
"""
from __future__ import annotations

import subprocess
import traceback

import numpy as np

from .framing import _detector

SAMPLE_W = 640


def _frames(src: str, duration: float, src_w: int, src_h: int, n: int = 8, start: float = 0.0) -> np.ndarray:
    h = int(round(SAMPLE_W * src_h / max(1, src_w) / 2) * 2)
    fps = n / max(1.0, duration)
    raw = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-ss", f"{start:.3f}", "-i", src, "-t", f"{duration:.3f}",
         "-vf", f"fps={fps:.4f},scale={SAMPLE_W}:{h}", "-frames:v", str(n),
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True, capture_output=True, timeout=300,
    ).stdout
    size = SAMPLE_W * h * 3
    return np.frombuffer(raw[: len(raw) // size * size], np.uint8).reshape(-1, h, SAMPLE_W, 3)


def _people(frames: np.ndarray) -> list[list[tuple[float, float, float, float]]]:
    """Люди на каждом кадре: (x0, y0, x1, y1) в долях кадра."""
    import mediapipe as mp
    h, w = frames.shape[1:3]
    out = []
    with _detector(0.4) as det:
        for f in frames:
            res = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(f)))
            out.append([(d.bounding_box.origin_x / w, d.bounding_box.origin_y / h,
                         (d.bounding_box.origin_x + d.bounding_box.width) / w,
                         (d.bounding_box.origin_y + d.bounding_box.height) / h) for d in res.detections])
    return out


def stable_person(people: list[list[tuple[float, float, float, float]]], min_share: float = 0.5,
                  max_height: float = 0.62) -> tuple[float, float, float, float] | None:
    """Небольшой человек, который почти всё время на одном месте (это и есть вебка)."""
    n = len(people)
    if not n:
        return None
    boxes = [b for frame in people for b in frame if (b[3] - b[1]) < max_height and (b[2] - b[0]) < 0.5]
    best, best_hits = None, 0
    for b in boxes:
        cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        near = [o for o in boxes if abs((o[0] + o[2]) / 2 - cx) < 0.07 and abs((o[1] + o[3]) / 2 - cy) < 0.09]
        frames_hit = sum(1 for frame in people if any(o in frame for o in near))
        if frames_hit > best_hits or (frames_hit == best_hits and best and len(near) > len(best)):
            best, best_hits = near, frames_hit
    if not best or best_hits < max(2, n * min_share):
        return None
    return tuple(float(np.median([o[i] for o in best])) for i in range(4))  # type: ignore[return-value]


def edge_maps(frames: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Перепады яркости на среднем кадре: всё, что двигается (игра), размывается,
    а неподвижные края окна вебки остаются чёткими. gx — вертикальные линии, gy — горизонтальные."""
    g = frames.astype(np.float32).mean(axis=3).mean(axis=0)
    return np.abs(np.diff(g, axis=1)), np.abs(np.diff(g, axis=0))   # (h, w-1), (h-1, w)


def coverage(gx: np.ndarray, gy: np.ndarray, box: list[float], thr: float = 14.0) -> dict:
    """Насколько сплошные края у прямоугольника: доля точек вдоль каждой стороны с чётким перепадом.
    Сторона на краю кадра — None (её не проверить)."""
    h, w = gx.shape[0], gy.shape[1]
    x0, y0 = int(round(box[0] * w)), int(round(box[1] * h))
    x1, y1 = int(round((box[0] + box[2]) * w)), int(round((box[1] + box[3]) * h))
    rows, cols = slice(max(0, y0), min(h, y1)), slice(max(0, x0), min(w, x1))

    def col(c):  # вертикальная линия между пикселями c-1 и c (берём лучший из соседних столбцов)
        cs = [k for k in (c - 2, c - 1, c) if 0 <= k < gx.shape[1]]
        return float((gx[rows][:, cs].max(axis=1) > thr).mean()) if cs else 0.0

    def row(r):
        rs = [k for k in (r - 2, r - 1, r) if 0 <= k < gy.shape[0]]
        return float((gy[rs][:, cols].max(axis=0) > thr).mean()) if rs else 0.0

    return {"left": None if x0 <= 1 else col(x0), "right": None if x1 >= w - 1 else col(x1),
            "top": None if y0 <= 1 else row(y0), "bottom": None if y1 >= h - 1 else row(y1)}


def is_overlay(cov: dict) -> bool:
    """Окно вебки — это ровная рамка: хотя бы две стороны внутри кадра, и они в основном сплошные.
    (На IRL-кадре вокруг человека таких линий нет: 2–35 %, у настоящей вебки 45–90 %.)"""
    inner = [v for v in cov.values() if v is not None]
    return len(inner) >= 2 and sum(inner) / len(inner) >= 0.5 and min(inner) >= 0.35


def refine_box(gx: np.ndarray, gy: np.ndarray, person: tuple[float, float, float, float]) -> list[float]:
    """Края окна вебки вокруг человека (всё в долях кадра)."""
    h, w = gx.shape[0], gy.shape[1]
    px0, py0, px1, py1 = person[0] * w, person[1] * h, person[2] * w, person[3] * h
    pw, ph = max(4.0, px1 - px0), max(4.0, py1 - py0)
    def best(scores: list[tuple[int, float]]) -> int | None:
        """Самая сильная линия, если она явно выделяется среди соседних."""
        if len(scores) < 3:
            return None
        i, s = max(scores, key=lambda t: t[1])
        typical = float(np.median([v for _, v in scores]))
        return i if s > 12.0 and s > typical * 2.2 else None

    r0, r1 = int(max(0, py0)), int(min(h - 1, py1))
    rows = slice(r0, max(r0 + 1, r1))
    left = best([(c, float(gx[rows, c].mean())) for c in range(int(max(0, px0 - 1.6 * pw)), int(max(0, px0 - 1)))])
    right = best([(c + 1, float(gx[rows, c].mean())) for c in range(int(min(w - 2, px1 + 1)), int(min(w - 1, px1 + 1.6 * pw)))])
    # края кадра — тоже край вебки (вебка в углу)
    if left is None and px0 - 1.6 * pw <= 0:
        left = 0
    if right is None and px1 + 1.6 * pw >= w - 1:
        right = w
    if left is None and right is not None:
        left = int(max(0, px0 - (right - px1)))
    if right is None and left is not None:
        right = int(min(w, px1 + (px0 - left)))
    if left is None:
        left, right = int(max(0, px0 - 0.7 * pw)), int(min(w, px1 + 0.7 * pw))

    cols = slice(int(left), max(int(left) + 1, int(right) - 1))
    top = best([(r, float(gy[r, cols].mean())) for r in range(int(max(0, py0 - 1.2 * ph)), int(max(0, py0 - 1)))])
    bottom = best([(r + 1, float(gy[r, cols].mean())) for r in range(int(max(0, py1 - 0.15 * ph)), int(min(h - 1, py1 + 0.8 * ph)))])
    if top is None:
        top = 0 if py0 - 1.2 * ph <= 0 else int(max(0, py0 - 0.35 * ph))
    if bottom is None:
        bottom = h if py1 + 0.8 * ph >= h - 1 else int(min(h, py1 + 0.05 * ph))
    box = [left / w, top / h, (right - left) / w, (bottom - top) / h]
    aspect = box[2] * w / max(1e-6, box[3] * h)
    if box[2] * box[3] > 0.45 or not 0.5 < aspect < 2.8 or box[2] < 0.05 or box[3] < 0.08:
        # что-то не то — запас вокруг человека с пропорцией 4:3
        cw = min(1.0, pw * 2.2 / w)
        ch = min(1.0, cw * w * 3 / 4 / h)
        cx = (px0 + px1) / 2 / w
        box = [min(1 - cw, max(0.0, cx - cw / 2)), min(1 - ch, max(0.0, py1 / h - ch)), cw, ch]
    return [round(v, 4) for v in box]


def detect_webcam(src: str, duration: float, src_w: int, src_h: int, start: float = 0.0) -> list[float] | None:
    """[x, y, w, h] окна вебки в долях кадра или None (вебки нет / не нашли)."""
    try:
        frames = _frames(src, duration, src_w, src_h, start=start)
        if not len(frames):
            return None
        person = stable_person(_people(frames))
        if person is None:
            return None
        gx, gy = edge_maps(frames)
        box = refine_box(gx, gy, person)
        cov = coverage(gx, gy, box)
        print("webcam: person", [round(v, 3) for v in person], "box", box, "edges", cov)
        return box if is_overlay(cov) else None  # краёв нет — это не оверлей, а IRL-кадр
    except Exception:  # noqa: BLE001 — без вебки формат split просто не предложим
        traceback.print_exc()
        return None


# --- раскладка «Вебка + экран» -------------------------------------------------------------

def region_box(box: list[float], src_w: int, src_h: int, rw: int, rh: int) -> tuple[int, int, int, int]:
    """[x, y, w] (доли кадра; высота — из пропорции области rw×rh) → (w, h, x, y) в пикселях, внутри кадра."""
    aspect = rw / rh
    pw = max(16.0, min(float(src_w), box[2] * src_w))
    ph = pw / aspect
    if ph > src_h:
        ph = float(src_h)
        pw = ph * aspect
    x = min(max(0.0, box[0] * src_w), src_w - pw)
    y = min(max(0.0, box[1] * src_h), src_h - ph)
    ev = lambda v: int(v) // 2 * 2  # noqa: E731
    return ev(pw), ev(ph), ev(x), ev(y)


def default_split(cam: list[float] | None, src_w: int, src_h: int, out_w: int = 1080, out_h: int = 1920) -> dict:
    """Раскладка по найденной вебке: высота верха — по пропорции вебки, экран — по центру на всю высоту."""
    if cam:
        cam_aspect = cam[2] * src_w / max(1e-6, cam[3] * src_h)
        r = min(0.55, max(0.25, out_w / cam_aspect / out_h))
        top_aspect = out_w / (out_h * r)
        if cam_aspect > top_aspect:         # вебка шире области: режем бока
            w = cam[3] * src_h * top_aspect / src_w
            cam_box = [cam[0] + (cam[2] - w) / 2, cam[1], w]
        else:                               # вебка выше: режем сверху-снизу
            h = cam[2] * src_w / top_aspect / src_h
            cam_box = [cam[0], cam[1] + (cam[3] - h) / 2, cam[2]]
    else:
        r = 0.4
        cam_box = [0.0, 0.0, 0.3]
    bot_aspect = out_w / (out_h * (1 - r))
    gw = min(1.0, src_h * bot_aspect / src_w)
    gx = 0.5 - gw / 2
    if cam:  # чуть отодвигаем экран от вебки, чтобы она не попала вниз второй раз (не больше чем на 10 %)
        if cam[0] + cam[2] / 2 < 0.5:
            gx = min(gx + 0.1, max(gx, cam[0] + cam[2]))
        else:
            gx = max(gx - 0.1, min(gx, cam[0] - gw))
        gx = min(1 - gw, max(0.0, gx))
    return {"r": round(r, 3), "cam": [round(v, 4) for v in cam_box], "game": [round(gx, 4), 0.0, round(gw, 4)]}


def clean_split(raw: dict | None) -> dict | None:
    if not isinstance(raw, dict):
        return None

    def box(v):
        try:
            x, y, w = (float(t) for t in list(v)[:3])
        except (TypeError, ValueError):
            return None
        return [min(1.0, max(0.0, x)), min(1.0, max(0.0, y)), min(1.0, max(0.02, w))]

    cam, game = box(raw.get("cam")), box(raw.get("game"))
    if not cam or not game:
        return None
    try:
        r = min(0.7, max(0.2, float(raw.get("r", 0.4))))
    except (TypeError, ValueError):
        r = 0.4
    return {"r": r, "cam": cam, "game": game}


def split_filter(src_w: int, src_h: int, split: dict, out_w: int = 1080, out_h: int = 1920) -> str:
    """ffmpeg: вебка сверху, экран снизу → [v]."""
    top_h = int(out_h * split["r"]) // 2 * 2
    bot_h = out_h - top_h
    cw, ch, cx, cy = region_box(split["cam"], src_w, src_h, out_w, top_h)
    gw, gh, gx, gy = region_box(split["game"], src_w, src_h, out_w, bot_h)
    return (f"[0:v]split=2[cs][gs];"
            f"[cs]crop={cw}:{ch}:{cx}:{cy},scale={out_w}:{top_h}:flags=lanczos,setsar=1[top];"
            f"[gs]crop={gw}:{gh}:{gx}:{gy},scale={out_w}:{bot_h}:flags=lanczos,setsar=1[bot];"
            f"[top][bot]vstack=inputs=2,format=yuv420p[v]")
