// Cloudflare Worker: Telegram-бот управления нарезчиком (этап 1).
//
// Что делает:
//   POST /telegram  — webhook Telegram (команды и кнопки), отвечает только владельцу;
//   POST /report    — отчёт от GitHub Actions (сколько клипов отправлено), для /status;
//   POST /progress  — ход обработки от GitHub Actions (этапы, «клип 3 из 8») для мини-приложения;
//   GET  /app       — мини-приложение Telegram (страница), /api/* — его запросы;
//   GET  /          — проверка, что Worker жив.
//
// Хранилище — Cloudflare KV (binding STATE):
//   streamers           — JSON { login: { display, enabled, settings, added } }
//   stats:YYYY-MM-DD    — JSON { runs, clips }
//   twitch_token        — app access token Twitch (с TTL)
//   jobs                — JSON [id, …] последних задач, новые первыми
//   job:<id>            — JSON задачи: кто, что, этапы, статус (живёт 3 дня)
//
// Секреты (заливаются автоматически из GitHub Secrets при деплое):
//   TELEGRAM_BOT_TOKEN, TELEGRAM_OWNER_ID, GH_DISPATCH_TOKEN,
//   TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET
// Переменные: GITHUB_REPO (owner/repo), GITHUB_REF (ветка, обычно main).

import { APP_HTML } from "./app.js";

export const DEFAULT_SETTINGS = {
  min_len: 15, // секунд
  max_len: 60, // секунд
  max_clips: 8,
  lang: "en", // язык заголовков (понадобится на этапе 3)
  layout: "crop", // crop — кадр 9:16 на всю высоту; blur — широкий кадр с размытыми полосами
};

const LANGS = ["en", "ru", "de", "es", "fr", "pt", "it", "sv", "uk", "pl", "tr", "ja", "ko"];
const RESERVED = new Set([
  "videos", "directory", "settings", "p", "search", "downloads", "jobs", "turbo",
  "subscriptions", "inventory", "wallet", "friends", "messages", "store", "prime",
]);
const LOGIN_RE = /^[a-z0-9_]{3,25}$/;
const WORKFLOW_FILE = "process.yml";
const MAX_CUT = 30; // «Нарезать»: от 1 до 30 моментов
const AUTO_OVERRIDE = { mode: "auto", max_clips: 10 }; // автозапуск: 10 сырых горизонтальных фрагментов

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (request.method === "POST" && url.pathname === "/telegram") {
        return await handleTelegram(request, env, url);
      }
      if (request.method === "POST" && url.pathname === "/report") {
        return await handleReport(request, env);
      }
      if (request.method === "POST" && url.pathname === "/progress") {
        return await handleProgress(request, env);
      }
      if (url.pathname === "/app") {
        return new Response(APP_HTML, {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        });
      }
      if (url.pathname.startsWith("/api/")) {
        return await handleApi(request, env, url);
      }
      if (url.pathname === "/") {
        return new Response("twitch-clipper-bot worker: ok");
      }
      return new Response("not found", { status: 404 });
    } catch (err) {
      console.error("worker error", err && err.stack ? err.stack : err);
      // Telegram должен получить 200, иначе будет бесконечно повторять запрос.
      return new Response("ok");
    }
  },

  // Раз в час (cron в wrangler.toml): автозапуск после конца стрима.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(autoRun(env).catch((e) => console.error("autoRun", e && e.stack ? e.stack : e)));
  },
};

// ---------------------------------------------------------------------------
// Общие утилиты

export async function sha256hex(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export function parseTwitchLogins(text) {
  const re = /(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/([A-Za-z0-9_]{3,25})(?![A-Za-z0-9_])/gi;
  const out = [];
  let m;
  while ((m = re.exec(text || "")) !== null) {
    const login = m[1].toLowerCase();
    if (!RESERVED.has(login) && !out.includes(login)) out.push(login);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Хранилище

async function loadStreamers(env) {
  return (await env.STATE.get("streamers", "json")) || {};
}

async function saveStreamers(env, streamers) {
  await env.STATE.put("streamers", JSON.stringify(streamers));
}

function settingsOf(entry) {
  return { ...DEFAULT_SETTINGS, ...((entry && entry.settings) || {}) };
}

async function bumpStats(env, field, by = 1) {
  const key = `stats:${today()}`;
  const stats = (await env.STATE.get(key, "json")) || { runs: 0, clips: 0 };
  stats[field] = (stats[field] || 0) + by;
  await env.STATE.put(key, JSON.stringify(stats), { expirationTtl: 60 * 60 * 24 * 40 });
}

// ---------------------------------------------------------------------------
// Telegram API

async function tg(env, method, payload) {
  const resp = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!data.ok && !String(data.description || "").includes("message is not modified")) {
    console.error("telegram error", method, JSON.stringify(data));
  }
  return data;
}

function send(env, chatId, text, extra = {}) {
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...extra,
  });
}

// ---------------------------------------------------------------------------
// Twitch API (только чтобы проверить ник и взять красивое имя)

async function twitchToken(env) {
  const cached = await env.STATE.get("twitch_token");
  if (cached) return cached;
  const resp = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.TWITCH_CLIENT_ID,
      client_secret: env.TWITCH_CLIENT_SECRET,
      grant_type: "client_credentials",
    }),
  });
  if (!resp.ok) throw new Error(`twitch token ${resp.status}`);
  const data = await resp.json();
  const ttl = Math.max(60, Math.min(data.expires_in - 3600, 60 * 60 * 24 * 30));
  await env.STATE.put("twitch_token", data.access_token, { expirationTtl: ttl });
  return data.access_token;
}

