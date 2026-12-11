import json

import numpy as np

from clipper.detect import Event, chat_events, loudness_events, merge_candidates, viewer_clip_events
from clipper.framing import plan_crop, sendcmd_script
from clipper.speech import Word, pauses, snap_bounds
from clipper.twitch import parse_chat

CHAT_CFG = {"spike_window_sec": 10, "spike_ratio": 3.0, "min_messages": 5, "reaction_lag_sec": 4,
            "reaction_emotes": ["KEKW", "LUL"], "emote_bonus": 0.5}
S = {"min_len": 15, "max_len": 60, "max_clips": 8, "target_len": 30}


def test_chat_spike_found_with_emotes_and_lag():
    msgs = [(float(t), "hi") for t in range(0, 3600, 6)]                  # фон: 1 сообщение в 6 с
    msgs += [(1000 + i * 0.2, "KEKW" if i % 2 else "LUL omg") for i in range(40)]  # 40 сообщений за 8 с
    ev = chat_events(sorted(msgs), 3600, CHAT_CFG, weight=2.0)
    assert len(ev) == 1
    e = ev[0]
    assert 990 <= e.t <= 1000                                              # сдвинут назад на задержку чата
    assert e.info["ratio"] > 10
    assert dict(e.info["emotes"])["KEKW"] == 20


def test_chat_quiet_stream_has_no_spikes():
    msgs = [(float(t), "hi") for t in range(0, 3600, 5)]
    assert chat_events(msgs, 3600, CHAT_CFG, 2.0) == []


def test_loudness_spike():
    db = np.full(2 * 1800, -30.0) + np.random.default_rng(1).normal(0, 1, 3600)
    db[2000:2006] = -10                                                    # 3 с крика на 1000-й секунде
    ev = loudness_events(db, {"threshold_db": 12, "level_percentile": 95, "min_level_db": -40, "baseline_sec": 120}, 1.0)
    assert len(ev) == 1 and 999 <= ev[0].t <= 1003 and ev[0].info["db"] > 12


def test_merge_combines_signals_and_ranks():
    clip = {"id": "c", "url": "u", "video_id": "v", "vod_offset": 980, "duration": 30, "view_count": 500}
    events = viewer_clip_events([clip], "v", 3.0)
    events += [Event(995, 2.0, "chat_spike", {"ratio": 5, "emotes": []}),
               Event(1002, 1.0, "loudness", {"db": 12}),
               Event(5000, 1.5, "loudness", {"db": 14})]
    c = merge_candidates(events, S)
    assert len(c) == 2
    assert c[0].clip is clip and set(c[0].signals) == {"viewer_clip", "chat_spike", "loudness"}
    assert (c[0].start, c[0].end) == (980, 1010)                           # границы клипа зрителей
    assert 15 <= c[1].end - c[1].start <= 60 and c[1].start < 5000 < c[1].end
    assert "клип зрителей" in c[0].describe() and "чат ×5.0" in c[0].describe()


def words(spec):
    return [Word(a, b, "w") for a, b in spec]


def test_snap_to_pauses_not_mid_word():
    w = words([(98.0, 99.0), (99.1, 100.4), (101.5, 102.0), (102.1, 125.0), (126.0, 129.5), (130.6, 131.0)])
    s, e = snap_bounds(100.0, 128.0, w, 15, 60)
    assert abs(s - 100.95) < 0.01                                          # пауза 100.4–101.5
    assert abs(e - 130.05) < 0.01                                          # договорил фразу до 129.5
    assert pauses([]) == []


def test_snap_respects_max_len():
    w = words([(i, i + 0.8) for i in range(0, 120)])                       # паузы 0.2 c — не годятся
    s, e = snap_bounds(10, 100, w, 15, 60)
    assert e - s <= 60.0001


def test_plan_static_center_when_people_centered():
    samples = [[(0.42, 0.58, 0.8)]] * 10
    p = plan_crop(samples, 1920, 1080)
    assert p.static and p.keyframes[0][1] == (1920 - 606) / 2 and not p.check_frame


def test_plan_shifts_once_when_person_on_side():
    samples = [[(0.05, 0.25, 0.8)]] * 10
    p = plan_crop(samples, 1920, 1080)
    assert p.static and p.keyframes[0][1] < 100


def test_plan_ignores_small_webcam_overlay():
    samples = [[(0.85, 0.95, 0.15)]] * 10                                  # камера в углу поверх игры
    p = plan_crop(samples, 1920, 1080)
    assert p.static and p.keyframes[0][1] == (1920 - 606) / 2


def test_plan_follows_smoothly_and_limits_speed():
    samples = [[(0.05, 0.2, 0.8)]] * 6 + [[(0.75, 0.9, 0.8)]] * 14       # человек перешёл направо
    p = plan_crop(samples, 1920, 1080, {"max_speed": 0.5})
    xs = [x for _, x in p.keyframes]
    assert not p.static and xs[-1] > xs[0]
    assert max(abs(b - a) for a, b in zip(xs, xs[1:])) <= 606 * 0.5 * 0.5 + 1e-6
    assert "crop@track x" in sendcmd_script(p, 10)


def test_plan_two_people_too_far_apart_flags_check():
    samples = [[(0.02, 0.15, 0.9), (0.85, 0.98, 0.6)]] * 8
    p = plan_crop(samples, 1920, 1080)
    assert p.check_frame and p.keyframes[0][1] < 200                       # взял более крупного (левого)


def test_parse_chat(tmp_path):
    f = tmp_path / "chat.json"
    f.write_text(json.dumps({"comments": [
        {"content_offset_seconds": 5.5, "message": {"body": "KEKW"}},
        {"content_offset_seconds": 1, "message": {"fragments": [{"text": "hi "}, {"text": "LUL"}]}},
    ]}))
    assert parse_chat(f) == [(1.0, "hi LUL"), (5.5, "KEKW")]
