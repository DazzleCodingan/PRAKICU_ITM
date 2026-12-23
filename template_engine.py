from __future__ import annotations

import copy
from datetime import datetime
import json
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

import pandas as pd
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

HARI_ID = [
    "Senin",
    "Selasa",
    "Rabu",
    "Kamis",
    "Jumat",
    "Sabtu",
    "Minggu",
]

BULAN_ID_SINGKAT = [
    "",
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "Mei",
    "Jun",
    "Jul",
    "Agu",
    "Sep",
    "Okt",
    "Nov",
    "Des",
]

BULAN_ID_PANJANG = [
    "",
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
]


def format_date_tokens(tanggal_str: str) -> dict[str, str]:
    raw = str(tanggal_str or "").strip()
    tokens = {
        "tanggal": raw,
        "tanggal_id": raw,
        "tanggal_panjang": raw,
        "hari": "",
        "bulan": "",
        "bulan_panjang": "",
        "tahun": "",
    }
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%Y/%m/%d", "%d/%m/%Y"):
        try:
            dt = datetime.strptime(raw, fmt)
            hari = HARI_ID[dt.weekday()]
            bln_short = BULAN_ID_SINGKAT[dt.month]
            bln_long = BULAN_ID_PANJANG[dt.month]
            tokens.update(
                {
                    "tanggal_id": f"{dt.day} {bln_short} {dt.year}",
                    "tanggal_panjang": f"{dt.day} {bln_long} {dt.year}",
                    "hari": hari,
                    "bulan": bln_short,
                    "bulan_panjang": bln_long,
                    "tahun": str(dt.year),
                }
            )
            return tokens
        except ValueError:
            continue
    return tokens

BASE_DIR = Path(__file__).resolve().parent
CONFIG_FILE = BASE_DIR / "template_config.json"
TEMPLATES_DIR = BASE_DIR / "templates"
ASSETS_DIR = TEMPLATES_DIR / "assets"
FONTS_DIR = BASE_DIR / "fonts"
ICONS_DIR = BASE_DIR / "ikon_cuaca"
DEFAULT_CSV = BASE_DIR / "prakiraan_cuaca.csv"

LEGEND_ITEMS = [
    ("cerah-am.png", "Cerah"),
    ("cerah berawan-am.png", "Cerah\nBerawan"),
    ("udara kabur-am.png", "Udara\nKabur"),
    ("berawan-am.png", "Berawan"),
    ("berawan tebal-am.png", "Berawan\nTebal"),
    ("kabut-am.png", "Kabut"),
    ("petir-am.png", "Petir"),
    ("hujan ringan-am.png", "Hujan\nRingan"),
    ("hujan sedang-am.png", "Hujan\nSedang"),
    ("hujan lebat-am.png", "Hujan\nLebat"),
    ("hujan petir-am.png", "Hujan\nPetir"),
]

WINDOWS_FONT_CANDIDATES = {
    "auto": ("C:/Windows/Fonts/Bahnschrift.ttf", "C:/Windows/Fonts/arialbd.ttf"),
    "bahnschrift": ("C:/Windows/Fonts/Bahnschrift.ttf", "C:/Windows/Fonts/Bahnschrift.ttf"),
    "segoe_ui": ("C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/segoeuib.ttf"),
    "arial": ("C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/arialbd.ttf"),
    "calibri": ("C:/Windows/Fonts/calibri.ttf", "C:/Windows/Fonts/calibrib.ttf"),
}

LINUX_FONT_CANDIDATES = {
    "auto": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ),
    "bahnschrift": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ),
    "segoe_ui": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ),
    "arial": (
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ),
    "calibri": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ),
}


def ensure_directories(base_dir: Path = BASE_DIR) -> None:
    (base_dir / "templates").mkdir(parents=True, exist_ok=True)
    (base_dir / "templates" / "assets").mkdir(parents=True, exist_ok=True)
    (base_dir / "fonts").mkdir(parents=True, exist_ok=True)


