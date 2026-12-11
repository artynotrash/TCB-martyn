"""Формат «Вебка + экран»: поиск окна вебки и раскладка."""
import subprocess
from pathlib import Path

import numpy as np

from clipper import webcam
from clipper.render import probe, render_vertical


def _scene(n=6, cam=(40, 200, 200, 150), seed=1):
    """Кадры 640×360: «игра» из меняющегося шума + неподвижное окно вебки с рамкой."""
    rng = np.random.default_rng(seed)
    frames = []
    x, y, w, h = cam
    for _ in range(n):
        f = rng.integers(0, 255, (360, 640, 3), dtype=np.uint8)
        f[y:y + h, x:x + w] = 90                        # фон вебки
        f[y + 60:y + h, x + 70:x + 130] = 200           # «человек»
        f[y:y + 2, x:x + w] = f[y + h - 2:y + h, x:x + w] = 255
        f[y:y + h, x:x + 2] = f[y:y + h, x + w - 2:x + w] = 255
        frames.append(f)
    return np.stack(frames)


def test_refine_box_finds_overlay_edges():
    frames = _scene()
    gx, gy = webcam.edge_maps(frames)
    person = ((40 + 70) / 640, (200 + 60) / 360, (40 + 130) / 640, (200 + 150) / 360)
    box = webcam.refine_box(gx, gy, person)
    want = [40 / 640, 200 / 360, 200 / 640, 150 / 360]
    assert all(abs(a - b) < 0.02 for a, b in zip(box, want)), box


def test_stable_person_is_small_and_still():
    small = (0.06, 0.6, 0.2, 0.95)
    frames = [[small, (0.5, 0.1, 0.55, 0.3)], [small], [(0.061, 0.6, 0.2, 0.95)], [small], []]
    assert webcam.stable_person(frames) == tuple(np.median([[*small], [*small], [0.061, 0.6, 0.2, 0.95], [*small]], axis=0))
    big = (0.3, 0.05, 0.7, 0.98)  # человек на весь кадр — IRL, вебки нет
    assert webcam.stable_person([[big]] * 5) is None
    assert webcam.stable_person([[small], [], [], [], []]) is None  # мелькнул один раз


def test_default_split_matches_cam_aspect():
    s = webcam.default_split([0.0, 0.6, 0.25, 0.25 * 1920 / 1080 * 9 / 16 * 1080 / 1080], 1920, 1080)
    # вебка 16:9 → верх 1080×608 (≈0.316 высоты)
    assert 0.3 < s["r"] < 0.33
    assert s["game"][1] == 0 and abs(s["game"][0] + s["game"][2] / 2 - 0.5) < 1e-3
    w, h, x, y = webcam.region_box(s["cam"], 1920, 1080, 1080, int(1920 * s["r"]) // 2 * 2)
    assert x + w <= 1920 and y + h <= 1080 and w > 0 and h > 0
    assert webcam.clean_split({"r": 5, "cam": [2, -1, 0.3], "game": ["0.2", 0, 0.5]}) == {
        "r": 0.7, "cam": [1.0, 0.0, 0.3], "game": [0.2, 0.0, 0.5]}
    assert webcam.clean_split({"cam": "x"}) is None


def test_render_split_is_vertical(tmp_path):
    src = tmp_path / "s.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=3",
                    "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:v", "libx264", "-c:a", "aac", "-shortest", str(src)],
                   check=True)
    split = {"r": 0.42, "cam": [0.05, 0.6, 0.3], "game": [0.25, 0.0, 0.5]}
    out = render_vertical(src, tmp_path / "o.mp4", start=0, duration=2, layout="split", cfg={"preset": "ultrafast"}, split=split)
    info = probe(Path(out))
    assert (info["width"], info["height"]) == (1080, 1920)


def test_overlay_needs_solid_edges():
    frames = _scene()
    gx, gy = webcam.edge_maps(frames)
    box = [40 / 640, 200 / 360, 200 / 640, 150 / 360]
    assert webcam.is_overlay(webcam.coverage(gx, gy, box))
    # тот же «человек», но без рамки вокруг (IRL) — не вебка
    rng = np.random.default_rng(3)
    yy, xx = np.mgrid[0:360, 0:640]
    plain = np.stack([np.repeat(((np.sin(xx / 37 + k) + np.cos(yy / 23 - k)) * 60 + 128).astype(np.uint8)[..., None], 3, axis=2)
                      for k in rng.uniform(0, 6, 6)])  # плавная картинка, которая всё время меняется
    gx2, gy2 = webcam.edge_maps(plain)
    assert not webcam.is_overlay(webcam.coverage(gx2, gy2, box))
    assert not webcam.is_overlay({"left": None, "right": 0.02, "top": 0.34, "bottom": None})  # IRL с реального клипа
    assert webcam.is_overlay({"left": None, "right": 0.46, "top": 0.91, "bottom": 0.85})       # вебка в Valorant