// Возвращает {login, display} | null (нет такого канала) | undefined (проверить не удалось).
async function twitchLookup(env, login) {
  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) return undefined;
  try {
    const token = await twitchToken(env);
    const resp = await fetch(`https://api.twitch.tv/helix/users?login=${encodeURIComponent(login)}`, {
      headers: { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: `Bearer ${token}` },
    });
    if (resp.status === 401) await env.STATE.delete("twitch_token");
    if (!resp.ok) return undefined;
    const data = await resp.json();
    const u = data.data && data.data[0];
    return u ? { login: u.login, display: u.display_name, id: u.id } : null;
  } catch (e) {
    console.error("twitch lookup failed", e);
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// GitHub Actions

function ghHeaders(env) {
  return {
    Authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "twitch-clipper-bot-worker",
  };
}

async function dispatchRun(env, origin, login, settings) {
  const resp = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
    {
      method: "POST",
      headers: { ...ghHeaders(env), "content-type": "application/json" },
      body: JSON.stringify({
        ref: env.GITHUB_REF || "main",
        inputs: {
          streamer: login,
          settings: JSON.stringify(settings),
          report_url: `${origin}/report`,
        },
      }),
    },
  );
  if (resp.status !== 204) {
    const body = await resp.text();
    throw new Error(`GitHub ответил ${resp.status}: ${body.slice(0, 300)}`);
  }
}

