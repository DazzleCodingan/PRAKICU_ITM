from __future__ import annotations

import argparse
import base64
import io
import json
import mimetypes
import os
import re
import socket
import subprocess
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

import pandas as pd

from template_engine import (
    BASE_DIR,
    DEFAULT_CSV,
    create_default_config,
    delete_preset,
    ensure_directories,
    ensure_starter_presets,
    get_builtin_presets,
    get_canvas_dimensions,
    list_presets,
    load_active_config,
    normalize_config,
    render_forecast,
    sanitize_id,
    save_active_config,
    save_preset,
)

UI_DIR = BASE_DIR / "editor_ui"
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
FONT_EXTS = {".ttf", ".otf"}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024

_CSV_CACHE: dict[str, Any] = {"mtime": None, "df": None}
_CSV_LOCK = threading.Lock()


def load_csv_df() -> pd.DataFrame:
    with _CSV_LOCK:
        if not DEFAULT_CSV.exists():
            return pd.DataFrame(
                columns=[
                    "Tanggal",
                    "Jam",
                    "Cuaca",
                    "Suhu (°C)",
                    "Kelembapan (%)",
                    "Kecepatan Angin (km/j)",
                    "Kecepatan Angin (knots)",
                    "Arah Angin (°)",
                    "File Ikon",
                ]
            )
        mtime = DEFAULT_CSV.stat().st_mtime
        if _CSV_CACHE["mtime"] != mtime or _CSV_CACHE["df"] is None:
            _CSV_CACHE["df"] = pd.read_csv(DEFAULT_CSV)
            _CSV_CACHE["mtime"] = mtime
        return _CSV_CACHE["df"].copy()


def dataframe_from_payload(csv_override: Any) -> pd.DataFrame:
    if isinstance(csv_override, list) and csv_override:
        return pd.DataFrame(csv_override)
    return load_csv_df()


def df_to_records(df: pd.DataFrame) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for _, row in df.iterrows():
        item: dict[str, Any] = {}
        for col in df.columns:
            val = row[col]
            item[str(col)] = "" if pd.isna(val) else val
        records.append(item)
    return records


def list_image_assets() -> list[dict[str, str]]:
    ensure_directories(BASE_DIR)
    assets: list[dict[str, str]] = []
    skip_root = {"prakiraan.png", "prakiraan.jpg"}

    for p in sorted(BASE_DIR.iterdir()):
        if p.is_file() and p.suffix.lower() in IMAGE_EXTS and p.name.lower() not in skip_root:
            assets.append({"path": p.name, "label": f"{p.name} (Root)", "group": "root"})

    assets_dir = BASE_DIR / "templates" / "assets"
    if assets_dir.exists():
        for p in sorted(assets_dir.iterdir()):
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                rel = f"templates/assets/{p.name}"
                assets.append({"path": rel, "label": p.name, "group": "uploaded"})
    return assets


def list_available_fonts() -> list[dict[str, str]]:
    ensure_directories(BASE_DIR)
    fonts = [
        {"value": "auto", "label": "Otomatis (Bahnschrift / DejaVuSans)"},
        {"value": "bahnschrift", "label": "Bahnschrift (Windows)"},
        {"value": "segoe_ui", "label": "Segoe UI (Windows)"},
        {"value": "arial", "label": "Arial / Liberation Sans"},
        {"value": "calibri", "label": "Calibri"},
    ]
    fdir = BASE_DIR / "fonts"
    if fdir.exists():
        for p in sorted(fdir.iterdir()):
            if p.is_file() and p.suffix.lower() in FONT_EXTS:
                rel = f"fonts/{p.name}"
                fonts.append({"value": rel, "label": f"Custom: {p.name}"})
    return fonts


def list_weather_icons() -> list[str]:
    idir = BASE_DIR / "ikon_cuaca"
    if not idir.exists():
        return []
    return sorted(
        p.name for p in idir.iterdir()
        if p.is_file() and p.suffix.lower() == ".png" and p.name != "ikon_arah_angin.png"
    )


def sanitize_filename(filename: str, allowed_exts: set[str]) -> str | None:
    base = Path(filename).name
    stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", Path(base).stem).strip("_")[:64] or "file"
    ext = Path(base).suffix.lower()
    if ext not in allowed_exts:
        return None
    return f"{stem}{ext}"


def build_state_payload() -> dict[str, Any]:
    ensure_starter_presets(BASE_DIR)
    active = load_active_config(BASE_DIR)
    df = load_csv_df()
    w, h = get_canvas_dimensions(active, BASE_DIR)
    return {
        "config": active,
        "canvas_size": {"width": w, "height": h},
        "presets": list_presets(BASE_DIR),
        "builtin_themes": [
            {"preset_id": p["preset_id"], "name": p["name"], "mode": p["mode"], "config": p}
            for p in get_builtin_presets()
        ],
        "assets": list_image_assets(),
        "fonts": list_available_fonts(),
        "weather_icons": list_weather_icons(),
        "csv_columns": [str(c) for c in df.columns.tolist()],
        "csv_rows": df_to_records(df),
    }


