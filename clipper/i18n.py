"""Тексты сообщений бота на русском и английском.

Язык выбирается в мини-приложении (переключатель RU / EN) и приходит в настройках
задачи как ui_lang. Подстановки — str.format: {name}.
"""
from __future__ import annotations

TEXTS: dict[str, dict[str, str]] = {
    "ru": {
        "not_found": "❌ Канал <b>{login}</b> не найден на Twitch.",
        "not_found_short": "канал не найден на Twitch",
        "step_find": "Ищу последний стрим",
        "step_stream": "Стрим найден",
        "step_chat": "Чат",
        "step_loud": "Громкость",
        "step_moments": "Моменты",
        "step_send": "Нарезка и отправка",
        "step_viewer": "Клипы зрителей",
        "step_vod": "Запись стрима",
        "step_frame": "Рамка",
        "step_render": "Сборка",
        "step_upload": "Отправка",
        "no_vod": "🎬 <b>{display}</b>: записи последнего стрима нет (удалена, только для подписчиков "
                  "или стримы не сохраняются) — нарезать нечего.\nТоп клипов зрителей работает и без записи.",
        "no_vod_short": "записи стрима нет",
        "vod_start": '🎬 <b>{display}</b> — стрим от {when}: {title}\n'
                     "Ищу моменты по чату, громкости и речи. Это займёт 10–30 минут.",
        "chat_loading": "скачиваю сообщения",
        "chat_done": "{n} сообщений · всплесков: {spikes}",
        "chat_failed": "не скачался — работаю без чата",
        "chat_note": "чат не скачался ({err})",
        "loud_loading": "слушаю запись",
        "loud_done": "{hours} ч звука · скачков: {jumps}",
        "loud_failed": "не посчиталась — работаю без звука",
        "loud_note": "громкость не посчиталась ({err})",
        "moments_found": "найдено {found}, беру топ-{n}",
        "nothing": "🤷 {display}: стоящих моментов не нашлось.",
        "nothing_short": "стоящих моментов не нашлось",
        "found": "Нашёл {found} моментов, присылаю топ-{n}: сырые фрагменты, горизонтально, ±{pad} с.\n"
                 "Собрать вертикальный клип с текстом — в приложении: App → Клипы.",
        "clip_progress": "клип {i} из {n} · речь, рендер",
        "clip_n": "клип {i} из {n}",
        "raw_hint": "✂️ сырой фрагмент ±{pad} с · собрать: App → Клипы",
        "moment_failed": "⚠️ Момент #{i} ({link}) не получился: {err}",
        "done": "✅ {display}: готово, отправлено {sent} из {total}.",
        "sent_of": "отправлено {sent} из {total}",
        "sec": "с",
        "top_head": "🏆 <b>{display}</b> — топ клипов зрителей за стрим от {when}",
        "top_none": "\n\nЗрители не сделали ни одного клипа на этом стриме.",
        "top_none_short": "зрители не сделали клипов",
        "top_take": "клипов: {clips} · беру топ-{n}",
        "top_intro": "\n\nКлипов зрителей: {clips}. Присылаю топ-{n} горизонтально, из записи стрима, без титров.",
        "top_no_vod": "\n⚠️ Записи стрима нет — беру файлы клипов, в них могут быть титры автора клипа.",
        "top_from_clip": "\n⚠️ Взято из клипа, а не из записи стрима: возможны титры автора клипа.",
        "top_vertical_only": "Twitch отдал только вертикальную версию клипа, пропускаю",
        "top_failed": "⚠️ Клип #{i} ({url}) не получился: {err}",
        "clip_by": "✂️ клип от {who}",
        "similar": " (+{n} похожих)",
        "orig_clip": "оригинальный клип",
        "build_vod_gone": "❌ Запись стрима больше недоступна — собрать клип не из чего.",
        "build_vod_gone_short": "запись стрима недоступна",
        "build_frame_people": "по людям",
        "build_frame_static": "вручную",
        "build_frame_none": "не нужна",
        "build_frame_cam": "ищу вебку",
        "build_done": "🎞 <b>{display}</b> · готовый клип · {fmt} · ⏱ {dur} с",
        "fmt_wide": "16:9",
        "fmt_crop": "9:16 рамка",
        "fmt_blur": "9:16 размытие",
        "fmt_split": "9:16 вебка + экран",
        "check_frame": "⚠️ проверь кадр: люди не поместились в рамку",
    },
    "en": {
        "not_found": "❌ Channel <b>{login}</b> not found on Twitch.",
        "not_found_short": "channel not found on Twitch",
        "step_find": "Finding the last stream",
        "step_stream": "Stream found",
        "step_chat": "Chat",
        "step_loud": "Loudness",
        "step_moments": "Moments",
        "step_send": "Cutting & sending",
        "step_viewer": "Viewer clips",
        "step_vod": "Stream recording",
        "step_frame": "Frame",
        "step_render": "Rendering",
        "step_upload": "Sending",
        "no_vod": "🎬 <b>{display}</b>: the last stream has no recording (deleted, subscribers only "
                  "or VODs are off) — nothing to cut.\nTop viewer clips work without a recording.",
        "no_vod_short": "no stream recording",
        "vod_start": '🎬 <b>{display}</b> — stream from {when}: {title}\n'
                     "Looking for moments in chat, loudness and speech. This takes 10–30 minutes.",
        "chat_loading": "downloading messages",
        "chat_done": "{n} messages · spikes: {spikes}",
        "chat_failed": "download failed — working without chat",
        "chat_note": "chat download failed ({err})",
        "loud_loading": "listening to the recording",
        "loud_done": "{hours} h of audio · jumps: {jumps}",
        "loud_failed": "failed — working without audio",
        "loud_note": "loudness failed ({err})",
        "moments_found": "found {found}, taking top {n}",
        "nothing": "🤷 {display}: no moments worth sending.",
        "nothing_short": "no moments worth sending",
        "found": "Found {found} moments, sending the top {n}: raw fragments, horizontal, ±{pad} s.\n"
                 "To build a vertical clip with text open App → Clips.",
        "clip_progress": "clip {i} of {n} · speech, render",
        "clip_n": "clip {i} of {n}",
        "raw_hint": "✂️ raw fragment ±{pad} s · build it: App → Clips",
        "moment_failed": "⚠️ Moment #{i} ({link}) failed: {err}",
        "done": "✅ {display}: done, sent {sent} of {total}.",
        "sent_of": "sent {sent} of {total}",
        "sec": "s",
        "top_head": "🏆 <b>{display}</b> — top viewer clips of the stream from {when}",
        "top_none": "\n\nViewers made no clips on this stream.",
        "top_none_short": "viewers made no clips",
        "top_take": "clips: {clips} · taking top {n}",
        "top_intro": "\n\nViewer clips: {clips}. Sending the top {n} horizontally, cut from the recording, no captions.",
        "top_no_vod": "\n⚠️ No stream recording — using the clip files, they may have the clipper's captions.",
        "top_from_clip": "\n⚠️ Taken from the clip file, not the recording: may have the clipper's captions.",
        "top_vertical_only": "Twitch only has a vertical version of this clip, skipping",
        "top_failed": "⚠️ Clip #{i} ({url}) failed: {err}",
        "clip_by": "✂️ clipped by {who}",
        "similar": " (+{n} similar)",
        "orig_clip": "original clip",
        "build_vod_gone": "❌ The stream recording is no longer available — nothing to build from.",
        "build_vod_gone_short": "stream recording unavailable",
        "build_frame_people": "follows people",
        "build_frame_static": "manual",
        "build_frame_none": "not needed",
        "build_frame_cam": "finding the webcam",
        "build_done": "🎞 <b>{display}</b> · finished clip · {fmt} · ⏱ {dur} s",
        "fmt_wide": "16:9",
        "fmt_crop": "9:16 frame",
        "fmt_blur": "9:16 blur",
        "fmt_split": "9:16 webcam + screen",
        "check_frame": "⚠️ check the frame: people didn't fit",
    },
}
LANGS = tuple(TEXTS)


class Tr:
    """t = Tr("en"); t("done", display="xQc", sent=3, total=5)"""

    def __init__(self, lang: str | None):
        self.lang = lang if lang in TEXTS else "ru"

    def __call__(self, key: str, **kw) -> str:
        text = TEXTS[self.lang].get(key) or TEXTS["ru"][key]
        return text.format(**kw) if kw else text
