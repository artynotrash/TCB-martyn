// Тексты бота на русском и английском. Язык выбирается в мини-приложении (RU / EN)
// и хранится в KV под ключом ui_lang; по умолчанию — русский.

const e = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const UI_LANGS = ["ru", "en"];

const RU = {
  help: [
    "<b>Нарезчик стримов Twitch</b>",
    "",
    "Удобнее всего — в приложении: кнопка «App» слева от поля ввода (или /app).",
    "Все клипы приходят сырыми — горизонтальный фрагмент из записи. Вертикальный клип с текстом собирается в приложении: App → Клипы → клип → «Собрать».",
    "",
    "• Пришли ссылку <code>twitch.tv/ник</code> — добавлю стримера (авто-нарезка сразу включена).",
    "• /list — список стримеров с галочками ✅ / ⬜.",
    "• /settings ник — длина клипа и язык заголовков.",
    "• /run ник 12 — нарезать 12 моментов последнего стрима (от 1 до 30). Ищет по чату, громкости и речи.",
    "• /top5 ник — 5 самых просматриваемых клипов зрителей за последний стрим (можно /top3, /top10…).",
    "• /status — что сейчас в обработке и сколько клипов за сегодня.",
    "• /example — появится на этапе 4.",
  ].join("\n"),
  app_intro: "Нарезчик в приложении 👇",
  open_app: "Открыть приложение",
  list_empty: "Список пуст. Пришли ссылку вида <code>twitch.tv/ник</code>, чтобы добавить стримера.",
  list_head: (on, n) => `<b>Стримеры</b> (${on} из ${n} на авто-нарезке)\nНажми на имя, чтобы включить ✅ или выключить ⬜ авто-нарезку. ⚙️ — настройки.`,
  settings_text: (name, enabled, s) =>
    `⚙️ <b>${e(name)}</b> (${enabled ? "✅ авто-нарезка включена" : "⬜ авто-нарезка выключена"})\n\n` +
    `Длина клипа: <b>${s.min_len}–${s.max_len} с</b>\n` +
    `Клипов при запуске без числа: <b>${s.max_clips}</b>\n` +
    `Язык заголовков: <b>${s.lang}</b>\n\n` +
    "Формат (16:9 или 9:16), рамку и текст выбираешь для каждого клипа в приложении: App → Клипы.",
  kb_min: (d) => `Мин. ${d} с`, kb_max: (d) => `Макс. ${d} с`, kb_clips: (d) => `Клипов ${d}`,
  kb_min_v: (v) => `мин ${v}`, kb_max_v: (v) => `макс ${v}`, kb_clips_v: (v) => `${v} шт`,
  kb_lang: (l) => `Язык заголовков: ${l} ▸`,
  kb_run: "▶️ Запустить сейчас", kb_delete: "🗑 Удалить",
  settings_usage: "Напиши так: <code>/settings ник</code>. Или открой /list и нажми ⚙️.",
  not_in_list: (l) => `Стримера <b>${e(l)}</b> нет в списке.`,
  run_range: (max) => `Число клипов — от 1 до ${max}. Пример: <code>/run ник 12</code>`,
  top_range: "Можно от /top1 до /top20. Пример: <code>/top5 ник</code>",
  example: "Профиль стиля по примерам появится на этапе 4.",
  unknown_cmd: "Не знаю такую команду.\n\n",
  fallback: "Пришли ссылку <code>twitch.tv/ник</code> или команду. /help — подсказка.",
  add_bad: (l) => `⚠️ ${e(l)} — странный ник, пропустил`,
  add_missing: (l) => `❌ ${e(l)} — такого канала на Twitch нет`,
  add_exists: (d) => `✅ ${e(d)} уже в списке — авто-нарезка включена`,
  add_ok: (d) => `✅ ${e(d)} добавлен, авто-нарезка включена`,
  add_tail: (l) => `Запустить сразу: /run ${l}  ·  Список: /list`,
  no_dispatch: "❌ Не настроен GH_DISPATCH_TOKEN — см. README, шаг про GitHub-токен.",
  bad_login: "Странный ник. Пример: <code>/run xqc</code>",
  no_enabled: "Нет включённых стримеров. Добавь ссылкой или включи в /list.",
  what_top: (n) => `топ-${n} клипов зрителей`,
  what_run: (n) => `${n} моментов`,
  started: (what, names) => `▶️ Запустил обработку${what ? ` (${what})` : ""}: <b>${names}</b>`,
  started_tail: "Сырые фрагменты придут сюда через 3–30 минут. Ход работы — в приложении («Сейчас») или /status.",
  start_failed: "❌ Не получилось:\n",
  status_head: (d) => `<b>Статус</b> (сегодня, UTC: ${d})`,
  status_counts: (r, c) => `Запусков: ${r}, клипов отправлено: ${c}`,
  status_active: "<b>В обработке:</b>",
  status_idle: "Сейчас ничего не обрабатывается.",
  status_queued: "в очереди", status_running: "идёт",
  status_recent: "<b>Последние:</b>",
  status_gh_fail: (m) => `Не смог спросить GitHub: ${e(m)}`,
  status_limits: "<b>Лимиты</b>: GitHub Actions в публичном репозитории — без лимита минут; Cloudflare KV — 1000 записей в день.",
  toast_on: "Авто-нарезка включена", toast_off: "Авто-нарезка выключена",
  toast_gone: "Стримера уже нет в списке", toast_saved: "Сохранено", toast_starting: "Запускаю…", toast_deleted: "Удалено",
  deleted: (d, l) => `🗑 ${e(d)} удалён из списка. Вернуть — пришли ссылку twitch.tv/${l}`,
  auto_started: (d, n) => `🤖 Стрим <b>${e(d)}</b> закончился — нарезаю ${n} сырых фрагментов (горизонтально). Придут через 10–30 минут.`,
  // ошибки API приложения
  api_auth: "Открой приложение из своего бота в Telegram.",
  api_bad_login: "Странный ник",
  api_no_channel: "Такого канала на Twitch нет",
  api_not_listed: "Стримера нет в списке",
  api_no_token: "Не настроен GH_DISPATCH_TOKEN",
  api_top_range: "Топ: от 1 до 20 клипов",
  api_run_range: (max) => `Нарезка: от 1 до ${max} клипов`,
  api_no_clip: "Клип не найден — возможно, он старше 30 дней",
  api_no_vod: "Записи стрима нет — собрать нельзя",
  api_no_ai: "ИИ не подключён: добавьте секрет GEMINI_API_KEY в GitHub и перезапустите деплой",
  api_ai_limit: "Лимит бесплатного Gemini — попробуйте через минуту",
  api_ai_fail: "ИИ не ответил",
  api_cam_noframe: "У этого клипа нет кадра-превью — поставьте вебку пальцем",
  api_bad_range: "Границы клипа вне фрагмента или длина меньше 3 с",
  api_no_thumb: "Нет превью",
  commands: [
    ["app", "Открыть приложение"],
    ["list", "Стримеры и галочки"],
    ["run", "Нарезать последний стрим: /run ник 12"],
    ["top5", "Топ-5 клипов зрителей: /top5 ник"],
    ["settings", "Настройки стримера: /settings ник"],
    ["status", "Что в обработке"],
    ["help", "Подсказка"],
  ],
};