def create_default_config() -> dict[str, Any]:
    """Default configuration reproducing the original POSISI.py + 3.png output."""
    return {
        "version": 1,
        "preset_id": "default_3png",
        "name": "Default 3.png (Original)",
        "mode": "image",
        "image_template": {
            "path": "3.png",
        },
        "canvas": {
            "width": 1080,
            "height": 1920,
        },
        "font": {
            "family": "auto",
            "custom_path": "",
            "bold_path": "",
        },
        "custom_design": {
            "background_type": "gradient",
            "bg_image": "",
            "bg_fit": "cover",
            "bg_blur": 0,
            "gradient_top": "#0C3570",
            "gradient_bottom": "#041633",
            "gradient_overlay_opacity": 0.62,
            "accent_color": "#38BDF8",
            "header": {
                "show": True,
                "show_logo_pill": False,
                "logo_pill_x": -30,
                "logo_pill_y": 32,
                "logo_pill_w": 285,
                "logo_pill_h": 132,
                "logo_pill_color": "#FFFFFF",
                "logo_pill_opacity": 0.92,
                "logo1_path": "",
                "logo1_x": 24,
                "logo1_y": 46,
                "logo1_size": 104,
                "logo2_path": "",
                "logo2_x": 138,
                "logo2_y": 46,
                "logo2_size": 104,
                "org_line1": "Ikatan Taruna Meteorologi",
                "org_line1_x": 540,
                "org_line1_y": 64,
                "org_line1_size": 30,
                "org_line1_color": "#E2EEFF",
                "org_line1_align": "center",
                "org_line2": "Sekolah Tinggi Meteorologi Klimatologi dan Geofisika",
                "org_line2_x": 540,
                "org_line2_y": 106,
                "org_line2_size": 24,
                "org_line2_color": "#B9D5FA",
                "org_line2_align": "center",
                "title": "Prakiraan Cuaca STMKG",
                "title_x": 540,
                "title_y": 195,
                "title_size": 68,
                "title_color": "#FFFFFF",
                "title_align": "center",
                "subtitle": "Berlaku",
                "subtitle_x": 540,
                "subtitle_y": 318,
                "subtitle_size": 30,
                "subtitle_color": "#CBE0FA",
                "subtitle_align": "center",
                "from_label": "Dari :",
                "from_label_x": 58,
                "from_label_y": 390,
                "from_label_size": 30,
                "from_label_color": "#FFFFFF",
                "to_label": "Sampai :",
                "to_label_x": 546,
                "to_label_y": 390,
                "to_label_size": 30,
                "to_label_color": "#FFFFFF",
            },
            "table": {
                "show": True,
                "x": 58,
                "y": 585,
                "width": 964,
                "height": 995,
                "radius": 44,
                "fill_color": "#05336B",
                "fill_opacity": 0.88,
                "border_color": "#FFFFFF",
                "border_width": 6,
                "divider_show": True,
                "divider_y": 732,
                "divider_color": "#FFFFFF",
                "divider_width": 4,
                "divider_margin_x": 54,
                "header_show": True,
                "header_y": 644,
                "header_size": 33,
                "header_color": "#FFFFFF",
                "row_stripes": True,
                "row_stripe_color": "#FFFFFF",
                "row_stripe_opacity": 0.06,
                "row_stripe_height": 84,
                "headers": [
                    {"text": "Waktu", "x": 172, "align": "center"},
                    {"text": "Cuaca", "x": 332, "align": "center"},
                    {"text": "Suhu", "x": 486, "align": "center"},
                    {"text": "Kelembaban", "x": 674, "align": "center"},
                    {"text": "Angin", "x": 872, "align": "center"},
                ],
            },
            "footer": {
                "source_show": True,
                "source_text": "Sumber : BMKG",
                "source_x": 1020,
                "source_y": 1612,
                "source_size": 34,
                "source_color": "#FFFFFF",
                "source_align": "right",
                "legend_show": True,
                "legend_y": 1684,
                "legend_icon_size": 54,
                "legend_font_size": 14,
                "legend_text_color": "#FFFFFF",
                "legend_margin_x": 24,
                "social_show": True,
                "social_text": "@itm_stmkg",
                "social_x": 540,
                "social_y": 1852,
                "social_pill_w": 240,
                "social_pill_h": 54,
                "social_pill_color": "#FFFFFF",
                "social_text_color": "#0A2A5E",
                "social_font_size": 26,
            },
        },
        "dates": {
            "from": {
                "show": True,
                "x": 130,
                "y": 390,
                "row": 0,
                "format": "{tanggal_id}  07:00 WIB",
                "font_size": 32,
                "color": "#FFFFFF",
                "align": "left",
                "bold": False,
            },
            "to": {
                "show": True,
                "x": 709,
                "y": 390,
                "row": 8,
                "format": "{tanggal_id}  07:00 WIB",
                "font_size": 32,
                "color": "#FFFFFF",
                "align": "left",
                "bold": False,
            },
        },
        "rows": {
            "count": 8,
            "start_row": 0,
            "base_y": 795,
            "step_y": 98,
        },
        "columns": {
            "time": {
                "show": False,
                "x": 190,
                "y_positions": [795, 895, 990, 1090, 1185, 1285, 1380, 1480],
                "source": "fixed",
                "fixed_labels": [
                    "07:00",
                    "10:00",
                    "13:00",
                    "16:00",
                    "19:00",
                    "22:00",
                    "01:00",
                    "04:00",
                ],
                "font_size": 38,
                "color": "#FFFFFF",
                "align": "center",
                "bold": False,
            },
            "weather_icon": {
                "show": True,
                "x": 320,
                "y_positions": [780, 867, 967, 1065, 1165, 1265, 1358, 1456],
                "default_width": 100,
                "rain_width": 130,
                "rain_offset_x": -15,
                "rain_offset_y": -10,
                "remove_bg": False,
            },
            "temperature": {
                "show": True,
                "x": 450,
                "y_positions": [795, 895, 990, 1090, 1185, 1285, 1380, 1480],
                "font_size": 34,
                "color": "#FFFFFF",
                "align": "left",
                "suffix": "",
                "bold": False,
            },
            "humidity": {
                "show": True,
                "x": 620,
                "y_positions": [795, 895, 990, 1090, 1185, 1285, 1380, 1480],
                "font_size": 34,
                "color": "#FFFFFF",
                "align": "left",
                "suffix": "",
                "bold": False,
            },
            "wind_speed": {
                "show": True,
                "x": 850,
                "y_positions": [795, 892, 992, 1087, 1187, 1285, 1380, 1480],
                "font_size": 34,
                "color": "#FFFFFF",
                "align": "left",
                "unit_show": True,
                "unit_text": "Kt",
                "unit_mode": "fixed_x",
                "unit_x": 910,
                "data_column": "Kecepatan Angin (knots)",
                "bold": False,
            },
            "wind_arrow": {
                "show": True,
                "mode": "relative",
                "offset_x": -60,
                "offset_y": 20,
                "x": 790,
                "y_positions": [815, 912, 1012, 1107, 1207, 1305, 1400, 1500],
                "size": 50,
                "icon_path": "ikon_cuaca/ikon_arah_angin.png",
                "tint_color": "",
                "remove_bg": False,
            },
        },
        "extra_elements": [],
    }


def _make_custom_preset(
    preset_id: str,
    name: str,
    *,
    gradient_top: str,
    gradient_bottom: str,
    table_fill: str,
    table_opacity: float,
    border_color: str,
    text_color: str = "#FFFFFF",
    muted_color: str = "#CBE0FA",
    pill_bg: str = "#FFFFFF",
    pill_text: str = "#0A2A5E",
    wind_tint: str = "",
    stripe_color: str = "#FFFFFF",
    stripe_opacity: float = 0.06,
) -> dict[str, Any]:
    cfg = create_default_config()
    cfg["preset_id"] = preset_id
    cfg["name"] = name
    cfg["mode"] = "custom"

    ys = [790 + i * 98 for i in range(8)]
    icon_ys = [y - 16 for y in ys]

    cd = cfg["custom_design"]
    cd["background_type"] = "gradient"
    cd["gradient_top"] = gradient_top
    cd["gradient_bottom"] = gradient_bottom

    hdr = cd["header"]
    hdr["org_line1_color"] = muted_color
    hdr["org_line2_color"] = muted_color
    hdr["title_color"] = text_color
    hdr["subtitle_color"] = muted_color
    hdr["from_label_color"] = text_color
    hdr["to_label_color"] = text_color

    tbl = cd["table"]
    tbl["fill_color"] = table_fill
    tbl["fill_opacity"] = table_opacity
    tbl["border_color"] = border_color
    tbl["divider_color"] = border_color
    tbl["header_color"] = text_color
    tbl["row_stripe_color"] = stripe_color
    tbl["row_stripe_opacity"] = stripe_opacity

    ftr = cd["footer"]
    ftr["source_color"] = text_color
    ftr["legend_text_color"] = text_color
    ftr["social_pill_color"] = pill_bg
    ftr["social_text_color"] = pill_text

    cfg["dates"]["from"]["color"] = text_color
    cfg["dates"]["to"]["color"] = text_color
    cfg["dates"]["from"]["x"] = 140
    cfg["dates"]["to"]["x"] = 674
    cfg["dates"]["from"]["font_size"] = 30
    cfg["dates"]["to"]["font_size"] = 30
    cfg["dates"]["from"]["format"] = "{tanggal_id}  07:00 WIB"
    cfg["dates"]["to"]["format"] = "{tanggal_id}  07:00 WIB"

    cfg["rows"]["base_y"] = 790
    cfg["rows"]["step_y"] = 98

    cols = cfg["columns"]
    cols["time"]["show"] = True
    cols["time"]["x"] = 172
    cols["time"]["y_positions"] = list(ys)
    cols["time"]["color"] = text_color

    cols["weather_icon"]["x"] = 282
    cols["weather_icon"]["y_positions"] = list(icon_ys)
    cols["weather_icon"]["remove_bg"] = True

    cols["temperature"]["x"] = 486
    cols["temperature"]["y_positions"] = list(ys)
    cols["temperature"]["align"] = "center"
    cols["temperature"]["suffix"] = " °C"
    cols["temperature"]["color"] = text_color

    cols["humidity"]["x"] = 674
    cols["humidity"]["y_positions"] = list(ys)
    cols["humidity"]["align"] = "center"
    cols["humidity"]["suffix"] = " %"
    cols["humidity"]["color"] = text_color

    cols["wind_speed"]["x"] = 858
    cols["wind_speed"]["y_positions"] = list(ys)
    cols["wind_speed"]["align"] = "left"
    cols["wind_speed"]["unit_mode"] = "inline"
    cols["wind_speed"]["unit_text"] = " Kt"
    cols["wind_speed"]["color"] = text_color

    cols["wind_arrow"]["mode"] = "relative"
    cols["wind_arrow"]["offset_x"] = -44
    cols["wind_arrow"]["offset_y"] = 18
    cols["wind_arrow"]["tint_color"] = wind_tint
    cols["wind_arrow"]["remove_bg"] = True
    return cfg


