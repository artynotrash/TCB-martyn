from yt_dlp import YoutubeDL

from clipper.twitch import CLIP_FORMAT


def pick(formats):
    ydl = YoutubeDL({"quiet": True})
    selector = ydl.build_format_selector(CLIP_FORMAT)
    ctx = {"formats": formats, "incomplete_formats": False, "has_merged_format": False}
    return [f["format_id"] for f in selector(ctx)]


def fmt(fid, height, ext="mp4"):
    return {"format_id": fid, "height": height, "ext": ext, "url": f"https://x/{fid}.{ext}",
            "vcodec": "avc1", "acodec": "mp4a", "protocol": "https"}


def test_portrait_variant_is_never_chosen():
    formats = [fmt("360", 360), fmt("1080", 1080), fmt("portrait-1080", 1920), fmt("portrait-720", 1280)]
    assert pick(formats) == ["1080"]


def test_only_landscape_when_portrait_is_listed_last():
    formats = [fmt("portrait-1080", 1920), fmt("720", 720)]
    assert pick(formats) == ["720"]
