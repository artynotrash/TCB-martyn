"""Отправка результатов в Telegram (из обработки; управление ботом — в worker/)."""
from __future__ import annotations

import html
import json
import time
from pathlib import Path

import requests


def esc(text) -> str:
    return html.escape(str(text or ""), quote=False)


class Telegram:
    def __init__(self, token: str, chat_id: str):
        self.base = f"https://api.telegram.org/bot{token}"
        self.chat_id = chat_id

    def _call(self, method: str, files=None, **data) -> dict:
        for attempt in range(4):
            resp = requests.post(f"{self.base}/{method}", data=data, files=files, timeout=300)
            body = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
            if resp.status_code == 429:
                time.sleep(int((body.get("parameters") or {}).get("retry_after", 5)) + 1)
                continue
            if not body.get("ok"):
                if attempt < 3 and resp.status_code >= 500:
                    time.sleep(3)
                    continue
                raise RuntimeError(f"Telegram {method}: {resp.status_code} {body.get('description', resp.text[:200])}")
            return body["result"]
        raise RuntimeError(f"Telegram {method}: слишком много попыток")

    def message(self, text: str) -> dict:
        return self._call("sendMessage", chat_id=self.chat_id, text=text, parse_mode="HTML",
                          disable_web_page_preview="true")

    def video(self, path: Path, caption: str, width: int = 1080, height: int = 1920, duration: float = 0,
              reply_to: int | None = None) -> dict:
        """reply_to — id сообщения, ответом на которое прислать видео (готовый клип → его сырой фрагмент)."""
        extra = {}
        if reply_to:
            extra["reply_parameters"] = json.dumps({"message_id": int(reply_to), "allow_sending_without_reply": True})
        with open(path, "rb") as f:
            return self._call(
                "sendVideo",
                files={"video": (path.name, f, "video/mp4")},
                chat_id=self.chat_id, caption=caption[:1024], parse_mode="HTML",
                width=str(width), height=str(height), duration=str(int(round(duration))),
                supports_streaming="true", **extra,
            )