async function listRuns(env) {
  const resp = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=15`,
    { headers: ghHeaders(env) },
  );
  if (!resp.ok) throw new Error(`GitHub ответил ${resp.status}`);
  const data = await resp.json();
  return data.workflow_runs || [];
}

// ---------------------------------------------------------------------------
// Клавиатуры и тексты

export function listKeyboard(streamers) {
  const rows = Object.keys(streamers)
    .sort()
    .map((login) => {
      const s = streamers[login];
      return [
        { text: `${s.enabled ? "✅" : "⬜"} ${s.display || login}`, callback_data: `t|${login}` },
        { text: "⚙️", callback_data: `o|${login}` },
      ];
    });
  return { inline_keyboard: rows };
}

function listText(streamers) {
  const n = Object.keys(streamers).length;
  if (!n) {
    return "Список пуст. Пришли ссылку вида <code>twitch.tv/ник</code>, чтобы добавить стримера.";
  }
  const on = Object.values(streamers).filter((s) => s.enabled).length;
  return (
    `<b>Стримеры</b> (${on} из ${n} включены)\n` +
    "Нажми на имя, чтобы включить ✅ или выключить ⬜ нарезку. ⚙️ — настройки."
  );
}

export function settingsText(login, entry) {
  const s = settingsOf(entry);
  const layout = s.layout === "blur" ? "широкий кадр + размытые полосы" : "кадр 9:16 на всю высоту";
  return (
    `⚙️ <b>${escapeHtml((entry && entry.display) || login)}</b> ` +
    `(${entry && entry.enabled ? "✅ нарезка включена" : "⬜ нарезка выключена"})\n\n` +
    `Длина клипа: <b>${s.min_len}–${s.max_len} с</b>\n` +
    `Максимум клипов за стрим: <b>${s.max_clips}</b>\n` +
    `Язык заголовков: <b>${s.lang}</b>\n` +
    `Вёрстка: <b>${layout}</b>`
  );
}

export function settingsKeyboard(login, entry) {
  const s = settingsOf(entry);
  const b = (text, field, op) => ({ text, callback_data: `s|${login}|${field}|${op}` });
  return {
    inline_keyboard: [
      [b("Мин. −5 с", "min_len", "-5"), b(`мин ${s.min_len}`, "noop", "0"), b("Мин. +5 с", "min_len", "+5")],
      [b("Макс. −5 с", "max_len", "-5"), b(`макс ${s.max_len}`, "noop", "0"), b("Макс. +5 с", "max_len", "+5")],
      [b("Клипов −1", "max_clips", "-1"), b(`${s.max_clips} шт`, "noop", "0"), b("Клипов +1", "max_clips", "+1")],
      [b(`Язык: ${s.lang} ▸`, "lang", "next"), b(s.layout === "blur" ? "Вёрстка: размытие ▸" : "Вёрстка: 9:16 ▸", "layout", "next")],
      [
        { text: "▶️ Запустить сейчас", callback_data: `r|${login}` },
        { text: "🗑 Удалить", callback_data: `d|${login}` },
      ],
    ],
  };
}

export function applySetting(settings, field, op) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  if (field === "min_len") s.min_len = clamp(s.min_len + Number(op), 5, s.max_len - 5);
  else if (field === "max_len") s.max_len = clamp(s.max_len + Number(op), s.min_len + 5, 180);
  else if (field === "max_clips") s.max_clips = clamp(s.max_clips + Number(op), 1, MAX_CUT);
  else if (field === "lang") s.lang = LANGS[(LANGS.indexOf(s.lang) + 1) % LANGS.length];
  else if (field === "layout") s.layout = s.layout === "blur" ? "crop" : "blur";
  return s;
}

const HELP = [
  "<b>Нарезчик стримов Twitch</b> — этап 1: клипы зрителей → вертикальные видео.",
  "",
  "• Пришли ссылку <code>twitch.tv/ник</code> — добавлю стримера (нарезка сразу включена).",
  "• /list — список стримеров с галочками ✅ / ⬜.",
  "• /settings ник — длина клипа, сколько клипов, язык, вёрстка.",
  "• /run ник 12 — нарезать 12 моментов последнего стрима (от 1 до 30; без числа — по настройкам). Ищет по чату, громкости и речи, клипы зрителей не учитывает.",
  "• /top5 ник — 5 самых просматриваемых клипов зрителей за последний стрим, горизонтально и без титров (можно /top3, /top7, /top10…).",
  "• /status — что сейчас в обработке и сколько клипов за сегодня.",
  "• /app — открыть мини-приложение (или кнопка «Открыть» слева от поля ввода).",
  "• /example — появится на этапе 4.",
].join("\n");

// ---------------------------------------------------------------------------
// Обработчики

async function handleTelegram(request, env, url) {
  const expected = await sha256hex(`tg-webhook:${env.TELEGRAM_BOT_TOKEN}`);
  if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== expected) {
    return new Response("forbidden", { status: 403 });
  }
  const update = await request.json();
  const owner = String(env.TELEGRAM_OWNER_ID || "").trim();

  if (update.callback_query) {
    const cq = update.callback_query;
    if (String(cq.from && cq.from.id) !== owner) return new Response("ok");
    await handleCallback(env, url.origin, cq);
    return new Response("ok");
  }

  const msg = update.message || update.edited_message;
  if (!msg || String(msg.from && msg.from.id) !== owner) return new Response("ok");
  await handleMessage(env, url.origin, msg);
  return new Response("ok");
}

async function handleMessage(env, origin, msg) {
  const chatId = msg.chat.id;
  const text = (msg.text || msg.caption || "").trim();
  const [rawCmd, ...args] = text.split(/\s+/);
  const cmd = rawCmd.startsWith("/") ? rawCmd.split("@")[0].toLowerCase() : "";
  const argLogin = args[0] ? (parseTwitchLogins(args[0])[0] || args[0].replace(/^@/, "").toLowerCase()) : "";

  if (cmd === "/start" || cmd === "/help" || cmd === "/app") {
    return send(env, chatId, cmd === "/app" ? "Нарезчик в приложении 👇" : HELP, {
      reply_markup: { inline_keyboard: [[{ text: "Открыть приложение", web_app: { url: `${origin}/app` } }]] },
    });
  }

  if (cmd === "/list") {
    const streamers = await loadStreamers(env);
    return send(env, chatId, listText(streamers), { reply_markup: listKeyboard(streamers) });
  }

  if (cmd === "/settings") {
    const streamers = await loadStreamers(env);
    if (!argLogin) {
      return send(env, chatId, "Напиши так: <code>/settings ник</code>. Или открой /list и нажми ⚙️.");
    }
    if (!streamers[argLogin]) return send(env, chatId, `Стримера <b>${escapeHtml(argLogin)}</b> нет в списке.`);
    return send(env, chatId, settingsText(argLogin, streamers[argLogin]), {
      reply_markup: settingsKeyboard(argLogin, streamers[argLogin]),
    });
  }

  if (cmd === "/run") {
    const n = args[1] ? Math.round(Number(args[1])) : null;
    if (n !== null && !(n >= 1 && n <= MAX_CUT)) {
      return send(env, chatId, `Число клипов — от 1 до ${MAX_CUT}. Пример: <code>/run ник 12</code>`);
    }
    return runCommand(env, origin, chatId, argLogin, n ? { max_clips: n } : null);
  }

  // /top5 ник — N самых просматриваемых клипов зрителей за последний стрим, горизонтально, из записи.
  const top = cmd.match(/^\/top(\d{1,2})$/);
  if (top) {
    const n = Number(top[1]);
    if (n < 1 || n > 20) return send(env, chatId, "Можно от /top1 до /top20. Пример: <code>/top5 ник</code>");
    return runCommand(env, origin, chatId, argLogin, { mode: "top", max_clips: n, layout: "original" });
  }

  if (cmd === "/status") return statusCommand(env, chatId);

  if (cmd === "/example") {
    return send(env, chatId, "Профиль стиля по примерам появится на этапе 4. Пока работает этап 1 — клипы зрителей.");
  }

  const logins = parseTwitchLogins(text);
  if (logins.length) return addStreamers(env, chatId, logins);

  if (cmd) return send(env, chatId, "Не знаю такую команду.\n\n" + HELP);
  return send(env, chatId, "Пришли ссылку <code>twitch.tv/ник</code> или команду. /help — подсказка.");
}

async function addStreamers(env, chatId, logins) {
  const streamers = await loadStreamers(env);
  const lines = [];
  for (const raw of logins) {
    if (!LOGIN_RE.test(raw)) {
      lines.push(`⚠️ ${escapeHtml(raw)} — странный ник, пропустил`);
      continue;
    }
    const info = await twitchLookup(env, raw);
    if (info === null) {
      lines.push(`❌ ${escapeHtml(raw)} — такого канала на Twitch нет`);
      continue;
    }
    const login = info ? info.login : raw;
    const display = info ? info.display : raw;
    if (streamers[login]) {
      streamers[login].enabled = true;
      lines.push(`✅ ${escapeHtml(display)} уже в списке — нарезка включена`);
    } else {
      streamers[login] = { display, enabled: true, settings: { ...DEFAULT_SETTINGS }, added: today() };
      if (info && info.id) streamers[login].id = info.id;
      lines.push(`✅ ${escapeHtml(display)} добавлен, нарезка включена`);
    }
  }
  await saveStreamers(env, streamers);
  lines.push("", "Запустить сразу: /run " + logins[0] + "  ·  Список: /list");
  return send(env, chatId, lines.join("\n"));
}

async function runCommand(env, origin, chatId, login, override = null) {
  if (!env.GH_DISPATCH_TOKEN || !env.GITHUB_REPO) {
    return send(env, chatId, "❌ Не настроен GH_DISPATCH_TOKEN — см. README, шаг про GitHub-токен.");
  }
  const streamers = await loadStreamers(env);
  let targets;
  if (login) {
    if (!LOGIN_RE.test(login)) return send(env, chatId, "Странный ник. Пример: <code>/run xqc</code>");
    targets = [login];
  } else {
    targets = Object.keys(streamers).filter((l) => streamers[l].enabled);
    if (!targets.length) return send(env, chatId, "Нет включённых стримеров. Добавь ссылкой или включи в /list.");
  }
  const ok = [];
  const failed = [];
  for (const l of targets) {
    try {
      await startJob(env, origin, l, streamers[l], override, "bot");
      ok.push(l);
    } catch (e) {
      failed.push(`${l}: ${e.message}`);
    }
  }
  if (ok.length) await bumpStats(env, "runs", ok.length);
  const lines = [];
  if (ok.length) {
    const what = !override ? "" : override.mode === "top"
      ? `топ-${override.max_clips} клипов зрителей, горизонтально` : `${override.max_clips} моментов`;
    lines.push(`▶️ Запустил обработку${what ? ` (${what})` : ""}: <b>${ok.map(escapeHtml).join(", ")}</b>`);
    lines.push("Клипы придут сюда через 3–10 минут. Ход работы — /status.");
  }
  if (failed.length) lines.push("❌ Не получилось:\n" + failed.map(escapeHtml).join("\n"));
  return send(env, chatId, lines.join("\n"));
}

async function statusCommand(env, chatId) {
  const stats = (await env.STATE.get(`stats:${today()}`, "json")) || { runs: 0, clips: 0 };
  const lines = [`<b>Статус</b> (сегодня, UTC: ${today()})`, `Запусков: ${stats.runs || 0}, клипов отправлено: ${stats.clips || 0}`, ""];
  try {
    const runs = await listRuns(env);
    const active = runs.filter((r) => r.status !== "completed");
    const done = runs.filter((r) => r.status === "completed").slice(0, 5);
    const icon = { success: "✅", failure: "❌", cancelled: "⏹", skipped: "⏭" };
    lines.push(active.length ? "<b>В обработке:</b>" : "Сейчас ничего не обрабатывается.");
    for (const r of active) {
      lines.push(`⏳ ${escapeHtml(r.display_title)} — ${r.status === "queued" ? "в очереди" : "идёт"}`);
    }
    if (done.length) {
      lines.push("", "<b>Последние:</b>");
      for (const r of done) {
        lines.push(`${icon[r.conclusion] || "•"} <a href="${r.html_url}">${escapeHtml(r.display_title)}</a>`);
      }
    }
  } catch (e) {
    lines.push(`Не смог спросить GitHub: ${escapeHtml(e.message)}`);
  }
  lines.push(
    "",
    "<b>Лимиты</b>: GitHub Actions в публичном репозитории — без лимита минут; " +
      "Cloudflare KV — 1000 записей в день (бот тратит 1–3 на действие).",
  );
  return send(env, chatId, lines.join("\n"));
}

async function handleCallback(env, origin, cq) {
  const [kind, login, field, op] = String(cq.data || "").split("|");
  const chatId = cq.message && cq.message.chat.id;
  const messageId = cq.message && cq.message.message_id;
  const streamers = await loadStreamers(env);
  const entry = streamers[login];
  let toast = "";

  if (kind === "t") {
    if (entry) {
      entry.enabled = !entry.enabled;
      await saveStreamers(env, streamers);
      toast = entry.enabled ? "Нарезка включена" : "Нарезка выключена";
    }
    await tg(env, "editMessageText", {
      chat_id: chatId, message_id: messageId, text: listText(streamers),
      parse_mode: "HTML", reply_markup: listKeyboard(streamers),
    });
  } else if (kind === "o") {
    if (entry) {
      await send(env, chatId, settingsText(login, entry), { reply_markup: settingsKeyboard(login, entry) });
    } else toast = "Стримера уже нет в списке";
  } else if (kind === "s") {
    if (!entry) toast = "Стримера уже нет в списке";
    else if (field !== "noop") {
      entry.settings = applySetting(entry.settings, field, op);
      await saveStreamers(env, streamers);
      await tg(env, "editMessageText", {
        chat_id: chatId, message_id: messageId, text: settingsText(login, entry),
        parse_mode: "HTML", reply_markup: settingsKeyboard(login, entry),
      });
      toast = "Сохранено";
    }
  } else if (kind === "r") {
    await tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text: "Запускаю…" });
    await runCommand(env, origin, chatId, login);
    return;
  } else if (kind === "d") {
    if (entry) {
      delete streamers[login];
      await saveStreamers(env, streamers);
      await tg(env, "editMessageText", {
        chat_id: chatId, message_id: messageId,
        text: `🗑 ${escapeHtml(entry.display || login)} удалён из списка. Вернуть — пришли ссылку twitch.tv/${login}`,
        parse_mode: "HTML",
      });
    }
    toast = "Удалено";
  }
  await tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text: toast });
}

async function handleReport(request, env) {
  const expected = await sha256hex(`report:${env.TELEGRAM_BOT_TOKEN}`);
  if (request.headers.get("X-Report-Secret") !== expected) {
    return new Response("forbidden", { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  const clips = Number(body.clips) || 0;
  if (clips > 0) await bumpStats(env, "clips", clips);
  // запись обработана (вручную или автозапуском) — автозапуск её больше не тронет
  if (body.video_id && typeof body.streamer === "string" && LOGIN_RE.test(body.streamer)) {
    await env.STATE.put(`processed:${body.streamer}`, String(body.video_id), { expirationTtl: 60 * 60 * 24 * 30 });
  }
  return new Response("ok");
}

// ---------------------------------------------------------------------------
// Автозапуск: раз в час проверяем включённых стримеров через Twitch Helix.
// Стрим закончился (не в эфире), его запись (VOD) свежая и ещё не обработана → запускаем.

export function parseTwitchDuration(text) {
  let total = 0;
  for (const [, v, u] of String(text || "").matchAll(/(\d+)([hms])/g)) {
    total += Number(v) * { h: 3600, m: 60, s: 1 }[u];
  }
  return total;
}

async function helix(env, path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await twitchToken(env);
    const resp = await fetch(`https://api.twitch.tv/helix/${path}`, {
      headers: { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: `Bearer ${token}` },
    });
    if (resp.status === 401 && attempt === 0) {
      await env.STATE.delete("twitch_token");
      continue;
    }
    if (!resp.ok) throw new Error(`Twitch ${path.split("?")[0]}: ${resp.status}`);
    return resp.json();
  }
  throw new Error("Twitch auth failed");
}

