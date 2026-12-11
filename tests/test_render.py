import shutil
import subprocess
from pathlib import Path

import pytest

from clipper.render import crop_window, probe, render_vertical, video_bitrate_kbps


def test_crop_window_center_and_clamp():
    assert crop_window(1920, 1080) == (606, 1080, 657)
    assert crop_window(1920, 1080, center_x=0)[2] == 0
    assert crop_window(1920, 1080, center_x=1920)[2] == 1920 - 606
    assert crop_window(500, 1080)[0] == 500  # уже узкий кадр — не шире исходника


def test_bitrate_fits_limit():
    for dur in (15, 60, 180):
        kbps = video_bitrate_kbps(dur, max_mb=48, audio_kbps=128)
        assert (kbps + 128) * dur / 8 / 1024 < 48


@pytest.fixture(scope="module")
def sample(tmp_path_factory):
    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg не установлен")
    path = tmp_path_factory.mktemp("v") / "sample.mp4"
    subprocess.run([
        "ffmpeg", "-y", "-loglevel", "error",
        "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=6",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
        "-c:v", "libx264", "-c:a", "aac", "-shortest", str(path),
    ], check=True)
    return path


@pytest.mark.parametrize("layout", ["crop", "blur"])
def test_render_vertical(sample, tmp_path, layout):
    out = render_vertical(sample, tmp_path / f"{layout}.mp4", start=1, duration=4, layout=layout,
                          cfg={"preset": "ultrafast"})
    info = probe(Path(out))
    assert (info["width"], info["height"]) == (1080, 1920)
    assert info["has_audio"]
    assert 3.5 < info["duration"] < 4.6


def test_render_original_keeps_landscape(sample, tmp_path):
    out = render_vertical(sample, tmp_path / "orig.mp4", start=1, duration=3, layout="original",
                          cfg={"preset": "ultrafast"})
    info = probe(Path(out))
    assert (info["width"], info["height"]) == (1280, 720)  # исходник 1280×720 не растягивается


@pytest.mark.parametrize("blur", [(0.7, 0.0), (2.6, 1.0), (3.0, 0.3)])
def test_render_blur_zoom_and_shift(sample, tmp_path, blur):
    """Размер и сдвиг картинки в blur: и мельче кадра, и крупнее — всегда 1080×1920."""
    out = render_vertical(sample, tmp_path / "b.mp4", start=1, duration=2, layout="blur",
                          cfg={"preset": "ultrafast"}, blur=blur)
    info = probe(Path(out))
    assert (info["width"], info["height"]) == (1080, 1920)


def test_render_cuts_out_pauses(sample, tmp_path):
    out = render_vertical(sample, tmp_path / "skip.mp4", 0.5, 4.0, "blur", {}, skips=[(1.0, 2.0), (3.0, 3.5)])
    info = probe(out)
    assert info["has_audio"] and abs(info["duration"] - 2.5) < 0.15