class StudioHandler(BaseHTTPRequestHandler):
    server_version = "PrakicuStudio/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep terminal clean except for actual errors
        if args and len(args) >= 2 and str(args[1]).startswith(("4", "5")):
            super().log_message(format, *args)

    def _send_json(self, payload: Any, status: int = 200) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _send_bytes(
        self,
        data: bytes,
        content_type: str,
        status: int = 200,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        if length > MAX_UPLOAD_BYTES * 2:
            raise ValueError("Payload terlalu besar.")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        try:
            if path == "/api/state":
                self._send_json(build_state_payload())
                return

            if path == "/api/download-output":
                out_path = BASE_DIR / "Prakiraan.png"
                if not out_path.exists():
                    self._send_json({"error": "Prakiraan.png belum ada."}, status=404)
                    return
                self._send_bytes(
                    out_path.read_bytes(),
                    "image/png",
                    extra_headers={"Content-Disposition": 'attachment; filename="Prakiraan.png"'},
                )
                return

            if path.startswith("/asset/"):
                rel = path[len("/asset/"):].lstrip("/")
                target = (BASE_DIR / rel).resolve()
                try:
                    target.relative_to(BASE_DIR.resolve())
                except ValueError:
                    self._send_json({"error": "Akses ditolak."}, status=403)
                    return
                if not target.is_file() or target.suffix.lower() not in (IMAGE_EXTS | {".svg"}):
                    self._send_json({"error": "File tidak ditemukan."}, status=404)
                    return
                mime, _ = mimetypes.guess_type(str(target))
                self._send_bytes(target.read_bytes(), mime or "application/octet-stream")
                return

            # Static UI files
            if path in ("/", "/index.html"):
                target = UI_DIR / "index.html"
            else:
                rel = path.lstrip("/")
                target = (UI_DIR / rel).resolve()
                try:
                    target.relative_to(UI_DIR.resolve())
                except ValueError:
                    self._send_json({"error": "Not found"}, status=404)
                    return

            if not target.is_file():
                self._send_json({"error": "Not found"}, status=404)
                return

            mime, _ = mimetypes.guess_type(str(target))
            if target.suffix == ".js":
                mime = "application/javascript; charset=utf-8"
            elif target.suffix == ".css":
                mime = "text/css; charset=utf-8"
            elif target.suffix == ".html":
                mime = "text/html; charset=utf-8"
            self._send_bytes(target.read_bytes(), mime or "application/octet-stream")
        except Exception as exc:
            self._send_json({"error": str(exc)}, status=500)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json({"error": f"Request JSON tidak valid: {exc}"}, status=400)
            return

        try:
            if path == "/api/render":
                config = normalize_config(body.get("config"))
                df = dataframe_from_payload(body.get("csv_override"))
                img = render_forecast(config, df, BASE_DIR)
                buf = io.BytesIO()
                quality = body.get("quality", "preview")
                if quality == "preview":
                    img.save(buf, format="PNG", compress_level=1)
                else:
                    img.save(buf, format="PNG")
                self._send_bytes(
                    buf.getvalue(),
                    "image/png",
                    extra_headers={
                        "X-Canvas-Width": str(img.width),
                        "X-Canvas-Height": str(img.height),
                    },
                )
                return

            if path == "/api/save":
                config = save_active_config(body.get("config"), BASE_DIR)
                if body.get("update_preset", True) and config.get("preset_id"):
                    save_preset(str(config["preset_id"]), config, BASE_DIR)
                self._send_json(
                    {
                        "ok": True,
                        "config": config,
                        "presets": list_presets(BASE_DIR),
                        "message": "Konfigurasi disimpan ke template_config.json",
                    }
                )
                return

            if path == "/api/generate":
                config = normalize_config(body.get("config"))
                if body.get("save_config", True):
                    config = save_active_config(config, BASE_DIR)
                    if config.get("preset_id"):
                        save_preset(str(config["preset_id"]), config, BASE_DIR)
                df = dataframe_from_payload(body.get("csv_override"))
                img = render_forecast(config, df, BASE_DIR)
                out_path = BASE_DIR / "Prakiraan.png"
                img.save(out_path)
                size_kb = round(out_path.stat().st_size / 1024, 1)
                self._send_json(
                    {
                        "ok": True,
                        "output": out_path.name,
                        "width": img.width,
                        "height": img.height,
                        "size_kb": size_kb,
                        "config": config,
                        "presets": list_presets(BASE_DIR),
                        "message": f"Prakiraan.png berhasil dibuat ({img.width}x{img.height}, {size_kb} KB)",
                    }
                )
                return

            if path == "/api/presets/save":
                name = str(body.get("name", "")).strip() or "Preset Baru"
                preset_id = sanitize_id(str(body.get("preset_id") or name))
                cfg = normalize_config(body.get("config"))
                cfg["name"] = name
                cfg["preset_id"] = preset_id
                saved = save_preset(preset_id, cfg, BASE_DIR)
                if body.get("activate", True):
                    save_active_config(saved, BASE_DIR)
                self._send_json(
                    {
                        "ok": True,
                        "preset": saved,
                        "presets": list_presets(BASE_DIR),
                    }
                )
                return

            if path == "/api/presets/delete":
                preset_id = str(body.get("preset_id", "")).strip()
                if not preset_id:
                    self._send_json({"error": "preset_id wajib diisi."}, status=400)
                    return
                deleted = delete_preset(preset_id, BASE_DIR)
                self._send_json(
                    {
                        "ok": deleted,
                        "presets": list_presets(BASE_DIR),
                    }
                )
                return

            if path == "/api/upload":
                category = str(body.get("category", "template")).strip().lower()
                filename = str(body.get("filename", "")).strip()
                data_b64 = str(body.get("data_base64", "")).strip()
                if "," in data_b64 and data_b64.startswith("data:"):
                    data_b64 = data_b64.split(",", 1)[1]
                if not filename or not data_b64:
                    self._send_json({"error": "File atau nama file kosong."}, status=400)
                    return

                is_font = category == "font"
                allowed = FONT_EXTS if is_font else IMAGE_EXTS
                safe_name = sanitize_filename(filename, allowed)
                if not safe_name:
                    exts = ", ".join(sorted(allowed))
                    self._send_json({"error": f"Format file tidak didukung. Gunakan: {exts}"}, status=400)
                    return

                raw = base64.b64decode(data_b64)
                if len(raw) > MAX_UPLOAD_BYTES:
                    self._send_json({"error": "Ukuran file maksimal 25 MB."}, status=400)
                    return

                ensure_directories(BASE_DIR)
                target_dir = (BASE_DIR / "fonts") if is_font else (BASE_DIR / "templates" / "assets")
                target = target_dir / safe_name
                # Avoid overwriting silently if name collides with different file? Overwriting same name is convenient,
                # or keep unique if requested. Here overwriting same sanitized filename is clean and predictable.
                target.write_bytes(raw)
                rel_path = f"fonts/{safe_name}" if is_font else f"templates/assets/{safe_name}"

                info: dict[str, Any] = {
                    "ok": True,
                    "path": rel_path,
                    "assets": list_image_assets(),
                    "fonts": list_available_fonts(),
                }
                if not is_font:
                    try:
                        from PIL import Image
                        with Image.open(target) as im:
                            info["width"], info["height"] = im.size
                    except Exception:
                        pass
                self._send_json(info)
                return

            if path == "/api/refresh-bmkg":
                ekstrak = BASE_DIR / "EKSTRAK.py"
                if not ekstrak.exists():
                    self._send_json({"error": "EKSTRAK.py tidak ditemukan."}, status=404)
                    return
                proc = subprocess.run(
                    [sys.executable, str(ekstrak)],
                    cwd=str(BASE_DIR),
                    capture_output=True,
                    text=True,
                    timeout=60,
                )
                if proc.returncode != 0:
                    self._send_json(
                        {
                            "error": f"EKSTRAK.py gagal (kode {proc.returncode})",
                            "stdout": proc.stdout,
                            "stderr": proc.stderr,
                        },
                        status=500,
                    )
                    return
                df = load_csv_df()
                self._send_json(
                    {
                        "ok": True,
                        "stdout": proc.stdout.strip(),
                        "csv_columns": [str(c) for c in df.columns.tolist()],
                        "csv_rows": df_to_records(df),
                    }
                )
                return

            if path == "/api/reset":
                default_cfg = create_default_config()
                saved = save_active_config(default_cfg, BASE_DIR)
                self._send_json({"ok": True, "config": saved})
                return

            self._send_json({"error": f"Endpoint tidak dikenal: {path}"}, status=HTTPStatus.NOT_FOUND)
        except Exception as exc:
            self._send_json({"error": str(exc)}, status=500)


def find_free_port(host: str, preferred_port: int) -> int:
    for port in range(preferred_port, preferred_port + 25):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind((host, port))
                return port
            except OSError:
                continue
    return preferred_port


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Editor Visual Template Prakiraan Cuaca STMKG (Lokal)."
    )
    parser.add_argument("--host", default="127.0.0.1", help="Host lokal (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Port awal (default: 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Jangan buka browser otomatis")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    ensure_starter_presets(BASE_DIR)

    port = find_free_port(args.host, args.port)
    url = f"http://{args.host}:{port}"

    server = ThreadingHTTPServer((args.host, port), StudioHandler)
    print("=" * 60)
    print("  PRAKICU ITM - Studio Editor Template Lokal")
    print(f"  Buka di browser: {url}")
    print("  Tekan Ctrl+C di terminal ini untuk menghentikan editor.")
    print("=" * 60)

    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEditor ditutup.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