def get_builtin_presets() -> list[dict[str, Any]]:
    return [
        create_default_config(),
        _make_custom_preset(
            "custom_stmkg_blue",
            "Custom - Biru STMKG Modern",
            gradient_top="#0F3E82",
            gradient_bottom="#03132C",
            table_fill="#062B5C",
            table_opacity=0.88,
            border_color="#8CC4FF",
        ),
        _make_custom_preset(
            "custom_dark_slate",
            "Custom - Dark Glass Slate",
            gradient_top="#1E293B",
            gradient_bottom="#020617",
            table_fill="#0F172A",
            table_opacity=0.86,
            border_color="#38BDF8",
            muted_color="#94A3B8",
            pill_bg="#38BDF8",
            pill_text="#020617",
            wind_tint="#38BDF8",
        ),
        _make_custom_preset(
            "custom_ramadhan_emerald",
            "Custom - Ramadhan Emerald Gold",
            gradient_top="#064E3B",
            gradient_bottom="#022C22",
            table_fill="#05382B",
            table_opacity=0.88,
            border_color="#F5D06B",
            muted_color="#A7F3D0",
            pill_bg="#F5D06B",
            pill_text="#022C22",
            wind_tint="#F5D06B",
        ),
        _make_custom_preset(
            "custom_light_sky",
            "Custom - Langit Cerah (Terang)",
            gradient_top="#E0F2FE",
            gradient_bottom="#BAE6FD",
            table_fill="#FFFFFF",
            table_opacity=0.86,
            border_color="#0284C7",
            text_color="#0F172A",
            muted_color="#334155",
            pill_bg="#0284C7",
            pill_text="#FFFFFF",
            wind_tint="#0284C7",
            stripe_color="#0284C7",
            stripe_opacity=0.06,
        ),
    ]


def deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    result = copy.deepcopy(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = deep_merge(result[key], value)
        else:
            result[key] = copy.deepcopy(value)
    return result


def normalize_config(raw: dict[str, Any] | None) -> dict[str, Any]:
    default = create_default_config()
    if not isinstance(raw, dict):
        return default
    merged = deep_merge(default, raw)

    # Ensure y_positions lists have at least `rows.count` items
    row_count = max(1, min(24, int(merged.get("rows", {}).get("count", 8))))
    merged["rows"]["count"] = row_count
    base_y = int(merged["rows"].get("base_y", 795))
    step_y = int(merged["rows"].get("step_y", 98))

    for col_key in ("time", "weather_icon", "temperature", "humidity", "wind_speed", "wind_arrow"):
        col = merged["columns"][col_key]
        ys = list(col.get("y_positions") or [])
        while len(ys) < row_count:
            if ys:
                ys.append(int(ys[-1]) + step_y)
            else:
                ys.append(base_y + len(ys) * step_y)
        col["y_positions"] = [int(v) for v in ys[:row_count]]

    fixed_labels = list(merged["columns"]["time"].get("fixed_labels") or [])
    while len(fixed_labels) < row_count:
        fixed_labels.append("")
    merged["columns"]["time"]["fixed_labels"] = fixed_labels[:row_count]

    if not isinstance(merged.get("extra_elements"), list):
        merged["extra_elements"] = []
    return merged


def sanitize_id(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", name.strip().lower()).strip("_")
    return slug[:60] or "preset"


def resolve_project_path(rel_or_abs: str, base_dir: Path = BASE_DIR) -> Path | None:
    if not rel_or_abs:
        return None
    candidate = Path(rel_or_abs)
    if candidate.is_absolute():
        return candidate if candidate.exists() else None
    joined = (base_dir / rel_or_abs).resolve()
    try:
        joined.relative_to(base_dir.resolve())
    except ValueError:
        return None
    return joined if joined.exists() else None


def parse_hex_color(color_str: str, opacity: float = 1.0) -> tuple[int, int, int, int]:
    alpha = max(0, min(255, int(round(float(opacity) * 255))))
    if not color_str:
        return (255, 255, 255, alpha)
    s = color_str.strip().lower()
    named = {
        "white": "#ffffff",
        "black": "#000000",
        "red": "#ff0000",
        "blue": "#0000ff",
        "yellow": "#ffff00",
    }
    s = named.get(s, s).lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) == 6:
        try:
            r = int(s[0:2], 16)
            g = int(s[2:4], 16)
            b = int(s[4:6], 16)
            return (r, g, b, alpha)
        except ValueError:
            pass
    if len(s) == 8:
        try:
            r = int(s[0:2], 16)
            g = int(s[2:4], 16)
            b = int(s[4:6], 16)
            a = int(s[6:8], 16)
            return (r, g, b, int(a * float(opacity)))
        except ValueError:
            pass
    return (255, 255, 255, alpha)


@lru_cache(maxsize=64)
def _load_truetype_cached(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def load_font(
    config: dict[str, Any],
    size: int,
    *,
    bold: bool = False,
    base_dir: Path = BASE_DIR,
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    size = max(8, int(size))
    font_cfg = config.get("font", {})
    family = str(font_cfg.get("family", "auto") or "auto")

    candidates: list[str] = []
    if bold and font_cfg.get("bold_path"):
        p = resolve_project_path(str(font_cfg["bold_path"]), base_dir)
        if p:
            candidates.append(str(p))
    if font_cfg.get("custom_path"):
        p = resolve_project_path(str(font_cfg["custom_path"]), base_dir)
        if p:
            candidates.append(str(p))

    # If family points to a file inside fonts/
    if family.startswith("fonts/"):
        p = resolve_project_path(family, base_dir)
        if p:
            candidates.append(str(p))

    table = WINDOWS_FONT_CANDIDATES if os.name == "nt" else LINUX_FONT_CANDIDATES
    pair = table.get(family, table["auto"])
    candidates.append(pair[1] if bold else pair[0])
    candidates.append(pair[0])

    # General fallback chain
    candidates.extend([
        "C:/Windows/Fonts/Bahnschrift.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ])

    for path in candidates:
        if path and os.path.exists(path):
            try:
                return _load_truetype_cached(path, size)
            except OSError:
                continue
    return ImageFont.load_default()


def ambil_nilai(df: pd.DataFrame, baris: int, kolom: str) -> str:
    try:
        nilai = df.iloc[int(baris)][kolom]
        if pd.isna(nilai):
            return ""
        return str(nilai).strip()
    except Exception:
        return ""


def _anchor_for_align(align: str) -> str:
    a = str(align or "left").lower()
    if a == "center":
        return "ma"
    if a == "right":
        return "ra"
    return "la"


def _draw_text_aligned(
    draw: ImageDraw.ImageDraw,
    position: tuple[int, int],
    text: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    color: str,
    align: str = "left",
    stroke_width: int = 0,
    stroke_color: str = "#000000",
) -> None:
    if not text:
        return
    fill = parse_hex_color(color, 1.0)
    kwargs: dict[str, Any] = {"font": font, "fill": fill}
    if align and align.lower() != "left":
        kwargs["anchor"] = _anchor_for_align(align)
    if stroke_width and int(stroke_width) > 0:
        kwargs["stroke_width"] = int(stroke_width)
        kwargs["stroke_fill"] = parse_hex_color(stroke_color, 1.0)
    draw.text(position, text, **kwargs)


def _create_vertical_gradient(width: int, height: int, top_hex: str, bottom_hex: str, opacity: float = 1.0) -> Image.Image:
    r1, g1, b1, _ = parse_hex_color(top_hex, 1.0)
    r2, g2, b2, _ = parse_hex_color(bottom_hex, 1.0)
    alpha = max(0, min(255, int(round(opacity * 255))))

    grad_1d = Image.new("RGBA", (1, max(1, height)))
    pixels = []
    denom = max(1, height - 1)
    for y in range(height):
        t = y / denom
        r = int(round(r1 + (r2 - r1) * t))
        g = int(round(g1 + (g2 - g1) * t))
        b = int(round(b1 + (b2 - b1) * t))
        pixels.append((r, g, b, alpha))
    grad_1d.putdata(pixels)
    return grad_1d.resize((max(1, width), max(1, height)), Image.Resampling.BILINEAR)


def _fit_image(src: Image.Image, target_w: int, target_h: int, mode: str = "cover") -> Image.Image:
    src = src.convert("RGBA")
    if mode == "stretch":
        return src.resize((target_w, target_h), Image.Resampling.LANCZOS)

    sw, sh = src.size
    if sw <= 0 or sh <= 0:
        return Image.new("RGBA", (target_w, target_h), (0, 0, 0, 255))

    scale = max(target_w / sw, target_h / sh) if mode == "cover" else min(target_w / sw, target_h / sh)
    nw = max(1, int(round(sw * scale)))
    nh = max(1, int(round(sh * scale)))
    resized = src.resize((nw, nh), Image.Resampling.LANCZOS)

    if mode == "cover":
        left = max(0, (nw - target_w) // 2)
        top = max(0, (nh - target_h) // 2)
        return resized.crop((left, top, left + target_w, top + target_h))

    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 255))
    canvas.paste(resized, ((target_w - nw) // 2, (target_h - nh) // 2), resized)
    return canvas


def _paste_logo(base_img: Image.Image, path: Path, x: int, y: int, target_size: int) -> None:
    if not path or not path.exists():
        return
    try:
        logo = Image.open(path).convert("RGBA")
        logo.thumbnail((max(8, target_size), max(8, target_size)), Image.Resampling.LANCZOS)
        base_img.paste(logo, (int(x), int(y)), logo)
    except Exception:
        pass


def _strip_uniform_background(
    img: Image.Image,
    *,
    low_thresh: int = 18,
    high_thresh: int = 58,
    solid_fg_rgba: tuple[int, int, int, int] | None = None,
) -> Image.Image:
    """Remove solid opaque uniform corner background (e.g. #023564 in BMKG PNG icons)."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    if w < 2 or h < 2:
        return rgba

    corners = [
        rgba.getpixel((0, 0)),
        rgba.getpixel((w - 1, 0)),
        rgba.getpixel((0, h - 1)),
        rgba.getpixel((w - 1, h - 1)),
    ]
    # Only strip if all 4 corners are opaque and uniform
    if any(c[3] < 240 for c in corners):
        if solid_fg_rgba is not None:
            r, g, b, _ = solid_fg_rgba
            out = Image.new("RGBA", rgba.size, (r, g, b, 255))
            out.putalpha(rgba.getchannel("A"))
            return out
        return rgba

    bg = corners[0][:3]
    for c in corners[1:]:
        if max(abs(c[0] - bg[0]), abs(c[1] - bg[1]), abs(c[2] - bg[2])) > 14:
            return rgba

    rgb = rgba.convert("RGB")
    bg_img = Image.new("RGB", rgba.size, bg)
    diff = ImageChops.difference(rgb, bg_img)
    dr, dg, db = diff.split()
    max_diff = ImageChops.lighter(ImageChops.lighter(dr, dg), db)

    span = max(1, high_thresh - low_thresh)
    lut = [
        0 if i <= low_thresh else (255 if i >= high_thresh else int(round((i - low_thresh) * 255 / span)))
        for i in range(256)
    ]
    key_alpha = max_diff.point(lut)
    final_alpha = ImageChops.darker(rgba.getchannel("A"), key_alpha)

    if solid_fg_rgba is not None:
        r, g, b, _ = solid_fg_rgba
        out = Image.new("RGBA", rgba.size, (r, g, b, 255))
        out.putalpha(final_alpha)
        return out

    out = rgba.copy()
    out.putalpha(final_alpha)
    return out


@lru_cache(maxsize=24)
def _load_source_image_cached(path_str: str, mtime: float) -> Image.Image:
    with Image.open(path_str) as im:
        return im.convert("RGBA")


@lru_cache(maxsize=128)
def _load_resized_icon_cached(
    path_str: str,
    mtime: float,
    target_w: int,
    target_h: int,
    remove_bg: bool,
) -> Image.Image:
    src = _load_source_image_cached(path_str, mtime)
    if not remove_bg:
        return src.resize((target_w, target_h), Image.Resampling.LANCZOS)

    # Strip background at 2x target size for ultra-clean anti-aliased edges and high speed
    work_w = min(src.width, max(target_w * 2, 160))
    work_h = min(src.height, max(target_h * 2, 160))
    working = src.resize((work_w, work_h), Image.Resampling.BILINEAR)
    keyed = _strip_uniform_background(working, low_thresh=16, high_thresh=54)
    return keyed.resize((target_w, target_h), Image.Resampling.LANCZOS)


@lru_cache(maxsize=64)
def _load_wind_arrow_cached(
    path_str: str,
    mtime: float,
    size: int,
    remove_bg: bool,
    tint_color: str,
) -> Image.Image:
    src = _load_source_image_cached(path_str, mtime)
    has_tint = bool(tint_color and tint_color.strip())
    if not remove_bg and not has_tint:
        return src.resize((size, size))

    work_size = min(src.width, max(size * 3, 180))
    working = src.resize((work_size, work_size), Image.Resampling.BILINEAR)
    fg_rgba = parse_hex_color(tint_color, 1.0) if has_tint else (255, 255, 255, 255)
    keyed = _strip_uniform_background(
        working,
        low_thresh=24,
        high_thresh=140,
        solid_fg_rgba=fg_rgba,
    )
    return keyed.resize((size, size), Image.Resampling.LANCZOS)


def paste_rotated_icon(
    base_img: Image.Image,
    icon_path: Path,
    center_position: tuple[int, int],
    angle: float,
    size: int = 50,
    tint_color: str = "",
    remove_bg: bool = False,
) -> None:
    if not icon_path or not icon_path.exists():
        return
    size = max(8, int(size))
    mtime = icon_path.stat().st_mtime
    ikon_img = _load_wind_arrow_cached(str(icon_path), mtime, size, bool(remove_bg), str(tint_color or ""))

    resample = Image.Resampling.BICUBIC if (remove_bg or (tint_color and tint_color.strip())) else Image.Resampling.NEAREST
    ikon_img_rotated = ikon_img.rotate(-angle, resample=resample, expand=True)
    icon_w, icon_h = ikon_img_rotated.size
    center_x, center_y = center_position
    paste_x = int(center_x) - icon_w // 2
    paste_y = int(center_y) - icon_h // 2
    base_img.paste(ikon_img_rotated, (paste_x, paste_y), ikon_img_rotated)


def paste_ikon_cuaca(
    base_img: Image.Image,
    ikon_dir: Path,
    position: tuple[int, int],
    ikon_filename: str,
    default_width: int = 100,
    rain_width: int = 130,
    rain_offset_x: int = -15,
    rain_offset_y: int = -10,
    remove_bg: bool = False,
) -> tuple[int, int, int, int] | None:
    if not ikon_filename:
        return None
    ikon_filename = os.path.splitext(ikon_filename)[0] + ".png"
    ikon_path = ikon_dir / ikon_filename

    if not ikon_path.exists():
        return None

    mtime = ikon_path.stat().st_mtime
    src = _load_source_image_cached(str(ikon_path), mtime)
    if "hujan" in ikon_filename.lower():
        target_width = max(8, int(rain_width))
        offset_x = int(rain_offset_x)
        offset_y = int(rain_offset_y)
    else:
        target_width = max(8, int(default_width))
        offset_x = 0
        offset_y = 0

    scale_ratio = target_width / max(1, src.width)
    target_height = max(1, int(src.height * scale_ratio))
    ikon_img = _load_resized_icon_cached(
        str(ikon_path),
        mtime,
        target_width,
        target_height,
        bool(remove_bg),
    )

    x, y = int(position[0]), int(position[1])
    px, py = x + offset_x, y + offset_y
    base_img.paste(ikon_img, (px, py), ikon_img)
    return (px, py, target_width, target_height)


def _render_custom_base(config: dict[str, Any], base_dir: Path) -> Image.Image:
    width = max(320, int(config["canvas"].get("width", 1080)))
    height = max(320, int(config["canvas"].get("height", 1920)))
    cd = config["custom_design"]

    bg_type = cd.get("background_type", "gradient")
    bg_path = resolve_project_path(str(cd.get("bg_image", "")), base_dir)

    if bg_type == "image" and bg_path:
        bg_src = Image.open(bg_path)
        img = _fit_image(bg_src, width, height, str(cd.get("bg_fit", "cover")))
        blur = int(cd.get("bg_blur", 0))
        if blur > 0:
            img = img.filter(ImageFilter.GaussianBlur(radius=blur))
        overlay_opacity = float(cd.get("gradient_overlay_opacity", 0.55))
        if overlay_opacity > 0:
            grad = _create_vertical_gradient(
                width,
                height,
                str(cd.get("gradient_top", "#0C3570")),
                str(cd.get("gradient_bottom", "#041633")),
                opacity=overlay_opacity,
            )
            img = Image.alpha_composite(img, grad)
    elif bg_type == "solid":
        img = Image.new("RGBA", (width, height), parse_hex_color(str(cd.get("gradient_top", "#0C3570")), 1.0))
    else:
        img = _create_vertical_gradient(
            width,
            height,
            str(cd.get("gradient_top", "#0C3570")),
            str(cd.get("gradient_bottom", "#041633")),
            opacity=1.0,
        )

    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)

    # Header section
    hdr = cd.get("header", {})
    if hdr.get("show", True):
        if hdr.get("show_logo_pill", False):
            px = int(hdr.get("logo_pill_x", -30))
            py = int(hdr.get("logo_pill_y", 32))
            pw = int(hdr.get("logo_pill_w", 285))
            ph = int(hdr.get("logo_pill_h", 132))
            odraw.rounded_rectangle(
                [px, py, px + pw, py + ph],
                radius=ph // 2,
                fill=parse_hex_color(
                    str(hdr.get("logo_pill_color", "#FFFFFF")),
                    float(hdr.get("logo_pill_opacity", 0.92)),
                ),
            )

    # Table card background
    tbl = cd.get("table", {})
    if tbl.get("show", True):
        tx = int(tbl.get("x", 58))
        ty = int(tbl.get("y", 585))
        tw = int(tbl.get("width", 964))
        th = int(tbl.get("height", 995))
        radius = max(0, int(tbl.get("radius", 44)))
        fill = parse_hex_color(
            str(tbl.get("fill_color", "#05336B")),
            float(tbl.get("fill_opacity", 0.88)),
        )
        border_w = max(0, int(tbl.get("border_width", 6)))
        border = parse_hex_color(str(tbl.get("border_color", "#FFFFFF")), 1.0) if border_w > 0 else None

        odraw.rounded_rectangle(
            [tx, ty, tx + tw, ty + th],
            radius=radius,
            fill=fill,
            outline=border,
            width=border_w,
        )

        # Optional alternating row stripes
        if tbl.get("row_stripes", False):
            stripe_col = parse_hex_color(
                str(tbl.get("row_stripe_color", "#FFFFFF")),
                float(tbl.get("row_stripe_opacity", 0.06)),
            )
            stripe_h = max(20, int(tbl.get("row_stripe_height", 84)))
            row_ys = config["columns"]["temperature"]["y_positions"]
            margin_x = max(16, int(tbl.get("divider_margin_x", 54)))
            for idx, ry in enumerate(row_ys):
                if idx % 2 == 1:
                    top_y = int(ry) - int(stripe_h * 0.30)
                    bot_y = top_y + stripe_h
                    if top_y > ty + 10 and bot_y < ty + th - 10:
                        odraw.rounded_rectangle(
                            [tx + margin_x // 2, top_y, tx + tw - margin_x // 2, bot_y],
                            radius=16,
                            fill=stripe_col,
                        )

        # Divider line under headers
        if tbl.get("divider_show", True):
            div_y = int(tbl.get("divider_y", ty + 145))
            div_m = int(tbl.get("divider_margin_x", 54))
            div_w = max(1, int(tbl.get("divider_width", 4)))
            div_c = parse_hex_color(str(tbl.get("divider_color", "#FFFFFF")), 0.9)
            odraw.line([(tx + div_m, div_y), (tx + tw - div_m, div_y)], fill=div_c, width=div_w)

    # Footer social badge pill
    ftr = cd.get("footer", {})
    if ftr.get("social_show", True):
        sx = int(ftr.get("social_x", width // 2))
        sy = int(ftr.get("social_y", height - 72))
        sw = max(80, int(ftr.get("social_pill_w", 240)))
        sh = max(28, int(ftr.get("social_pill_h", 54)))
        odraw.rounded_rectangle(
            [sx - sw // 2, sy - sh // 2, sx + sw // 2, sy + sh // 2],
            radius=sh // 2,
            fill=parse_hex_color(str(ftr.get("social_pill_color", "#FFFFFF")), 1.0),
        )

    img = Image.alpha_composite(img, overlay)
    draw = ImageDraw.Draw(img)

    # Logos & header texts
    if hdr.get("show", True):
        for logo_key in ("logo1", "logo2"):
            lp = resolve_project_path(str(hdr.get(f"{logo_key}_path", "")), base_dir)
            if lp:
                _paste_logo(
                    img,
                    lp,
                    int(hdr.get(f"{logo_key}_x", 24)),
                    int(hdr.get(f"{logo_key}_y", 46)),
                    int(hdr.get(f"{logo_key}_size", 104)),
                )

        if hdr.get("org_line1"):
            _draw_text_aligned(
                draw,
                (int(hdr.get("org_line1_x", width // 2)), int(hdr.get("org_line1_y", 64))),
                str(hdr["org_line1"]),
                load_font(config, int(hdr.get("org_line1_size", 30)), bold=True, base_dir=base_dir),
                str(hdr.get("org_line1_color", "#FFFFFF")),
                str(hdr.get("org_line1_align", "center")),
            )
        if hdr.get("org_line2"):
            _draw_text_aligned(
                draw,
                (int(hdr.get("org_line2_x", width // 2)), int(hdr.get("org_line2_y", 106))),
                str(hdr["org_line2"]),
                load_font(config, int(hdr.get("org_line2_size", 24)), bold=False, base_dir=base_dir),
                str(hdr.get("org_line2_color", "#CBDFF8")),
                str(hdr.get("org_line2_align", "center")),
            )
        if hdr.get("title"):
            _draw_text_aligned(
                draw,
                (int(hdr.get("title_x", width // 2)), int(hdr.get("title_y", 195))),
                str(hdr["title"]),
                load_font(config, int(hdr.get("title_size", 68)), bold=True, base_dir=base_dir),
                str(hdr.get("title_color", "#FFFFFF")),
                str(hdr.get("title_align", "center")),
            )
        if hdr.get("subtitle"):
            _draw_text_aligned(
                draw,
                (int(hdr.get("subtitle_x", width // 2)), int(hdr.get("subtitle_y", 318))),
                str(hdr["subtitle"]),
                load_font(config, int(hdr.get("subtitle_size", 30)), bold=True, base_dir=base_dir),
                str(hdr.get("subtitle_color", "#CBDFF8")),
                str(hdr.get("subtitle_align", "center")),
            )
        if hdr.get("from_label"):
            _draw_text_aligned(
                draw,
                (int(hdr.get("from_label_x", 58)), int(hdr.get("from_label_y", 390))),
                str(hdr["from_label"]),
                load_font(config, int(hdr.get("from_label_size", 30)), bold=True, base_dir=base_dir),
                str(hdr.get("from_label_color", "#FFFFFF")),
                "left",
            )
        if hdr.get("to_label"):
            _draw_text_aligned(
                draw,
                (int(hdr.get("to_label_x", 592)), int(hdr.get("to_label_y", 390))),
                str(hdr["to_label"]),
                load_font(config, int(hdr.get("to_label_size", 30)), bold=True, base_dir=base_dir),
                str(hdr.get("to_label_color", "#FFFFFF")),
                "left",
            )

    # Table column headers
    if tbl.get("show", True) and tbl.get("header_show", True):
        hfont = load_font(config, int(tbl.get("header_size", 36)), bold=True, base_dir=base_dir)
        hcolor = str(tbl.get("header_color", "#FFFFFF"))
        hy = int(tbl.get("header_y", 642))
        for col_h in tbl.get("headers", []):
            _draw_text_aligned(
                draw,
                (int(col_h.get("x", 100)), hy),
                str(col_h.get("text", "")),
                hfont,
                hcolor,
                str(col_h.get("align", "center")),
            )

    # Footer: source, legend, social text
    if ftr.get("source_show", True) and ftr.get("source_text"):
        _draw_text_aligned(
            draw,
            (int(ftr.get("source_x", width - 60)), int(ftr.get("source_y", height - 308))),
            str(ftr["source_text"]),
            load_font(config, int(ftr.get("source_size", 36)), bold=True, base_dir=base_dir),
            str(ftr.get("source_color", "#FFFFFF")),
            str(ftr.get("source_align", "right")),
        )

    if ftr.get("legend_show", True):
        ikon_dir = base_dir / "ikon_cuaca"
        margin_x = int(ftr.get("legend_margin_x", 24))
        icon_size = max(20, int(ftr.get("legend_icon_size", 54)))
        legend_y = int(ftr.get("legend_y", height - 236))
        lfont = load_font(config, int(ftr.get("legend_font_size", 14)), bold=True, base_dir=base_dir)
        lcolor = parse_hex_color(str(ftr.get("legend_text_color", "#FFFFFF")), 1.0)
        avail_w = max(100, width - margin_x * 2)
        slot_w = avail_w / len(LEGEND_ITEMS)

        for idx, (fname, label) in enumerate(LEGEND_ITEMS):
            cx = int(margin_x + slot_w * (idx + 0.5))
            ipath = ikon_dir / fname
            if ipath.exists():
                try:
                    mtime = ipath.stat().st_mtime
                    src_ic = _load_source_image_cached(str(ipath), mtime)
                    scale = icon_size / max(1, src_ic.width)
                    ih = max(1, int(src_ic.height * scale))
                    if ih > icon_size:
                        scale = icon_size / max(1, src_ic.height)
                        iw = max(1, int(src_ic.width * scale))
                        ih = icon_size
                    else:
                        iw = icon_size
                    ic = _load_resized_icon_cached(str(ipath), mtime, iw, ih, True)
                    img.paste(ic, (cx - iw // 2, legend_y + (icon_size - ih) // 2), ic)
                except Exception:
                    pass
            draw.multiline_text(
                (cx, legend_y + icon_size + 10),
                label,
                font=lfont,
                fill=lcolor,
                anchor="ma",
                align="center",
                spacing=3,
            )

    if ftr.get("social_show", True) and ftr.get("social_text"):
        sx = int(ftr.get("social_x", width // 2))
        sy = int(ftr.get("social_y", height - 72))
        sfont = load_font(config, int(ftr.get("social_font_size", 26)), bold=True, base_dir=base_dir)
        draw.text(
            (sx, sy),
            str(ftr["social_text"]),
            font=sfont,
            fill=parse_hex_color(str(ftr.get("social_text_color", "#0A2A5E")), 1.0),
            anchor="mm",
        )

    return img


def render_forecast(
    config: dict[str, Any],
    df: pd.DataFrame,
    base_dir: Path = BASE_DIR,
) -> Image.Image:
    cfg = normalize_config(config)
    mode = str(cfg.get("mode", "image"))
    ikon_dir = base_dir / "ikon_cuaca"

    # 1. Base image (either uploaded/existing template image OR procedural custom design)
    if mode == "custom":
        img = _render_custom_base(cfg, base_dir)
    else:
        tpl_path = resolve_project_path(str(cfg["image_template"].get("path", "3.png")), base_dir)
        if tpl_path and tpl_path.exists():
            img = _load_source_image_cached(str(tpl_path), tpl_path.stat().st_mtime).copy()
        else:
            w = max(320, int(cfg["canvas"].get("width", 1080)))
            h = max(320, int(cfg["canvas"].get("height", 1920)))
            img = _create_vertical_gradient(w, h, "#0F3E82", "#041633")

    draw = ImageDraw.Draw(img)

    # 2. Dates (Dari & Sampai)
    for key in ("from", "to"):
        dcfg = cfg["dates"].get(key, {})
        if not dcfg.get("show", True):
            continue
        row_idx = int(dcfg.get("row", 0 if key == "from" else 8))
        tanggal = ambil_nilai(df, row_idx, "Tanggal")
        jam = ambil_nilai(df, row_idx, "Jam")
        cuaca = ambil_nilai(df, row_idx, "Cuaca")
        tokens = format_date_tokens(tanggal)
        tokens.update({"jam": jam, "cuaca": cuaca})
        fmt = str(dcfg.get("format", "{tanggal_id}  07:00 WIB"))
        try:
            text = fmt.format(**tokens)
        except Exception:
            text = f"{tokens['tanggal_id']}  07:00 WIB"
        font = load_font(cfg, int(dcfg.get("font_size", 32)), bold=bool(dcfg.get("bold", False)), base_dir=base_dir)
        _draw_text_aligned(
            draw,
            (int(dcfg.get("x", 0)), int(dcfg.get("y", 0))),
            text,
            font,
            str(dcfg.get("color", "#FFFFFF")),
            str(dcfg.get("align", "left")),
        )

    # 3. Data rows
    row_count = int(cfg["rows"].get("count", 8))
    start_row = int(cfg["rows"].get("start_row", 0))
    cols = cfg["columns"]

    # Time column
    tcol = cols["time"]
    if tcol.get("show", False):
        tfont = load_font(cfg, int(tcol.get("font_size", 38)), bold=bool(tcol.get("bold", False)), base_dir=base_dir)
        fixed_labels = tcol.get("fixed_labels", [])
        for i in range(row_count):
            row_idx = start_row + i
            if tcol.get("source", "fixed") == "csv":
                label = ambil_nilai(df, row_idx, "Jam")
            else:
                label = str(fixed_labels[i]) if i < len(fixed_labels) else ambil_nilai(df, row_idx, "Jam")
            _draw_text_aligned(
                draw,
                (int(tcol["x"]), int(tcol["y_positions"][i])),
                label,
                tfont,
                str(tcol.get("color", "#FFFFFF")),
                str(tcol.get("align", "center")),
            )

    # Temperature column
    temp_col = cols["temperature"]
    if temp_col.get("show", True):
        font = load_font(cfg, int(temp_col.get("font_size", 34)), bold=bool(temp_col.get("bold", False)), base_dir=base_dir)
        suffix = str(temp_col.get("suffix", ""))
        for i in range(row_count):
            val = ambil_nilai(df, start_row + i, "Suhu (°C)")
            text = f"{val}{suffix}" if val else ""
            _draw_text_aligned(
                draw,
                (int(temp_col["x"]), int(temp_col["y_positions"][i])),
                text,
                font,
                str(temp_col.get("color", "#FFFFFF")),
                str(temp_col.get("align", "left")),
            )

    # Humidity column
    hum_col = cols["humidity"]
    if hum_col.get("show", True):
        font = load_font(cfg, int(hum_col.get("font_size", 34)), bold=bool(hum_col.get("bold", False)), base_dir=base_dir)
        suffix = str(hum_col.get("suffix", ""))
        for i in range(row_count):
            val = ambil_nilai(df, start_row + i, "Kelembapan (%)")
            text = f"{val}{suffix}" if val else ""
            _draw_text_aligned(
                draw,
                (int(hum_col["x"]), int(hum_col["y_positions"][i])),
                text,
                font,
                str(hum_col.get("color", "#FFFFFF")),
                str(hum_col.get("align", "left")),
            )

    # Wind speed & wind direction arrow
    wind_col = cols["wind_speed"]
    arrow_col = cols["wind_arrow"]
    arrow_path = resolve_project_path(
        str(arrow_col.get("icon_path", "ikon_cuaca/ikon_arah_angin.png")),
        base_dir,
    ) or (ikon_dir / "ikon_arah_angin.png")

    if wind_col.get("show", True):
        font = load_font(cfg, int(wind_col.get("font_size", 34)), bold=bool(wind_col.get("bold", False)), base_dir=base_dir)
        data_col_name = str(wind_col.get("data_column", "Kecepatan Angin (knots)"))
        unit_show = bool(wind_col.get("unit_show", True))
        unit_text = str(wind_col.get("unit_text", "Kt"))
        unit_mode = str(wind_col.get("unit_mode", "fixed_x"))
        unit_x = int(wind_col.get("unit_x", 910))

        for i in range(row_count):
            val = ambil_nilai(df, start_row + i, data_col_name)
            wx = int(wind_col["x"])
            wy = int(wind_col["y_positions"][i])
            if unit_show and unit_mode == "inline":
                display_text = f"{val}{unit_text}" if val else ""
                _draw_text_aligned(
                    draw,
                    (wx, wy),
                    display_text,
                    font,
                    str(wind_col.get("color", "#FFFFFF")),
                    str(wind_col.get("align", "left")),
                )
            else:
                _draw_text_aligned(
                    draw,
                    (wx, wy),
                    val,
                    font,
                    str(wind_col.get("color", "#FFFFFF")),
                    str(wind_col.get("align", "left")),
                )
                if unit_show and unit_text:
                    _draw_text_aligned(
                        draw,
                        (unit_x, wy),
                        unit_text,
                        font,
                        str(wind_col.get("color", "#FFFFFF")),
                        "left",
                    )

    if arrow_col.get("show", True):
        arrow_size = int(arrow_col.get("size", 50))
        arrow_tint = str(arrow_col.get("tint_color", ""))
        arrow_mode = str(arrow_col.get("mode", "relative"))
        arrow_rm_bg = bool(arrow_col.get("remove_bg", mode == "custom"))
        for i in range(row_count):
            arah_angin = ambil_nilai(df, start_row + i, "Arah Angin (°)")
            try:
                angle = float(arah_angin)
            except (TypeError, ValueError):
                continue
            if arrow_mode == "relative":
                cx = int(wind_col["x"]) + int(arrow_col.get("offset_x", -60))
                cy = int(wind_col["y_positions"][i]) + int(arrow_col.get("offset_y", 20))
            else:
                cx = int(arrow_col.get("x", 790))
                cy = int(arrow_col["y_positions"][i])
            paste_rotated_icon(
                img,
                arrow_path,
                (cx, cy),
                angle,
                size=arrow_size,
                tint_color=arrow_tint,
                remove_bg=arrow_rm_bg,
            )

    # Weather icon column
    wicon_col = cols["weather_icon"]
    if wicon_col.get("show", True):
        icon_rm_bg = bool(wicon_col.get("remove_bg", mode == "custom"))
        for i in range(row_count):
            fname = ambil_nilai(df, start_row + i, "File Ikon")
            paste_ikon_cuaca(
                img,
                ikon_dir,
                (int(wicon_col["x"]), int(wicon_col["y_positions"][i])),
                fname,
                default_width=int(wicon_col.get("default_width", 100)),
                rain_width=int(wicon_col.get("rain_width", 130)),
                rain_offset_x=int(wicon_col.get("rain_offset_x", -15)),
                rain_offset_y=int(wicon_col.get("rain_offset_y", -10)),
                remove_bg=icon_rm_bg,
            )

    # 4. Extra user overlays (free text, extra logos/images, or accent shapes)
    for elem in cfg.get("extra_elements", []):
        if not isinstance(elem, dict) or not elem.get("show", True):
            continue
        etype = elem.get("type", "text")
        ex = int(elem.get("x", 100))
        ey = int(elem.get("y", 100))

        if etype == "text":
            efont = load_font(
                cfg,
                int(elem.get("font_size", 32)),
                bold=bool(elem.get("bold", False)),
                base_dir=base_dir,
            )
            _draw_text_aligned(
                draw,
                (ex, ey),
                str(elem.get("text", "")),
                efont,
                str(elem.get("color", "#FFFFFF")),
                str(elem.get("align", "left")),
                stroke_width=int(elem.get("stroke_width", 0)),
                stroke_color=str(elem.get("stroke_color", "#000000")),
            )
        elif etype == "image":
            epath = resolve_project_path(str(elem.get("path", "")), base_dir)
            if epath and epath.exists():
                try:
                    eimg = Image.open(epath).convert("RGBA")
                    target_w = max(10, int(elem.get("width", 120)))
                    ratio = target_w / max(1, eimg.width)
                    target_h = max(10, int(round(eimg.height * ratio)))
                    eimg = eimg.resize((target_w, target_h), Image.Resampling.LANCZOS)
                    opacity = float(elem.get("opacity", 1.0))
                    if opacity < 1.0:
                        alpha = eimg.getchannel("A").point(lambda p: int(p * max(0.0, opacity)))
                        eimg.putalpha(alpha)
                    img.paste(eimg, (ex, ey), eimg)
                except Exception:
                    pass
        elif etype == "rect":
            ew = max(10, int(elem.get("width", 300)))
            eh = max(10, int(elem.get("height", 100)))
            er = max(0, int(elem.get("radius", 16)))
            ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
            ov_draw = ImageDraw.Draw(ov)
            ov_draw.rounded_rectangle(
                [ex, ey, ex + ew, ey + eh],
                radius=er,
                fill=parse_hex_color(str(elem.get("color", "#000000")), float(elem.get("opacity", 0.5))),
            )
            img = Image.alpha_composite(img, ov)
            draw = ImageDraw.Draw(img)

    return img


def get_canvas_dimensions(config: dict[str, Any], base_dir: Path = BASE_DIR) -> tuple[int, int]:
    cfg = normalize_config(config)
    if cfg.get("mode") == "custom":
        return (
            max(320, int(cfg["canvas"].get("width", 1080))),
            max(320, int(cfg["canvas"].get("height", 1920))),
        )
    tpl_path = resolve_project_path(str(cfg["image_template"].get("path", "3.png")), base_dir)
    if tpl_path and tpl_path.exists():
        try:
            with Image.open(tpl_path) as im:
                return im.size
        except Exception:
            pass
    return (
        max(320, int(cfg["canvas"].get("width", 1080))),
        max(320, int(cfg["canvas"].get("height", 1920))),
    )


def load_active_config(base_dir: Path = BASE_DIR) -> dict[str, Any]:
    cfg_path = base_dir / "template_config.json"
    if cfg_path.exists():
        try:
            data = json.loads(cfg_path.read_text(encoding="utf-8"))
            return normalize_config(data)
        except Exception:
            pass
    return create_default_config()


def save_active_config(config: dict[str, Any], base_dir: Path = BASE_DIR) -> dict[str, Any]:
    ensure_directories(base_dir)
    normalized = normalize_config(config)
    cfg_path = base_dir / "template_config.json"
    cfg_path.write_text(json.dumps(normalized, indent=2, ensure_ascii=False), encoding="utf-8")
    return normalized


def list_presets(base_dir: Path = BASE_DIR) -> list[dict[str, Any]]:
    ensure_directories(base_dir)
    tdir = base_dir / "templates"
    presets: list[dict[str, Any]] = []
    for p in sorted(tdir.glob("*.json")):
        try:
            data = normalize_config(json.loads(p.read_text(encoding="utf-8")))
            data["preset_id"] = p.stem
            presets.append(data)
        except Exception:
            continue
    return presets


def save_preset(preset_id: str, config: dict[str, Any], base_dir: Path = BASE_DIR) -> dict[str, Any]:
    ensure_directories(base_dir)
    safe_id = sanitize_id(preset_id)
    normalized = normalize_config(config)
    normalized["preset_id"] = safe_id
    out = base_dir / "templates" / f"{safe_id}.json"
    out.write_text(json.dumps(normalized, indent=2, ensure_ascii=False), encoding="utf-8")
    return normalized


def delete_preset(preset_id: str, base_dir: Path = BASE_DIR) -> bool:
    safe_id = sanitize_id(preset_id)
    target = base_dir / "templates" / f"{safe_id}.json"
    if target.exists():
        target.unlink()
        return True
    return False


def ensure_starter_presets(base_dir: Path = BASE_DIR) -> None:
    ensure_directories(base_dir)
    tdir = base_dir / "templates"
    if not any(tdir.glob("*.json")):
        for preset in get_builtin_presets():
            save_preset(preset["preset_id"], preset, base_dir)
    if not (base_dir / "template_config.json").exists():
        save_active_config(create_default_config(), base_dir)