// Что делать с последней записью стримера: null — ничего, иначе id записи для запуска.
export function shouldAutoRun(video, live, processedId, nowMs, opts = {}) {
  if (live || !video) return null;
  const minAfter = (opts.minAfterMin ?? 10) * 60 * 1000;
  const maxAfter = (opts.maxAfterHours ?? 24) * 3600 * 1000;
  const ended = Date.parse(video.created_at) + parseTwitchDuration(video.duration) * 1000;
  const since = nowMs - ended;
  if (since < minAfter || since > maxAfter) return null;
  if (processedId && String(processedId) === String(video.id)) return null;
  return String(video.id);
}

export async function autoRun(env, nowMs = Date.now()) {
  if (!env.TWITCH_CLIENT_ID || !env.GH_DISPATCH_TOKEN || !env.WORKER_URL) return [];
  const streamers = await loadStreamers(env);
  const logins = Object.keys(streamers).filter((l) => streamers[l].enabled);
  if (!logins.length) return [];

  // id стримеров (у добавленных до этапа 2 его нет) и кто сейчас в эфире — одним запросом на 100
  const missing = logins.filter((l) => !streamers[l].id);
  let changed = false;
  for (let i = 0; i < missing.length; i += 100) {
    const q = missing.slice(i, i + 100).map((l) => `login=${encodeURIComponent(l)}`).join("&");
    for (const u of (await helix(env, `users?${q}`)).data || []) {
      if (streamers[u.login]) { streamers[u.login].id = u.id; changed = true; }
    }
  }
  if (changed) await saveStreamers(env, streamers);
  const withId = logins.filter((l) => streamers[l].id);
  const live = new Set();
  for (let i = 0; i < withId.length; i += 100) {
    const q = withId.slice(i, i + 100).map((l) => `user_id=${streamers[l].id}`).join("&");
    for (const s of (await helix(env, `streams?${q}&first=100`)).data || []) live.add(s.user_id);
  }

  const started = [];
  for (const login of withId) {
    const entry = streamers[login];
    try {
      const video = ((await helix(env, `videos?user_id=${entry.id}&type=archive&first=1`)).data || [])[0];
      const processed = await env.STATE.get(`processed:${login}`);
      const videoId = shouldAutoRun(video, live.has(entry.id), processed, nowMs);
      if (!videoId) continue;
      await startJob(env, env.WORKER_URL.replace(/\/$/, ""), login, entry, AUTO_OVERRIDE, "auto");
      // помечаем сразу, чтобы через час не запустить второй раз, пока идёт обработка
      await env.STATE.put(`processed:${login}`, videoId, { expirationTtl: 60 * 60 * 24 * 30 });
      await bumpStats(env, "runs");
      started.push(login);
      await send(env, env.TELEGRAM_OWNER_ID,
        `🤖 Стрим <b>${escapeHtml(entry.display || login)}</b> закончился — нарезаю ${AUTO_OVERRIDE.max_clips} сырых фрагментов (горизонтально). Придут через 10–30 минут.`);
    } catch (e) {
      console.error("autoRun", login, e && e.message);
    }
  }
  return started;
}

