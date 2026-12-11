"""Плашка с текстом поверх клипа: прозрачная PNG размером с кадр, ffmpeg кладёт её сверху.

Стиль приходит из редактора в мини-приложении:
    bg       — цвет плашки: white | black | purple | yellow | red | none (без плашки)
    opacity  — непрозрачность плашки, 0–100
    color    — цвет текста: white | black | yellow | purple | red
    font     — шрифт: tiktok (TikTok Sans — стандартный шрифт TikTok) | montserrat
    weight   — толщина текста: 500 (обычный) | 700 (жирный) | 900 (очень жирный)
    outline  — обводка текста: 0 | 1 (тонкая) | 2 (толстая); цвет — контрастный к тексту
    pos      — где плашка: top | middle | bottom
    y        — центр плашки по высоте, доля кадра 0.05–0.95 (ползунок); если есть — важнее pos
    px, py   — поля плашки слева-справа и сверху-снизу, в долях размера шрифта (длина и высота плашки)
    rad      — закругление углов: 0 — прямые, 1 — полностью круглые края
    lh       — межстрочный интервал, в долях размера шрифта

Шрифты TikTok Sans и Montserrat (оба OFL, лежат в clipper/fonts) — кириллица и латиница, переменная толщина.
Эмодзи рисуются цветным шрифтом Noto Color Emoji, если он есть в системе.
"""
from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT_DIR = Path(__file__).resolve().parent / "fonts"
# файл шрифта и значения осей (порядок осей — как в файле) для нужной толщины
FONTS = {
    "tiktok": (FONT_DIR / "TikTokSans[opsz,slnt,wdth,wght].ttf", lambda w: [36, 100, w, 0]),  # opsz, wdth, wght, slnt
    "montserrat": (FONT_DIR / "Montserrat[wght].ttf", lambda w: [w]),
}
WEIGHTS = (500, 700, 900)
EMOJI_FONTS = ["/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
               "/usr/share/fonts/noto/NotoColorEmoji.ttf"]
EMOJI_SIZE = 109  # цветной шрифт эмодзи рисуется только в этом размере

COLORS = {
    "white": (255, 255, 255), "black": (17, 17, 17), "purple": (138, 75, 255),
    "yellow": (255, 210, 31), "red": (255, 59, 78),
}
DEFAULT_STYLE = {"bg": "white", "opacity": 100, "color": "black", "weight": 700, "outline": 0, "pos": "top", "font": "tiktok"}
# форма плашки: (меньше, больше, по умолчанию)
SHAPE = {"px": (0.2, 3.0, 0.6), "py": (0.05, 1.5, 0.34), "rad": (0.0, 1.0, 0.38), "lh": (0.8, 2.2, 1.22)}
MAX_CHARS = 70
MAX_LINES = 2
# центр плашки по высоте, доля кадра: вертикальный кадр / горизонтальный
POS_Y = {"top": (0.16, 0.13), "middle": (0.5, 0.5), "bottom": (0.8, 0.85)}

EMOJI_RE = re.compile(
    "(?:[\U0001F000-\U0001FAFF☀-➿⬀-⯿⌀-⏿←-⇿〰〽㊗㊙]"
    "[️‍\U0001F3FB-\U0001F3FF]*(?:‍[\U0001F000-\U0001FAFF☀-➿][️]?)*"
    "|[\U0001F1E6-\U0001F1FF]{2})")


def clean_style(style: dict | None) -> dict:
    s = {**DEFAULT_STYLE, **(style or {})}
    if s["bg"] not in COLORS and s["bg"] != "none":
        s["bg"] = DEFAULT_STYLE["bg"]
    if s["color"] not in COLORS:
        s["color"] = DEFAULT_STYLE["color"]
    try:
        s["opacity"] = max(0, min(100, int(s["opacity"])))
    except (TypeError, ValueError):
        s["opacity"] = 100
    def num(v, default):
        try:
            return int(float(v))
        except (TypeError, ValueError):
            return default
    s["weight"] = min(WEIGHTS, key=lambda w: abs(w - num(s["weight"], 700)))
    if s["font"] not in FONTS:
        s["font"] = DEFAULT_STYLE["font"]
    s["outline"] = max(0, min(2, num(s["outline"], 0)))
    if s["pos"] not in POS_Y:
        s["pos"] = "top"
    try:
        s["y"] = max(0.05, min(0.95, float(s.get("y"))))
    except (TypeError, ValueError):
        s["y"] = None
    for k, (lo, hi, default) in SHAPE.items():
        try:
            v = float(s.get(k, default))
            s[k] = round(max(lo, min(hi, v)), 3) if v == v else default
        except (TypeError, ValueError):
            s[k] = default
    return s


def clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()[:MAX_CHARS]


def contrast(rgb: tuple[int, int, int]) -> tuple[int, int, int]:
    """Чёрная обводка для светлого текста, белая — для тёмного."""
    lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255
    return (0, 0, 0) if lum > 0.55 else (255, 255, 255)


@lru_cache(maxsize=32)
def _font(size: int, weight: int, family: str = "tiktok") -> ImageFont.FreeTypeFont:
    path, axes = FONTS.get(family, FONTS["tiktok"])
    f = ImageFont.truetype(str(path), size)
    try:
        f.set_variation_by_axes(axes(weight))
    except Exception:  # noqa: BLE001 — старый FreeType без переменных шрифтов: будет обычная толщина
        pass
    return f