const EN = {
  help: [
    "<b>Twitch stream clipper</b>",
    "",
    "The app is the easiest way: the «App» button left of the message field (or /app).",
    "All clips arrive raw — a horizontal fragment of the recording. Build a vertical clip with text in the app: App → Clips → clip → «Build».",
    "",
    "• Send a <code>twitch.tv/name</code> link — I'll add the streamer (auto cut is on right away).",
    "• /list — streamers with ✅ / ⬜ checkboxes.",
    "• /settings name — clip length and title language.",
    "• /run name 12 — cut 12 moments of the last stream (1 to 30). Uses chat, loudness and speech.",
    "• /top5 name — the 5 most viewed viewer clips of the last stream (also /top3, /top10…).",
    "• /status — what's processing now and how many clips today.",
    "• /example — coming in stage 4.",
  ].join("\n"),
  app_intro: "The clipper app 👇",
  open_app: "Open the app",
  list_empty: "The list is empty. Send a link like <code>twitch.tv/name</code> to add a streamer.",
  list_head: (on, n) => `<b>Streamers</b> (${on} of ${n} on auto cut)\nTap a name to turn auto cut on ✅ or off ⬜. ⚙️ — settings.`,
  settings_text: (name, enabled, s) =>
    `⚙️ <b>${e(name)}</b> (${enabled ? "✅ auto cut on" : "⬜ auto cut off"})\n\n` +
    `Clip length: <b>${s.min_len}–${s.max_len} s</b>\n` +
    `Clips when run without a number: <b>${s.max_clips}</b>\n` +
    `Title language: <b>${s.lang}</b>\n\n` +
    "Format (16:9 or 9:16), frame and text are chosen per clip in the app: App → Clips.",
  kb_min: (d) => `Min ${d} s`, kb_max: (d) => `Max ${d} s`, kb_clips: (d) => `Clips ${d}`,
  kb_min_v: (v) => `min ${v}`, kb_max_v: (v) => `max ${v}`, kb_clips_v: (v) => `${v} pcs`,
  kb_lang: (l) => `Title language: ${l} ▸`,
  kb_run: "▶️ Run now", kb_delete: "🗑 Delete",
  settings_usage: "Write it like this: <code>/settings name</code>. Or open /list and tap ⚙️.",
  not_in_list: (l) => `<b>${e(l)}</b> is not in the list.`,
  run_range: (max) => `Number of clips — 1 to ${max}. Example: <code>/run name 12</code>`,
  top_range: "From /top1 to /top20. Example: <code>/top5 name</code>",
  example: "The style profile from examples comes in stage 4.",
  unknown_cmd: "Unknown command.\n\n",
  fallback: "Send a <code>twitch.tv/name</code> link or a command. /help — help.",
  add_bad: (l) => `⚠️ ${e(l)} — odd name, skipped`,
  add_missing: (l) => `❌ ${e(l)} — no such channel on Twitch`,
  add_exists: (d) => `✅ ${e(d)} is already in the list — auto cut on`,
  add_ok: (d) => `✅ ${e(d)} added, auto cut on`,
  add_tail: (l) => `Run now: /run ${l}  ·  List: /list`,
  no_dispatch: "❌ GH_DISPATCH_TOKEN is not set — see README, the GitHub token step.",
  bad_login: "Odd name. Example: <code>/run xqc</code>",
  no_enabled: "No streamers are on. Add one with a link or turn one on in /list.",
  what_top: (n) => `top ${n} viewer clips`,
  what_run: (n) => `${n} moments`,
  started: (what, names) => `▶️ Started${what ? ` (${what})` : ""}: <b>${names}</b>`,
  started_tail: "Raw fragments arrive here in 3–30 minutes. Progress — in the app («Now») or /status.",
  start_failed: "❌ Failed:\n",
  status_head: (d) => `<b>Status</b> (today, UTC: ${d})`,
  status_counts: (r, c) => `Runs: ${r}, clips sent: ${c}`,
  status_active: "<b>Processing:</b>",
  status_idle: "Nothing is processing right now.",
  status_queued: "queued", status_running: "running",
  status_recent: "<b>Recent:</b>",
  status_gh_fail: (m) => `Couldn't ask GitHub: ${e(m)}`,
  status_limits: "<b>Limits</b>: GitHub Actions in a public repo — no minute limit; Cloudflare KV — 1000 writes a day.",
  toast_on: "Auto cut on", toast_off: "Auto cut off",
  toast_gone: "The streamer is no longer in the list", toast_saved: "Saved", toast_starting: "Starting…", toast_deleted: "Deleted",
  deleted: (d, l) => `🗑 ${e(d)} removed from the list. To bring back — send twitch.tv/${l}`,
  auto_started: (d, n) => `🤖 <b>${e(d)}</b>'s stream ended — cutting ${n} raw fragments (horizontal). They arrive in 10–30 minutes.`,
  api_auth: "Open the app from your bot in Telegram.",
  api_bad_login: "Odd name",
  api_no_channel: "No such channel on Twitch",
  api_not_listed: "The streamer is not in the list",
  api_no_token: "GH_DISPATCH_TOKEN is not set",
  api_top_range: "Top: 1 to 20 clips",
  api_run_range: (max) => `Cut: 1 to ${max} clips`,
  api_no_clip: "Clip not found — it may be older than 30 days",
  api_no_vod: "No stream recording — can't build",
  api_no_ai: "AI is not connected: add the GEMINI_API_KEY secret in GitHub and re-run the deploy",
  api_ai_limit: "Free Gemini limit reached — try again in a minute",
  api_ai_fail: "AI did not answer",
  api_cam_noframe: "This clip has no preview frame — place the webcam with your finger",
  api_bad_range: "Clip bounds are outside the fragment or shorter than 3 s",
  api_no_thumb: "No preview",
  commands: [
    ["app", "Open the app"],
    ["list", "Streamers and checkboxes"],
    ["run", "Cut the last stream: /run name 12"],
    ["top5", "Top 5 viewer clips: /top5 name"],
    ["settings", "Streamer settings: /settings name"],
    ["status", "What's processing"],
    ["help", "Help"],
  ],
};

const TEXT = { ru: RU, en: EN };

// t = tr("en"); t("help"); t("run_range", 30)
export function tr(lang) {
  const d = TEXT[lang] || RU;
  return (key, ...args) => {
    const v = key in d ? d[key] : RU[key];
    return typeof v === "function" ? v(...args) : v;
  };
}
