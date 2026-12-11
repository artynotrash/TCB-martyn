from PIL import Image

from clipper.plate import clean_style, contrast, layout, render_plate


def test_empty_text_no_plate(tmp_path):
    assert render_plate("   ", {}, 1080, 1920, tmp_path / "p.png") is None


def test_plate_position_and_size(tmp_path):
    for pos, (lo, hi) in {"top": (0, 0.3), "middle": (0.4, 0.6), "bottom": (0.7, 0.95)}.items():
        p = render_plate("Привет, чат! 😂", {"pos": pos, "bg": "black"}, 1080, 1920, tmp_path / f"{pos}.png")
        img = Image.open(p)
        assert img.size == (1080, 1920) and img.mode == "RGBA"
        box = img.getbbox()
        cy = (box[1] + box[3]) / 2 / 1920
        assert lo < cy < hi, (pos, cy)


def test_no_background_and_opacity(tmp_path):
    p = render_plate("text", {"bg": "white", "opacity": 50}, 1920, 1080, tmp_path / "a.png")
    img = Image.open(p)
    box = img.getbbox()
    corner = img.getpixel((box[0] + 30, box[1] + 3))
    assert 120 <= corner[3] <= 135  # плашка полупрозрачная
    p = render_plate("text", {"bg": "none"}, 1920, 1080, tmp_path / "b.png")
    assert Image.open(p).getpixel((box[0] + 30, box[1] + 3))[3] == 0


def test_long_text_fits_two_lines():
    lines, size = layout("Очень длинный заголовок который точно не поместится в одну строку на вертикальном видео",
                         1080, 1920, 900)
    assert len(lines) <= 2 and size >= 30


def test_style_is_cleaned():
    s = clean_style({"bg": "pink", "opacity": "300", "weight": "720", "outline": 9, "pos": "left", "color": "x"})
    assert s == {"bg": "white", "opacity": 100, "color": "black", "weight": 800, "outline": 2, "pos": "top", "y": None}
    assert contrast((255, 255, 255)) == (0, 0, 0) and contrast((17, 17, 17)) == (255, 255, 255)


def test_vertical_slider_position(tmp_path):
    img = Image.open(render_plate("text", {"y": 0.33, "bg": "black"}, 1080, 1920, tmp_path / "y.png"))
    box = img.getbbox()
    assert abs((box[1] + box[3]) / 2 / 1920 - 0.33) < 0.01
    assert clean_style({"y": "2"})["y"] == 0.95 and clean_style({"y": "x"})["y"] is None


def test_zero_opacity_keeps_text(tmp_path):
    img = Image.open(render_plate("TEXT", {"bg": "white", "opacity": 0, "color": "red"}, 1080, 1920, tmp_path / "o.png"))
    box = img.getbbox()
    assert box is not None  # текст есть
    alphas = [a for *_, a in img.crop(box).getdata()]
    assert max(alphas) == 255 and min(alphas) == 0  # текст непрозрачный, вокруг прозрачно
