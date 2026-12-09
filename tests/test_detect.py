from clipper.detect import select_viewer_clips

S = {"min_len": 15, "max_len": 60, "max_clips": 3}


def clip(i, views, offset, dur=30.0, video="v1"):
    return {"id": f"c{i}", "url": f"https://clips.twitch.tv/c{i}", "view_count": views,
            "vod_offset": offset, "duration": dur, "video_id": video, "created_at": "2026-01-01T00:00:00Z"}


def test_top_by_views_and_merge_close():
    clips = [clip(1, 10, 100), clip(2, 500, 110), clip(3, 300, 1000), clip(4, 50, 2000), clip(5, 400, 3000)]
    got = select_viewer_clips(clips, S, merge_window=30)
    assert [m.clip["id"] for m in got] == ["c2", "c5", "c3"]


def test_merge_counts_duplicates():
    clips = [clip(1, 100, 100), clip(2, 90, 120), clip(3, 80, 125)]
    got = select_viewer_clips(clips, S)
    assert len(got) == 1 and got[0].merged == 3


def test_too_short_skipped_too_long_trimmed_from_end():
    clips = [clip(1, 100, 100, dur=10), clip(2, 90, 500, dur=60)]
    got = select_viewer_clips(clips, {"min_len": 15, "max_len": 40, "max_clips": 8})
    assert len(got) == 1
    assert got[0].clip["id"] == "c2" and got[0].duration == 40 and got[0].start == 20


def test_without_vod_offset_uses_created_at():
    a = clip(1, 100, None); a["created_at"] = "2026-01-01T00:00:00Z"
    b = clip(2, 90, None); b["created_at"] = "2026-01-01T00:00:10Z"
    c = clip(3, 80, None); c["created_at"] = "2026-01-01T01:00:00Z"
    got = select_viewer_clips([a, b, c], S)
    assert [m.clip["id"] for m in got] == ["c1", "c3"]
