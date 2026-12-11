"""Образцы монтажа: адрес Worker'а, подпись и маленькая копия ролика для ИИ."""
import json
import subprocess

from clipper import learn


def test_base_url_and_secret():
    assert learn.base_url("https://w.example/report") == "https://w.example"
    assert learn.base_url("https://w.example/") == "https://w.example"
    assert len(learn.secret("123:abc")) == 64


def test_shrink_makes_small_vertical_copy(tmp_path):
    src = tmp_path / "src.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30:duration=2",
                    "-f", "lavfi", "-i", "sine=duration=2", "-shortest", "-c:v", "libx264", "-c:a", "aac", str(src)], check=True)
    out = learn.shrink(src, tmp_path / "ref.mp4")
    info = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(out)],
                                     capture_output=True, text=True, check=True).stdout)
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    assert (v["width"], v["height"]) == (360, 640)
    assert any(s["codec_type"] == "audio" for s in info["streams"])


def test_download_error_is_reported(monkeypatch, tmp_path):
    sent = []

    class R:
        ok = True

        def json(self):
            return {"ok": True}

    monkeypatch.setenv("IN_REF", json.dumps({"id": "r1"}))
    monkeypatch.setenv("IN_REPORT_URL", "https://w.example/report")
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "1:x")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(learn.requests, "post", lambda url, **kw: sent.append((url, kw)) or R())
    assert learn.main() == 1
    url, kw = sent[0]
    assert url == "https://w.example/ref"
    assert kw["params"]["id"] == "r1" and kw["params"]["error"]
