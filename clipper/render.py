"""Рендер клипа (H.264 + AAC) с подбором битрейта под лимит Telegram.

Вертикальный 1080×1920 (crop / blur) или горизонтальный как в стриме (original, для /topN).

Рамка 9:16 (crop) стоит там, где её поставили в редакторе (frame_x), или едет за людьми
(crop_plan, MediaPipe); blur — широкий кадр с размытыми полосами. Плашка с текстом —
прозрачная PNG поверх кадра (overlay, см. plate.py).
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path


def probe(path: Path | str) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)],
        check=True, capture_output=True, text=True,
    ).stdout
    data = json.loads(out)
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), {})
    has_audio = any(s.get("codec_type") == "audio" for s in data.get("streams", []))
    return {
        "width": int(video.get("width", 0)),
        "height": int(video.get("height", 0)),
        "duration": float(data.get("format", {}).get("duration", 0) or 0),
        "has_audio": has_audio,
    }


def crop_window(src_w: int, src_h: int, center_x: float | None = None) -> tuple[int, int, int]:
    """Рамка 9:16 на всю высоту кадра: (ширина, высота, x). Только горизонтальный сдвиг."""
    w = min(src_w, int(src_h * 9 / 16) // 2 * 2)
    cx = src_w / 2 if center_x is None else center_x
    x = int(round(cx - w / 2))
    x = max(0, min(src_w - w, x))
    return w, src_h, x


def output_size(src_w: int, src_h: int, layout: str, out_w: int = 1080, out_h: int = 1920) -> tuple[int, int]:
    """Размер готового кадра: вертикальный out_w×out_h или горизонтальный как в стриме (≤1920×1080)."""
    if layout != "original":
        return out_w, out_h
    k = min(1.0, 1920 / max(src_w, 1), 1080 / max(src_h, 1))
    return int(src_w * k) // 2 * 2, int(src_h * k) // 2 * 2


def video_filter(src_w: int, src_h: int, layout: str, out_w: int = 1080, out_h: int = 1920,
                 blur_zoom: float = 1.35, crop_plan=None, sendcmd_file: str | None = None,
                 frame_x: float | None = None, blur_x: float = 0.5, split: dict | None = None) -> str:
    """frame_x — где стоит рамка 9:16: 0 = у левого края, 0.5 = по центру, 1 = у правого.
    blur: blur_zoom — ширина картинки в долях ширины кадра (1 = ровно по ширине, больше — крупнее и
    бока обрезаются, меньше — размытие и по бокам); blur_x — сдвиг по горизонтали (0 — левый край)."""
    if layout == "original":
        # Горизонтальный кадр как в стриме, без обрезки (команда /topN): не больше 1920×1080.
        return ("[0:v]scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:flags=lanczos,"
                "scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[v]")
    if layout == "split":
        # вебка сверху, экран снизу (split — {"r", "cam", "game"}, см. webcam.py)
        from .webcam import default_split, split_filter
        return split_filter(src_w, src_h, split or default_split(None, src_w, src_h, out_w, out_h), out_w, out_h)
    if layout == "blur":
        zoom = max(0.5, min(3.0, float(blur_zoom)))
        if isinstance(blur_x, (list, tuple)):
            # центр внимания по планам: [(секунда начала плана, сдвиг)] — на склейке картинка сразу встаёт на место
            pts = [(float(t), round(max(0.0, min(1.0, float(x))), 4)) for t, x in blur_x] or [(0.0, 0.5)]
            bx = str(pts[-1][1])
            for i in range(len(pts) - 2, -1, -1):
                bx = f"if(lt(t,{pts[i + 1][0]:.3f}),{pts[i][1]},{bx})"
        else:
            bx = round(max(0.0, min(1.0, float(blur_x))), 4)
        fg_w = max(2, int(out_w * zoom) // 2 * 2)
        return (
            f"[0:v]split=2[bgsrc][fgsrc];"
            f"[bgsrc]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,"
            f"crop={out_w}:{out_h},boxblur=luma_radius=30:luma_power=2,eq=brightness=-0.08[bg];"
            f"[fgsrc]scale={fg_w}:-2:flags=lanczos,"
            f"crop=w='min(iw,{out_w})':h='min(ih,{out_h})':x='(iw-ow)*{bx}':y='(ih-oh)/2'[fg];"
            f"[bg][fg]overlay=x='(W-w)*{bx}':y='(H-h)/2',setsar=1,format=yuv420p[v]"
        )
    w, h, x = crop_window(src_w, src_h)
    if frame_x is not None:
        x = int(round(max(0.0, min(1.0, float(frame_x))) * (src_w - w) / 2) * 2)
    tail = f"scale={out_w}:{out_h}:flags=lanczos,setsar=1,format=yuv420p[v]"
    if crop_plan is not None and crop_plan.keyframes:
        x0 = int(round(crop_plan.keyframes[0][1] / 2) * 2)
        if crop_plan.static or not sendcmd_file:
            return f"[0:v]crop={w}:{h}:{x0}:0,{tail}"
        # рамка едет: x меняется командами sendcmd по кадрам
        return f"[0:v]sendcmd=f='{sendcmd_file}',crop@track=w={w}:h={h}:x={x0}:y=0,{tail}"
    return f"[0:v]crop={w}:{h}:{x}:0,{tail}"


def kept_parts(duration: float, skips) -> list[tuple[float, float]]:
    """Куски, которые остаются после вырезки пауз (секунды от начала клипа)."""
    parts, t = [], 0.0
    for a, b in sorted(skips or []):
        if a - t >= 0.05:
            parts.append((t, a))
        t = max(t, b)
    if duration - t >= 0.05:
        parts.append((t, duration))
    return parts


def skip_filter(video_label: str, parts, has_audio: bool) -> tuple[str, str, str | None]:
    """trim/atrim каждого куска и concat встык. Возвращает (фильтр, метка видео, метка звука)."""
    n = len(parts)
    f = [f"{video_label}split={n}" + "".join(f"[ks{i}]" for i in range(n))]
    if has_audio:
        f.append("[0:a:0]asplit=" + str(n) + "".join(f"[ka{i}]" for i in range(n)))
    pairs = ""
    for i, (a, b) in enumerate(parts):
        f.append(f"[ks{i}]trim=start={a:.3f}:end={b:.3f},setpts=PTS-STARTPTS[kv{i}]")
        pairs += f"[kv{i}]"
        if has_audio:
            f.append(f"[ka{i}]atrim=start={a:.3f}:end={b:.3f},asetpts=PTS-STARTPTS[kb{i}]")
            pairs += f"[kb{i}]"
    f.append(f"{pairs}concat=n={n}:v=1:a={1 if has_audio else 0}[vk]" + ("[ak]" if has_audio else ""))
    return ";".join(f), "[vk]", "[ak]" if has_audio else None


def kept_duration(duration: float, skips) -> float:
    return duration - sum(b - a for a, b in (skips or []))


def video_bitrate_kbps(duration: float, max_mb: float = 48, audio_kbps: int = 128, max_kbps: int = 8000) -> int:
    """Битрейт видео, при котором файл гарантированно влезет в max_mb."""
    duration = max(duration, 1.0)
    budget_kbps = max_mb * 8 * 1024 / duration * 0.92  # 8% запас на контейнер и пики
    return int(max(500, min(max_kbps, budget_kbps - audio_kbps)))


def render_vertical(src: Path | str, dst: Path, start: float, duration: float, layout: str, cfg: dict,
                    crop_plan=None, info: dict | None = None, frame_x: float | None = None,
                    overlay: Path | None = None, blur: tuple[float, float] | None = None,
                    split: dict | None = None, skips=None) -> Path:
    """Рендер отрезка [start, start+duration] исходника. crop_plan (framing.CropPlan) —
    куда ставить рамку 9:16 в режиме crop; без него — frame_x или по центру.
    overlay — PNG размером с готовый кадр (плашка с текстом), кладётся поверх."""
    info = info or probe(src)
    out_w, out_h = cfg.get("width", 1080), cfg.get("height", 1920)
    max_mb = cfg.get("max_file_mb", 48)
    audio_kbps = cfg.get("audio_kbps", 128)
    kbps = video_bitrate_kbps(duration, max_mb, audio_kbps, cfg.get("max_video_kbps", 8000))
    sendcmd_file = None
    if layout == "crop" and crop_plan is not None and not crop_plan.static:
        from .framing import sendcmd_script
        sendcmd_file = str(dst.with_suffix(".cmd"))
        Path(sendcmd_file).write_text(sendcmd_script(crop_plan, duration))
    zoom, bx = blur if blur else (cfg.get("blur_zoom", 1.35), 0.5)
    vf = video_filter(info["width"], info["height"], layout, out_w, out_h, zoom,
                      crop_plan if layout == "crop" else None, sendcmd_file, frame_x, bx, split)
    out_label = "[v]"
    if overlay:
        vf += ";[v][1:v]overlay=0:0:format=auto,format=yuv420p[vo]"
        out_label = "[vo]"
    # вырезанные паузы (секунды от start): кадры и звук в них выкидываются, остальное склеивается встык
    skips = [(float(a), float(b)) for a, b in (skips or []) if 0 <= float(a) < float(b) <= duration]
    audio_map = "0:a:0"
    if skips:
        parts = kept_parts(duration, skips)
        sf, out_label, audio_label = skip_filter(out_label, parts, info["has_audio"])
        vf += ";" + sf
        if audio_label:
            audio_map = audio_label
        kbps = video_bitrate_kbps(kept_duration(duration, skips), max_mb, audio_kbps, cfg.get("max_video_kbps", 8000))

    for _ in range(3):
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            # -t до -i: ограничивает чтение исходника (после вырезки пауз готовый клип короче)
            "-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", str(src),
        ]
        if overlay:
            cmd += ["-i", str(overlay)]
        cmd += [
            "-filter_complex", vf, "-map", out_label,
        ]
        if info["has_audio"]:
            cmd += ["-map", audio_map, "-c:a", "aac", "-b:a", f"{audio_kbps}k", "-ac", "2"]
        cmd += [
            "-c:v", "libx264", "-preset", cfg.get("preset", "veryfast"), "-profile:v", "high",
            "-b:v", f"{kbps}k", "-maxrate", f"{int(kbps * 1.3)}k", "-bufsize", f"{kbps * 2}k",
            "-movflags", "+faststart", str(dst),
        ]
        subprocess.run(cmd, check=True)
        size_mb = dst.stat().st_size / 1024 / 1024
        if size_mb <= max_mb:
            return dst
        kbps = int(kbps * max_mb / size_mb * 0.85)
    raise RuntimeError(f"Не удалось ужать клип до {max_mb} МБ")

