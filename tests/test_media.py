import subprocess

import clipper.media as media


def test_preview_and_poster_from_real_video(tmp_path):
    src = tmp_path / "raw.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30",
                    "-f", "lavfi", "-i", "sine", "-t", "4", "-c:v", "libx264", "-c:a", "aac", str(src)], check=True)
    v = media.preview_video(src, tmp_path / "p.mp4")
    p = media.poster(src, tmp_path / "p.jpg", 2)
    assert v and v.stat().st_size < src.stat().st_size
    assert p and p.stat().st_size > 1000
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=height",
                          "-of", "csv=p=0", str(v)], capture_output=True, text=True).stdout.strip()
    assert out == "360"


def test_track_is_fractions(monkeypatch, tmp_path):
    from clipper.framing import CropPlan
    monkeypatch.setattr(media, "sample_people", lambda *a, **k: [[]])
    monkeypatch.setattr(media, "plan_crop", lambda *a, **k: CropPlan(width=608, keyframes=[(0.0, 0.0), (0.5, 656.0), (1.0, 1312.0)]))
    assert media.people_track(tmp_path / "x.mp4", 1, 1920, 1080) == [[0.0, 0.0], [0.5, 0.5], [1.0, 1.0]]


def test_upload_media(monkeypatch, tmp_path):
    f = tmp_path / "p.jpg"
    f.write_bytes(b"jpg")
    calls = []

    class R:
        ok = True
    monkeypatch.setattr(media.requests, "post", lambda url, **kw: calls.append((url, kw)) or R())
    assert media.upload_media("https://w.dev/report", "tok", "abc12301", "p", f)
    url, kw = calls[0]
    assert url == "https://w.dev/media" and kw["params"] == {"id": "abc12301", "kind": "p"} and kw["data"] == b"jpg"
    assert not media.upload_media(None, "tok", "abc12301", "p", f)
