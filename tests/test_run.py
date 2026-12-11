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


def clip(cid, views, offset, dur=30.0, video_id="v1"):
    return {"id": cid, "url": f"https://clips/{cid}", "view_count": views, "duration": dur,
            "video_id": video_id, "vod_offset": offset}


def test_top_takes_most_viewed_and_merges_same_moment():
    clips = [clip("a", 50, 100), clip("b", 900, 2000), clip("c", 300, 2010, dur=8),
             clip("d", 700, 5000, dur=12), clip("e", 10, 9000)]
    top = run.top_selection(clips, 3, 30)
    assert [m.clip["id"] for m in top] == ["b", "d", "a"]  # c — тот же момент, что b
    assert top[0].merged == 2
    assert top[1].duration == 12  # короткий клип берётся целиком, без фильтра min_len


class FakeTg:
    def __init__(self):
        self.messages, self.videos = [], []

    def message(self, text):
        self.messages.append(text)

    def video(self, path, caption, **kw):
        self.videos.append(caption)


def test_process_top_sends_horizontal_from_vod(monkeypatch, tmp_path):
    from datetime import datetime, timezone
    from types import SimpleNamespace
    layouts = []
    monkeypatch.setattr(run, "vod_stream_url", lambda vid: "https://hls/v1.m3u8")
    monkeypatch.setattr(run, "render_vertical", lambda src, out, start, dur, layout, *a, **k: layouts.append(layout))
    monkeypatch.setattr(run, "probe", lambda p: {"width": 1920, "height": 1080})
    stream = SimpleNamespace(started=datetime(2026, 12, 10, tzinfo=timezone.utc), title="t", vod_url="https://v")
    tg = FakeTg()
    clips = [clip(str(i), 100 - i, i * 100) for i in range(12)]
    sent = run.process_top(tg, "Lacy", stream, True, clips, {"max_clips": 7}, {}, tmp_path)
    assert sent == 7 and len(tg.videos) == 7
    assert set(layouts) == {"original"}
    assert "топ-7" in tg.messages[0]
    tg2 = FakeTg()
    assert run.process_top(tg2, "Lacy", stream, True, [], {"max_clips": 5}, {}, tmp_path) == 0
    assert "ни одного клипа" in tg2.messages[0]


def test_progress_reports_steps(monkeypatch):
    posts = []
    monkeypatch.setattr(run.requests, "post", lambda url, json, headers, timeout: posts.append((url, __import__("copy").deepcopy(json))))
    p = run.Progress("https://w.dev/report", "tok", "abc123", ["Стрим", "Чат", "Нарезка"])
    p.step(1, detail="скачиваю")
    p.step(2, detail="клип 1 из 4", pct=0)
    p.finish(4, 4, "отправлено 4 из 4")
    url, body = posts[-1]
    assert url == "https://w.dev/progress" and body["job_id"] == "abc123"
    assert body["status"] == "done" and body["sent"] == 4
    assert [s["state"] for s in body["steps"]] == ["done", "done", "done"]
    assert posts[1][1]["steps"][1]["state"] == "done" and posts[1][1]["steps"][2]["state"] == "active"
    p.step(2)
    p.fail("boom")
    assert posts[-1][1]["status"] == "error" and posts[-1][1]["steps"][2]["state"] == "error"
    run.Progress(None, "tok", "abc").step(0)  # без адреса ничего не шлёт
    assert len(posts) == 5