// ---------------------------------------------------------------------------
// Задачи: запуск обработки и её ход (для мини-приложения и /status)

const JOB_TTL = 60 * 60 * 24 * 3;
const MAX_JOBS = 15;

function newJobId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Запускает GitHub Actions и заводит задачу. override: {mode:"top", max_clips:N, layout:"original"}.
export async function startJob(env, origin, login, entry, override, trigger) {
  const id = newJobId();
  const settings = { ...settingsOf(entry), ...(override || {}), job_id: id };
  await dispatchRun(env, origin, login, settings);
  const mode = override && override.mode === "top" ? "top" : "run";
  const job = {
    id, login, display: (entry && entry.display) || login, avatar: (entry && entry.avatar) || "",
    mode, n: settings.max_clips, raw: !!(override && override.mode === "auto"), trigger,
    status: "queued", steps: [], created: Date.now(), updated: Date.now(),
  };
  await env.STATE.put(`job:${id}`, JSON.stringify(job), { expirationTtl: JOB_TTL });
  const ids = ((await env.STATE.get("jobs", "json")) || []).filter((x) => x !== id);
  await env.STATE.put("jobs", JSON.stringify([id, ...ids].slice(0, MAX_JOBS)));
  return job;
}

async function loadJobs(env) {
  const ids = (await env.STATE.get("jobs", "json")) || [];
  const jobs = await Promise.all(ids.map((id) => env.STATE.get(`job:${id}`, "json")));
  return jobs.filter(Boolean);
}

