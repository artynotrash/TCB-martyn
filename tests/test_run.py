from pathlib import Path

import clipper.run as run
from clipper.detect import Moment


def moment(**clip):
    return Moment(clip={"id": "c1", "url": "https://clips/c1", **clip}, start=5, duration=20)


def test_cuts_from_vod_at_clip_offset(monkeypatch):
    calls = []
    monkeypatch.setattr(run, "vod_stream_url", lambda vid: f"https://hls/{vid}.m3u8")
    monkeypatch.setattr(run, "render_vertical", lambda src, out, start, dur, *a: calls.append((src, start, dur)))
    cache = {}
    assert run.render_from_vod(moment(video_id="v1", vod_offset=100), Path("o.mp4"), cache, "crop", {})
    assert calls == [("https://hls/v1.m3u8", 105.0, 20)]


def test_falls_back_when_no_vod(monkeypatch):
    def broken(vid):
        raise RuntimeError("subscriber-only")
    monkeypatch.setattr(run, "vod_stream_url", broken)
    cache = {}
    assert not run.render_from_vod(moment(video_id="v1", vod_offset=100), Path("o.mp4"), cache, "crop", {})
    assert cache == {"v1": None}  # второй раз не спрашиваем
    assert not run.render_from_vod(moment(video_id=None, vod_offset=None), Path("o.mp4"), {}, "crop", {})
