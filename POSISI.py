import argparse
import json
from pathlib import Path

import pandas as pd

from template_engine import (
    BASE_DIR,
    ensure_starter_presets,
    load_active_config,
    normalize_config,
    render_forecast,
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Render gambar Prakiraan.png berdasarkan prakiraan_cuaca.csv dan template_config.json."
    )
    parser.add_argument(
        "--csv",
        default=str(BASE_DIR / "prakiraan_cuaca.csv"),
        help="Path file CSV data prakiraan cuaca.",
    )
    parser.add_argument(
        "--config",
        default="",
        help="Path file JSON konfigurasi template (default: template_config.json).",
    )
    parser.add_argument(
        "--output",
        default=str(BASE_DIR / "Prakiraan.png"),
        help="Path file PNG hasil render.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    csv_path = Path(args.csv)
    output_path = Path(args.output)

    df = pd.read_csv(csv_path)
    print("Kolom di file:", df.columns.tolist())

    if args.config:
        cfg_path = Path(args.config)
        config = normalize_config(json.loads(cfg_path.read_text(encoding="utf-8")))
        print(f"Menggunakan konfigurasi: {cfg_path}")
    else:
        ensure_starter_presets(BASE_DIR)
        config = load_active_config(BASE_DIR)
        print(f"Menggunakan template aktif: {config.get('name', 'Default')} (mode={config.get('mode', 'image')})")

    img = render_forecast(config, df, BASE_DIR)
    img.save(output_path)
    print(f"Gambar prakiraan selesai: {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