async function handleProgress(request, env) {
  const expected = await sha256hex(`report:${env.TELEGRAM_BOT_TOKEN}`);
  if (request.headers.get("X-Report-Secret") !== expected) {
    return new Response("forbidden", { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  const id = String(body.job_id || "");
  if (!/^[a-z0-9]{6,20}$/.test(id)) return new Response("bad job", { status: 400 });
  const job = await env.STATE.get(`job:${id}`, "json");
  if (!job) return new Response("ok");
  if (["queued", "running", "done", "error"].includes(body.status)) job.status = body.status;
  if (body.status === "error" && !Array.isArray(body.steps)) {
    for (const s of job.steps || []) if (s.state === "active") s.state = "error";
  }
  if (Array.isArray(body.steps)) {
    job.steps = body.steps.slice(0, 10).map((s) => ({
      name: String(s.name || "").slice(0, 60),
      detail: String(s.detail || "").slice(0, 120),
      state: ["done", "active", "wait", "error"].includes(s.state) ? s.state : "wait",
      pct: Math.max(0, Math.min(100, Number(s.pct) || 0)),
    }));
  }
  if (body.title) job.title = String(body.title).slice(0, 140);
  if (body.sent !== undefined) job.sent = Number(body.sent) || 0;
  if (body.total !== undefined) job.total = Number(body.total) || 0;
  if (body.error) job.error = String(body.error).slice(0, 300);
  if (body.log_url && /^https:\/\/github\.com\//.test(body.log_url)) job.log_url = body.log_url;
  job.updated = Date.now();
  await env.STATE.put(`job:${id}`, JSON.stringify(job), { expirationTtl: JOB_TTL });
  return new Response("ok");
}

// ---------------------------------------------------------------------------
// Мини-приложение: проверка, что его открыл владелец, и API

// Проверка initData по правилам Telegram: HMAC-SHA256 с ключом HMAC("WebAppData", токен бота).
// Возвращает пользователя или null.
export async function verifyInitData(initData, botToken, nowSec = Math.floor(Date.now() / 1000), maxAgeSec = 86400) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const check = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const enc = new TextEncoder();
  const hmac = async (key, data) => {
    const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", k, typeof data === "string" ? enc.encode(data) : data));
  };
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  const sig = [...(await hmac(secret, check))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (sig.length !== hash.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ hash.charCodeAt(i);
  if (diff) return null;
  const authDate = Number(params.get("auth_date"));
  if (!authDate || nowSec - authDate > maxAgeSec) return null;
  try {
    return JSON.parse(params.get("user") || "null");
  } catch {
    return null;
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export function cleanSettings(input) {
  const s = { ...DEFAULT_SETTINGS, ...(input || {}) };
  const num = (v, d) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const min = clamp(num(s.min_len, 15), 5, 175);
  return {
    min_len: min,
    max_len: clamp(num(s.max_len, 60), min + 5, 180),
    max_clips: clamp(num(s.max_clips, 8), 1, MAX_CUT),
    lang: LANGS.includes(s.lang) ? s.lang : "en",
    layout: s.layout === "blur" ? "blur" : "crop",
  };
}

// Аватарки и id для тех, у кого их ещё нет (добавлены до приложения). Один запрос на 100 человек.
async function fillProfiles(env, streamers) {
  const missing = Object.keys(streamers).filter((l) => !streamers[l].avatar || !streamers[l].id);
  let changed = false;
  for (let i = 0; i < missing.length; i += 100) {
    const q = missing.slice(i, i + 100).map((l) => `login=${encodeURIComponent(l)}`).join("&");
    for (const u of (await helix(env, `users?${q}`)).data || []) {
      const e = streamers[u.login];
      if (!e) continue;
      e.id = u.id;
      e.avatar = u.profile_image_url || "";
      e.display = u.display_name || e.display;
      changed = true;
    }
  }
  if (changed) await saveStreamers(env, streamers);
}

async function streamerCards(env, streamers) {
  const logins = Object.keys(streamers);
  const live = new Map();
  const ids = logins.filter((l) => streamers[l].id);
  for (let i = 0; i < ids.length; i += 100) {
    const q = ids.slice(i, i + 100).map((l) => `user_id=${streamers[l].id}`).join("&");
    for (const s of (await helix(env, `streams?${q}&first=100`)).data || []) live.set(s.user_id, s);
  }
  return Promise.all(logins.map(async (login) => {
    const e = streamers[login];
    const card = {
      login, display: e.display || login, avatar: e.avatar || "", enabled: !!e.enabled,
      settings: settingsOf(e), live: false,
    };
    const ls = e.id && live.get(e.id);
    if (ls) {
      card.live = true;
      card.liveSince = Date.parse(ls.started_at);
      card.liveTitle = ls.title;
    } else if (e.id) {
      try {
        const v = ((await helix(env, `videos?user_id=${e.id}&type=archive&first=1`)).data || [])[0];
        if (v) card.lastEnded = Date.parse(v.created_at) + parseTwitchDuration(v.duration) * 1000;
      } catch (err) {
        console.error("videos", login, err && err.message);
      }
    }
    return card;
  }));
}

async function handleApi(request, env, url) {
  const user = await verifyInitData(request.headers.get("X-Init-Data") || "", env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(env.TELEGRAM_OWNER_ID || "").trim()) {
    return json({ error: "Открой приложение из своего бота в Telegram." }, 401);
  }
  const path = url.pathname.slice(5);
  const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
  const origin = (env.WORKER_URL || url.origin).replace(/\/$/, "");
  const streamers = await loadStreamers(env);
  const login = String(body.login || url.searchParams.get("login") || "").toLowerCase().replace(/^@/, "");

  if (path === "state") {
    try {
      await fillProfiles(env, streamers);
    } catch (e) {
      console.error("fillProfiles", e && e.message);
    }
    let cards;
    try {
      cards = await streamerCards(env, streamers);
    } catch (e) {
      cards = Object.keys(streamers).map((l) => ({
        login: l, display: streamers[l].display || l, avatar: streamers[l].avatar || "",
        enabled: !!streamers[l].enabled, settings: settingsOf(streamers[l]), live: false,
      }));
    }
    cards.sort((a, b) => (b.live - a.live) || a.display.localeCompare(b.display));
    const stats = (await env.STATE.get(`stats:${today()}`, "json")) || { runs: 0, clips: 0 };
    return json({ streamers: cards, jobs: await loadJobs(env), stats });
  }

  if (path === "jobs") {
    const stats = (await env.STATE.get(`stats:${today()}`, "json")) || { runs: 0, clips: 0 };
    return json({ jobs: await loadJobs(env), stats });
  }

  if (path === "search") {
    const q = String(url.searchParams.get("q") || "").trim();
    const fromLink = parseTwitchLogins(q)[0];
    const query = fromLink || q.replace(/^@/, "");
    if (query.length < 2) return json({ results: [] });
    const data = await helix(env, `search/channels?query=${encodeURIComponent(query)}&first=6`);
    const results = (data.data || []).map((c) => ({
      login: c.broadcaster_login, display: c.display_name, avatar: c.thumbnail_url || "",
      live: !!c.is_live, added: !!streamers[c.broadcaster_login],
    }));
    return json({ results });
  }

  if (path === "history") {
    const e = streamers[login];
    if (!e || !e.id) return json({ videos: [] });
    const processed = await env.STATE.get(`processed:${login}`);
    const data = await helix(env, `videos?user_id=${e.id}&type=archive&first=5`);
    const videos = (data.data || []).map((v) => ({
      id: v.id, title: v.title, url: v.url, created: Date.parse(v.created_at),
      seconds: parseTwitchDuration(v.duration), processed: String(v.id) === String(processed),
    }));
    return json({ videos });
  }

  if (request.method !== "POST") return json({ error: "not found" }, 404);

  if (path === "add") {
    if (!LOGIN_RE.test(login)) return json({ error: "Странный ник" }, 400);
    const data = await helix(env, `users?login=${encodeURIComponent(login)}`);
    const u = (data.data || [])[0];
    if (!u) return json({ error: "Такого канала на Twitch нет" }, 404);
    const e = streamers[u.login] || { settings: { ...DEFAULT_SETTINGS }, added: today() };
    Object.assign(e, { display: u.display_name, id: u.id, avatar: u.profile_image_url || "", enabled: true });
    streamers[u.login] = e;
    await saveStreamers(env, streamers);
    return json({ ok: true, login: u.login });
  }

  const entry = streamers[login];
  if (!entry) return json({ error: "Стримера нет в списке" }, 404);

  if (path === "update") {
    if (typeof body.enabled === "boolean") entry.enabled = body.enabled;
    if (body.settings) entry.settings = cleanSettings({ ...settingsOf(entry), ...body.settings });
    await saveStreamers(env, streamers);
    return json({ ok: true, enabled: entry.enabled, settings: settingsOf(entry) });
  }

  if (path === "remove") {
    delete streamers[login];
    await saveStreamers(env, streamers);
    return json({ ok: true });
  }

  if (path === "run") {
    if (!env.GH_DISPATCH_TOKEN || !env.GITHUB_REPO) return json({ error: "Не настроен GH_DISPATCH_TOKEN" }, 500);
    const n = Math.round(Number(body.n));
    let override;
    if (body.mode === "top") {
      if (!(n >= 1 && n <= 20)) return json({ error: "Топ: от 1 до 20 клипов" }, 400);
      override = { mode: "top", max_clips: n, layout: "original" };
    } else {
      if (!(n >= 1 && n <= MAX_CUT)) return json({ error: `Нарезка: от 1 до ${MAX_CUT} клипов` }, 400);
      override = { max_clips: n };
    }
    try {
      const job = await startJob(env, origin, login, entry, override, "app");
      await bumpStats(env, "runs");
      return json({ ok: true, job });
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }

  return json({ error: "not found" }, 404);
}
