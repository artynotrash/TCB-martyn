import json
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


def _fake_vod(monkeypatch, n_candidates=12):
    from datetime import datetime, timezone
    from types import SimpleNamespace
    from clipper.detect import Candidate, Event
    renders = type("Renders", (list,), {})()  # слои рендера; .srcs — откуда резали
    srcs = renders.srcs = []
    cands = [Candidate(peak=100.0 * i + 50, start=100.0 * i + 40, end=100.0 * i + 70, score=3 - i * 0.1, signals={"loudness": Event(100.0 * i + 50, 1.0, "loudness", {"db": 14})})
             for i in range(n_candidates)]
    monkeypatch.setattr(run, "find_candidates", lambda *a, **k: (cands, []))
    monkeypatch.setattr(run, "Transcriber", lambda cfg: SimpleNamespace(words=lambda *a: []))
    monkeypatch.setattr(run, "render_vertical", lambda src, out, start, dur, layout, *a, **k: renders.append(layout) or srcs.append(src))
    monkeypatch.setattr(run, "probe", lambda p: {"width": 1920, "height": 1080})
    monkeypatch.setattr(run, "vod_stream_url", lambda vid, fmt=None: "https://hls720" if fmt and "720" in fmt else "https://hls")
    monkeypatch.setattr(run, "sample_people", lambda *a, **k: [])
    monkeypatch.setattr(run, "plan_crop", lambda *a, **k: None)
    monkeypatch.setattr(run, "clip_media", lambda raw, dur, moment, w, h, cfg, wd, name: (
        {"track": [[0.0, 0.5]]}, {"v": Path(f"{name}.mp4"), "p": None}))
    stream = SimpleNamespace(started=datetime(2026, 12, 10, tzinfo=timezone.utc), title="t", vod_url="https://v", video_id="v1")
    return stream, renders


def test_auto_sends_only_raw_horizontal(monkeypatch, tmp_path):
    stream, renders = _fake_vod(monkeypatch)
    tg = FakeTg()
    settings = {"mode": "auto", "max_clips": 10, "min_len": 15, "max_len": 60, "layout": "crop"}
    assert run.process_vod(tg, "Lacy", stream, "https://hls", settings, {}, tmp_path) == 10
    assert renders == ["original"] * 10
    assert len(tg.videos) == 10 and all("сырой фрагмент" in c for c in tg.videos)
    assert "клип зрителей" not in "".join(tg.videos)


def test_manual_cut_sends_raw_and_records_clips(monkeypatch, tmp_path):
    stream, renders = _fake_vod(monkeypatch)
    tg = FakeTg()
    records = []
    settings = {"max_clips": 3, "min_len": 15, "max_len": 60, "job_id": "job123", "ui_lang": "en"}
    media = []
    assert run.process_vod(tg, "Lacy", stream, "https://hls", settings, {}, tmp_path,
                           sink=lambda r, m=None: (records.append(r), media.append(m))) == 3
    assert renders == ["original"] * 3  # всё сырое: вертикальный клип собирается в редакторе
    assert renders.srcs == ["https://hls"] * 3  # сырые фрагменты — в качестве стрима
    assert len(tg.videos) == 3 and all("raw fragment" in c for c in tg.videos)
    assert "Found 12 moments" in tg.messages[1] and "loudness +14 dB" in tg.videos[0]
    r = next(x for x in records if x["id"] == "job12301")  # клипы делаются параллельно — порядок любой
    assert sorted(x["id"] for x in records) == ["job12301", "job12302", "job12303"]
    assert r["id"] == "job12301" and r["kind"] == "cut" and r["video_id"] == "v1" and r["vod"]
    assert r["win"] == [25.0, 85.0] and r["sel"] == [40.0, 70.0]  # момент ±15 с
    assert r["src"] == [1920, 1080] and r["track"] == [[0.0, 0.5]]
    assert {"v": Path("01.mp4"), "p": None} in media  # превью для редактора


class FakeTgSent(FakeTg):
    def video(self, path, caption, **kw):
        self.videos.append((caption, kw))
        return {"message_id": 77, "video": {"thumbnail": {"file_id": "THUMB"}}}