@lru_cache(maxsize=1)
def _emoji_font():
    for p in EMOJI_FONTS:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, EMOJI_SIZE)
            except OSError:
                pass
    return None


def _runs(line: str) -> list[tuple[str, bool]]:
    """Строка → куски (текст, эмодзи?)."""
    out, pos = [], 0
    for m in EMOJI_RE.finditer(line):
        if m.start() > pos:
            out.append((line[pos:m.start()], False))
        out.append((m.group(0), True))
        pos = m.end()
    if pos < len(line):
        out.append((line[pos:], False))
    return out


def _width(line: str, font, size: int) -> float:
    ef = _emoji_font()
    w = 0.0
    for chunk, is_emoji in _runs(line):
        if is_emoji:
            w += (ef.getlength(chunk) * size / EMOJI_SIZE) if ef else 0
        else:
            w += font.getlength(chunk)
    return w


def wrap(text: str, font, size: int, max_w: float) -> list[str] | None:
    """Перенос по словам; None — не влезает в MAX_LINES строк."""
    lines: list[str] = []
    for word in text.split(" "):
        if lines and _width(lines[-1] + " " + word, font, size) <= max_w:
            lines[-1] += " " + word
        else:
            if _width(word, font, size) > max_w:
                return None
            lines.append(word)
    return lines if len(lines) <= MAX_LINES else None


def layout(text: str, out_w: int, out_h: int, weight: int, family: str = "tiktok") -> tuple[list[str], int]:
    """Подбирает размер шрифта, чтобы текст влез в 2 строки. → (строки, размер)."""
    vertical = out_h > out_w
    base = round(min(out_w, out_h) * (0.062 if vertical else 0.058))
    max_w = out_w * (0.82 if vertical else 0.62)
    size = base
    while size >= base * 0.55:
        lines = wrap(text, _font(size, weight, family), size, max_w)
        if lines:
            return lines, size
        size -= 2
    # совсем длинное слово: режем по символам
    font = _font(size, weight, family)
    lines, cur = [], ""
    for ch in text:
        if _width(cur + ch, font, size) > max_w and cur:
            lines.append(cur)
            cur = ch
        else:
            cur += ch
    lines.append(cur)
    if len(lines) > MAX_LINES:
        lines = lines[:MAX_LINES]
        lines[-1] = lines[-1][:-1] + "…"
    return lines, size


def render_plate(text: str, style: dict | None, out_w: int, out_h: int, dst: Path) -> Path | None:
    """Рисует плашку в PNG размером с кадр. Пустой текст — None (плашки нет)."""
    text = clean_text(text)
    if not text:
        return None
    s = clean_style(style)
    lines, size = layout(text, out_w, out_h, s["weight"], s["font"])
    font = _font(size, s["weight"], s["font"])
    line_h = round(size * s["lh"])
    widths = [_width(ln, font, size) for ln in lines]
    # длинная плашка не шире кадра (почти до краёв)
    pad_x = round(max(0, min(size * s["px"], (out_w * 0.98 - max(widths)) / 2)))
    pad_y = round(size * s["py"])
    box_w = round(max(widths)) + 2 * pad_x
    box_h = line_h * len(lines) + 2 * pad_y
    vertical = out_h > out_w
    cy = out_h * (s["y"] if s["y"] is not None else POS_Y[s["pos"]][0 if vertical else 1])
    x0 = round((out_w - box_w) / 2)
    y0 = round(max(0, min(out_h - box_h, cy - box_h / 2)))

    img = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    if s["bg"] != "none" and s["opacity"] > 0:
        r = round(s["rad"] * min(box_w, box_h) / 2)
        draw.rounded_rectangle([x0, y0, x0 + box_w, y0 + box_h], radius=r,
                               fill=(*COLORS[s["bg"]], round(255 * s["opacity"] / 100)))

    color = COLORS[s["color"]]
    stroke = [0, max(2, round(size * 0.06)), max(4, round(size * 0.12))][s["outline"]]
    stroke_fill = contrast(color)
    ef = _emoji_font()
    for i, (line, w) in enumerate(zip(lines, widths)):
        x = (out_w - w) / 2
        mid = y0 + pad_y + i * line_h + line_h / 2
        for chunk, is_emoji in _runs(line):
            if is_emoji:
                if not ef:
                    continue
                ew = ef.getlength(chunk)
                tile = Image.new("RGBA", (max(1, round(ew)), round(EMOJI_SIZE * 1.2)), (0, 0, 0, 0))
                ImageDraw.Draw(tile).text((0, EMOJI_SIZE * 0.6), chunk, font=ef, embedded_color=True, anchor="lm")
                k = size / EMOJI_SIZE
                tile = tile.resize((max(1, round(tile.width * k)), max(1, round(tile.height * k))), Image.LANCZOS)
                img.alpha_composite(tile, (round(x), round(mid - tile.height / 2)))
                x += ew * k
            else:
                draw.text((x, mid), chunk, font=font, fill=(*color, 255), anchor="lm",
                          stroke_width=stroke, stroke_fill=(*stroke_fill, 255))
                x += font.getlength(chunk)
    dst.parent.mkdir(parents=True, exist_ok=True)
    img.save(dst)
    return dst
