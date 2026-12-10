"""Загрузка config.yaml и слияние с настройками стримера из Telegram."""
from __future__ import annotations

import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent


def load_config(path: str | Path | None = None) -> dict:
    with open(path or ROOT / "config.yaml", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def streamer_settings(config: dict, settings_json: str | None) -> dict:
    """Настройки по умолчанию из config.yaml + то, что пришло из Worker (JSON)."""
    s = dict(config.get("defaults", {}))
    if settings_json:
        try:
            extra = json.loads(settings_json)
        except json.JSONDecodeError:
            extra = {}
        s.update({k: v for k, v in extra.items() if v is not None})
    s["min_len"] = int(s.get("min_len", 15))
    s["max_len"] = int(s.get("max_len", 60))
    s["max_clips"] = int(s.get("max_clips", 8))
    return s