def test_build_renders_plate_and_updates_clip(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(run, "vod_stream_url", lambda vid: "https://hls/" + vid)
    monkeypatch.setattr(run, "probe", lambda p: {"width": 1920, "height": 1080, "has_audio": True})
    monkeypatch.setattr(run, "render_vertical", lambda src, out, start, dur, layout, cfg, **k: calls.append((start, dur, layout, k)))
    tg = FakeTgSent()
    records = []
    settings = {"mode": "build", "ui_lang": "ru", "build": {
        "id": "job12301", "video_id": "v1", "start": 41, "end": 69.5, "format": "crop", "frame": 0.25,
        "text": "Чат не поверил 😂", "style": {"bg": "black", "pos": "bottom"}, "display": "Lacy", "msg": 55}}
    assert run.process_build(tg, settings, {}, tmp_path, sink=records.append)
    start, dur, layout, k = calls[0]
    assert (start, dur, layout) == (41, 28.5, "crop") and k["frame_x"] == 0.25 and k["crop_plan"] is None
    assert k["overlay"].exists()  # плашка нарисована
    caption, kw = tg.videos[0]
    assert "готовый клип" in caption and "Чат не поверил" in caption and kw["reply_to"] == 55
    assert records == [{"id": "job12301", "built": {"format": "crop", "text": "Чат не поверил 😂", "start": 41.0,
                                                     "end": 69.5, "at": records[0]["built"]["at"], "msg": 77,
                                                     "thumb": "THUMB"}}]


def test_build_wide_without_text_has_no_plate(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(run, "vod_stream_url", lambda vid: "https://hls/" + vid)
    monkeypatch.setattr(run, "probe", lambda p: {"width": 1920, "height": 1080, "has_audio": True})
    monkeypatch.setattr(run, "render_vertical", lambda src, out, start, dur, layout, cfg, **k: calls.append((layout, k)))
    tg = FakeTgSent()
    settings = {"mode": "build", "build": {"video_id": "v1", "start": 0, "end": 10, "format": "wide"}}
    assert run.process_build(tg, settings, {}, tmp_path)
    assert calls[0][0] == "original" and calls[0][1]["overlay"] is None


def test_build_params_rejects_bad_ranges():
    import pytest
    for b in ({"video_id": "v1", "start": 10, "end": 11}, {"video_id": "v1", "start": 0, "end": 500}, {"start": 0, "end": 10}):
        with pytest.raises(ValueError):
            run.build_params(b)
    p = run.build_params({"video_id": "v1", "start": 0, "end": 10, "format": "zzz", "frame": "auto"})
    assert p["format"] == "crop" and p["frame"] == "auto" and p["style"]["bg"] == "white"
    assert (p["zoom"], p["bx"]) == (1.35, 0.5)
    p = run.build_params({"video_id": "v1", "start": 0, "end": 10, "format": "blur", "zoom": "9", "bx": -2})
    assert (p["zoom"], p["bx"]) == (3.0, 0.0)
    assert run.build_params({"video_id": "v1", "start": 0, "end": 10, "zoom": "x"})["zoom"] == 1.35


def test_raw_height_option_uses_light_stream(monkeypatch, tmp_path):
    stream, renders = _fake_vod(monkeypatch)
    settings = {"max_clips": 2, "min_len": 15, "max_len": 60}
    run.process_vod(FakeTg(), "Lacy", stream, "https://hls", settings, {"clips": {"raw_height": 720}}, tmp_path)
    assert renders.srcs == ["https://hls720"] * 2


def test_words_file_keeps_fragment_speech(tmp_path):
    from clipper.speech import Word
    words = [Word(98.0, 99.0, "before"), Word(100.5, 101.0, "Whoa."), Word(130.0, 130.5, "end."), Word(141.0, 142.0, "after")]
    f = run.words_file(words, 100.0, 40.0, tmp_path / "w.json")
    assert json.loads(f.read_text()) == [[0.5, 1.0, "Whoa."], [30.0, 30.5, "end."]]
    assert run.words_file([], 0, 10, tmp_path / "x.json") is None


def test_build_params_skips_are_relative_and_clean():
    p = run.build_params({"video_id": "v1", "start": 100, "end": 130,
                          "skips": [[105, 108.5], [107, 109], [100.1, 100.2], [120, 140], "x", [None, 1]]})
    # от начала клипа, по порядку, без наложений и слишком коротких; край обрезан по концу клипа
    assert p["skips"] == [(5.0, 8.5), (20.0, 30.0)]
    assert run.build_params({"video_id": "v1", "start": 0, "end": 10})["skips"] == []


def test_build_passes_skips_and_reports_short_length(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(run, "vod_stream_url", lambda vid: "https://hls/" + vid)
    monkeypatch.setattr(run, "probe", lambda p: {"width": 1920, "height": 1080, "has_audio": True})
    monkeypatch.setattr(run, "render_vertical", lambda src, out, start, dur, layout, cfg, **k: calls.append((dur, k["skips"])))
    tg = FakeTgSent()
    settings = {"mode": "build", "ui_lang": "ru", "build": {
        "id": "job12301", "video_id": "v1", "start": 40, "end": 70, "format": "blur", "skips": [[45, 49], [60, 62]]}}
    assert run.process_build(tg, settings, {}, tmp_path)
    assert calls == [(30.0, [(5.0, 9.0), (20.0, 22.0)])]
    assert tg.videos[0][1]["duration"] == 24.0


def test_build_blur_focus_on_people_sets_shift_per_shot(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(run, "vod_stream_url", lambda vid: "https://hls/" + vid)
    monkeypatch.setattr(run, "probe", lambda p: {"width": 1920, "height": 1080, "has_audio": True})

    def fake_sample(src, start, dur, w, h, cuts_out=None):
        cuts_out.append(2.0)
        return [[(0.7, 0.85, 0.8)]] * 4 + [[(0.42, 0.58, 0.8)]] * 4
    monkeypatch.setattr(run, "sample_people", fake_sample)
    monkeypatch.setattr(run, "render_vertical", lambda src, out, start, dur, layout, cfg, **k: calls.append(k["blur"]))
    settings = {"mode": "build", "build": {"id": "job12301", "video_id": "v1", "start": 0, "end": 4,
                                           "format": "blur", "zoom": 1.35, "bx": 0.5, "bauto": True}}
    assert run.process_build(FakeTgSent(), settings, {}, tmp_path)
    zoom, bx = calls[0]
    assert zoom == 1.35 and bx == [(0.0, 1.0), (2.0, 0.5)]
