// Cloudflare Worker: Telegram-бот управления нарезчиком (этап 1).
//
// Что делает:
//   POST /telegram  — webhook Telegram (команды и кнопки), отвечает только владельцу;
//   POST /report    — отчёт от GitHub Actions (сколько клипов отправлено), для /status;
//   POST /progress  — ход обработки от GitHub Actions (этапы, «клип 3 из 8») для мини-приложения;
//   POST /clip      — данные отправленного клипа от GitHub Actions (вкладка «Клипы», редактор);
//   POST /media     — превью клипа от GitHub Actions: видео 360p и картинка (хранятся в KV 30 дней);
//   GET  /m/<id>/<v|p>?k=… — отдаёт превью приложению (ссылка подписана, видео — с перемоткой);
//   GET  /app       — мини-приложение Telegram (страница), /api/* — его запросы;
//   GET  /          — проверка, что Worker жив.
//
// Хранилище — Cloudflare KV (binding STATE):
//   streamers           — JSON { login: { display, enabled, settings, added } }
//   stats:YYYY-MM-DD    — JSON { runs, clips }
//   twitch_token        — app access token Twitch (с TTL)
//   jobs                — JSON [id, …] последних задач, новые первыми
//   job:<id>            — JSON задачи: кто, что, этапы, статус (живёт 3 дня)
//   clips               — JSON [клип, …] последних 100 отправленных клипов, новые первыми
//   ui_lang             — язык приложения и сообщений бота: ru | en
//   media:<v|p>:<id>    — превью клипа (видео / картинка), живёт 30 дней
//
// Секреты (заливаются автоматически из GitHub Secrets при деплое):
//   TELEGRAM_BOT_TOKEN, TELEGRAM_OWNER_ID, GH_DISPATCH_TOKEN,
//   TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET
// Переменные: GITHUB_REPO (owner/repo), GITHUB_REF (ветка, обычно main).

import { APP_HTML } from "./app.js";
import { tr, UI_LANGS } from "./i18n.js";
import { aiCam, aiIdea, aiRef, aiTitles, tasteOf, tasteText } from "./ai.js";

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
const LEARN_FILE = "learn.yml";

// ссылки на ролики-образцы (не Twitch): TikTok, YouTube Shorts / видео, Instagram Reels и прочее, что умеет yt-dlp
const REF_URL_RE = /https?:\/\/(?:[a-z0-9-]+\.)*(?:tiktok\.com|youtube\.com|youtu\.be|instagram\.com|x\.com|twitter\.com|vk\.com|vkvideo\.ru|kick\.com)\/\S+/i;
const REF_MAX = 40;
const REF_VIDEO_MAX = 60 * 1024 * 1024;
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
      if (request.method === "POST" && url.pathname === "/clip") {
        return await handleClip(request, env);
      }
      if (request.method === "POST" && url.pathname === "/ref") {
        return await handleRef(request, env, url);
      }
      if (request.method === "POST" && url.pathname === "/media") {
        return await handleMediaUpload(request, env, url);
      }
      if (request.method === "GET" && url.pathname.startsWith("/m/")) {
        return await handleMedia(request, env, url);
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

export async function getLang(env) {
  const v = await env.STATE.get("ui_lang");
  return UI_LANGS.includes(v) ? v : "ru";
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

async function cancelRun(env, runId) {
  const resp = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/actions/runs/${runId}/cancel`,
    { method: "POST", headers: ghHeaders(env) },
  );
  // 409 — запуск уже закончился: отменять нечего
  if (resp.status !== 202 && resp.status !== 409) throw new Error(`GitHub ответил ${resp.status}`);
}

// Запуск задачи, которая ещё не прислала свой номер (стоит в очереди): тот же стример,
// создан сразу после задачи и ещё не закончился.
export function findRunFor(job, runs) {
  const from = (job.created || 0) - 15000;
  const cand = runs
    .filter((r) => r.status !== "completed")
    .filter((r) => String(r.display_title || "").endsWith(`: ${job.login}`))
    .filter((r) => Date.parse(r.created_at) >= from)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  return cand[0] || null;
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

function listText(streamers, t = tr("ru")) {
  const n = Object.keys(streamers).length;
  if (!n) return t("list_empty");
  const on = Object.values(streamers).filter((s) => s.enabled).length;
  return t("list_head", on, n);
}

export function settingsText(login, entry, t = tr("ru")) {
  return t("settings_text", (entry && entry.display) || login, !!(entry && entry.enabled), settingsOf(entry));
}

export function settingsKeyboard(login, entry, t = tr("ru")) {
  const s = settingsOf(entry);
  const b = (text, field, op) => ({ text, callback_data: `s|${login}|${field}|${op}` });
  return {
    inline_keyboard: [
      [b(t("kb_min", "−5"), "min_len", "-5"), b(t("kb_min_v", s.min_len), "noop", "0"), b(t("kb_min", "+5"), "min_len", "+5")],
      [b(t("kb_max", "−5"), "max_len", "-5"), b(t("kb_max_v", s.max_len), "noop", "0"), b(t("kb_max", "+5"), "max_len", "+5")],
      [b(t("kb_clips", "−1"), "max_clips", "-1"), b(t("kb_clips_v", s.max_clips), "noop", "0"), b(t("kb_clips", "+1"), "max_clips", "+1")],
      [b(t("kb_lang", s.lang), "lang", "next")],
      [
        { text: t("kb_run"), callback_data: `r|${login}` },
        { text: t("kb_delete"), callback_data: `d|${login}` },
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
  const t = tr(await getLang(env));
  const text = (msg.text || msg.caption || "").trim();
  const [rawCmd, ...args] = text.split(/\s+/);
  const cmd = rawCmd.startsWith("/") ? rawCmd.split("@")[0].toLowerCase() : "";
  const argLogin = args[0] ? (parseTwitchLogins(args[0])[0] || args[0].replace(/^@/, "").toLowerCase()) : "";

  if (cmd === "/start" || cmd === "/help" || cmd === "/app") {
    return send(env, chatId, cmd === "/app" ? t("app_intro") : t("help"), {
      reply_markup: { inline_keyboard: [[{ text: t("open_app"), web_app: { url: `${origin}/app` } }]] },
    });
  }

  if (cmd === "/list") {
    const streamers = await loadStreamers(env);
    return send(env, chatId, listText(streamers, t), { reply_markup: listKeyboard(streamers) });
  }

  if (cmd === "/settings") {
    const streamers = await loadStreamers(env);
    if (!argLogin) {
      return send(env, chatId, t("settings_usage"));
    }
    if (!streamers[argLogin]) return send(env, chatId, t("not_in_list", argLogin));
    return send(env, chatId, settingsText(argLogin, streamers[argLogin], t), {
      reply_markup: settingsKeyboard(argLogin, streamers[argLogin], t),
    });
  }

  if (cmd === "/run") {
    const n = args[1] ? Math.round(Number(args[1])) : null;
    if (n !== null && !(n >= 1 && n <= MAX_CUT)) {
      return send(env, chatId, t("run_range", MAX_CUT));
    }
    return runCommand(env, origin, chatId, argLogin, n ? { max_clips: n } : null);
  }

  // /top5 ник — N самых просматриваемых клипов зрителей за последний стрим, горизонтально, из записи.
  const top = cmd.match(/^\/top(\d{1,2})$/);
  if (top) {
    const n = Number(top[1]);
    if (n < 1 || n > 20) return send(env, chatId, t("top_range"));
    return runCommand(env, origin, chatId, argLogin, { mode: "top", max_clips: n, layout: "original" });
  }

  if (cmd === "/status") return statusCommand(env, chatId, t);

  if (cmd === "/example") return send(env, chatId, t("example"));

  const logins = parseTwitchLogins(text);
  if (logins.length) return addStreamers(env, chatId, logins, t);

  // ролик-образец: видео файлом или ссылка на TikTok / Shorts / Reels — ИИ учится монтировать «как тут»
  const vid = msg.video || (msg.document && /^video\//.test(msg.document.mime_type || "") ? msg.document : null) || msg.animation;
  const refUrl = (text.match(REF_URL_RE) || [])[0];
  if (vid || refUrl) {
    if (vid && vid.file_size > 20 * 1024 * 1024) return send(env, chatId, t("ref_big"));
    try {
      const r = await startLearn(env, origin, vid ? { file_id: vid.file_id } : { url: refUrl });
      return send(env, chatId, t("ref_started", r.count));
    } catch (e) {
      return send(env, chatId, `${t("ref_fail")}: ${escapeHtml(e.message)}`);
    }
  }

  if (cmd) return send(env, chatId, t("unknown_cmd") + t("help"));
  return send(env, chatId, t("fallback"));
}

// ---------------------------------------------------------------------------
// Обучение на образцах

async function loadRefs(env) {
  return (await env.STATE.get("refs", "json")) || [];
}
async function loadRules(env) {
  return (await env.STATE.get("rules")) || "";
}
// что подмешать в идею ИИ: вкус из образцов + правила владельца
async function tasteFor(env) {
  const [refs, rules] = await Promise.all([loadRefs(env), loadRules(env)]);
  return tasteText(tasteOf(refs), rules);
}

// запустить разбор образца в GitHub Actions (там yt-dlp скачает ролик и пришлёт его сюда, в /ref)
export async function startLearn(env, origin, src) {
  if (!env.GEMINI_API_KEY) throw new Error(tr(await getLang(env))("api_no_ai"));
  if (!env.GH_DISPATCH_TOKEN || !env.GITHUB_REPO) throw new Error(tr(await getLang(env))("api_no_token"));
  const id = "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const refs = await loadRefs(env);
  if (src.url && refs.some((r) => r.url === src.url && r.status !== "error")) throw new Error(tr(await getLang(env))("ref_dup"));
  // повтор неудачного: старая запись уходит, новая встаёт наверх
  const old = refs.findIndex((r) => r.status === "error" && ((src.url && r.url === src.url) || (src.file_id && r.file_id === src.file_id)));
  if (old >= 0) refs.splice(old, 1);
  const resp = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${LEARN_FILE}/dispatches`, {
    method: "POST",
    headers: { ...ghHeaders(env), "content-type": "application/json" },
    body: JSON.stringify({ ref: env.GITHUB_REF || "main", inputs: { ref: JSON.stringify({ id, ...src }), report_url: `${origin}/report` } }),
  });
  if (resp.status !== 204) throw new Error(`GitHub ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  refs.unshift({ id, url: src.url || "", file_id: src.file_id || "", kind: src.url ? "link" : "video", at: Date.now(), status: "wait" });
  await env.STATE.put("refs", JSON.stringify(refs.slice(0, REF_MAX)));
  return { id, count: refs.filter((r) => r.status === "ok").length };
}

// Actions прислали ролик-образец (или ошибку скачивания) → ИИ разбирает → запоминаем → пишем владельцу
async function handleRef(request, env, url) {
  const expected = await sha256hex(`report:${env.TELEGRAM_BOT_TOKEN}`);
  if (request.headers.get("X-Report-Secret") !== expected) return new Response("forbidden", { status: 403 });
  const id = url.searchParams.get("id") || "";
  const lang = await getLang(env);
  const t = tr(lang);
  const finish = async (patch) => {
    const refs = await loadRefs(env);
    const i = refs.findIndex((r) => r.id === id);
    if (i < 0) return null;
    Object.assign(refs[i], patch);
    await env.STATE.put("refs", JSON.stringify(refs));
    return refs;
  };
  const err = url.searchParams.get("error");
  if (err) {
    await finish({ status: "error", error: err.slice(0, 200) });
    await send(env, env.TELEGRAM_OWNER_ID, `${t("ref_fail")}: ${escapeHtml(err.slice(0, 200))}`);
    return Response.json({ ok: true });
  }
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > REF_VIDEO_MAX) return new Response("too big", { status: 413 });
  let a;
  try {
    a = await aiRef(env, body, lang);
  } catch (e) {
    const msg = aiError(e, t);
    await finish({ status: "error", error: msg });
    await send(env, env.TELEGRAM_OWNER_ID, `${t("ref_fail")}: ${escapeHtml(msg)}`);
    return Response.json({ ok: false, error: msg });
  }
  const refs = await finish({ status: "ok", a });
  const n = (refs || []).filter((r) => r.status === "ok").length;
  await send(env, env.TELEGRAM_OWNER_ID, t("ref_done", escapeHtml(a.summary), refLine(a, t), n), {
    reply_markup: { inline_keyboard: [[{ text: t("open_app"), web_app: { url: `${(env.WORKER_URL || url.origin).replace(/\/$/, "")}/app` } }]] },
  });
  return Response.json({ ok: true, a });
}

// ошибка Gemini → понятный текст
function aiError(e, t) {
  if (e && e.busy) return t("api_ai_busy");
  if (e && (e.status === 429 || /quota|rate|exhausted/i.test(e.message || ""))) return t("api_ai_limit");
  return `${t("api_ai_fail")}: ${String((e && e.message) || e).slice(0, 200)}`;
}

function refLine(a, t) {
  const parts = [t("ref_layout_" + a.layout) || a.layout];
  if (a.length) parts.push(`${a.length} ${t("sec_short")}`);
  if (a.hook) parts.push(`«${escapeHtml(a.hook)}»`);
  if (a.subtitles) parts.push(t("ref_subs"));
  return parts.join(" · ");
}

async function addStreamers(env, chatId, logins, t = tr("ru")) {
  const streamers = await loadStreamers(env);
  const lines = [];
  for (const raw of logins) {
    if (!LOGIN_RE.test(raw)) {
      lines.push(t("add_bad", raw));
      continue;
    }
    const info = await twitchLookup(env, raw);
    if (info === null) {
      lines.push(t("add_missing", raw));
      continue;
    }
    const login = info ? info.login : raw;
    const display = info ? info.display : raw;
    if (streamers[login]) {
      streamers[login].enabled = true;
      lines.push(t("add_exists", display));
    } else {
      streamers[login] = { display, enabled: true, settings: { ...DEFAULT_SETTINGS }, added: today() };
      if (info && info.id) streamers[login].id = info.id;
      lines.push(t("add_ok", display));
    }
  }
  await saveStreamers(env, streamers);
  lines.push("", t("add_tail", logins[0]));
  return send(env, chatId, lines.join("\n"));
}

async function runCommand(env, origin, chatId, login, override = null) {
  const t = tr(await getLang(env));
  if (!env.GH_DISPATCH_TOKEN || !env.GITHUB_REPO) return send(env, chatId, t("no_dispatch"));
  const streamers = await loadStreamers(env);
  let targets;
  if (login) {
    if (!LOGIN_RE.test(login)) return send(env, chatId, t("bad_login"));
    targets = [login];
  } else {
    targets = Object.keys(streamers).filter((l) => streamers[l].enabled);
    if (!targets.length) return send(env, chatId, t("no_enabled"));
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
    const what = !override ? "" : override.mode === "top" ? t("what_top", override.max_clips) : t("what_run", override.max_clips);
    lines.push(t("started", what, ok.map(escapeHtml).join(", ")));
    lines.push(t("started_tail"));
  }
  if (failed.length) lines.push(t("start_failed") + failed.map(escapeHtml).join("\n"));
  return send(env, chatId, lines.join("\n"));
}

async function statusCommand(env, chatId, t = tr("ru")) {
  const stats = (await env.STATE.get(`stats:${today()}`, "json")) || { runs: 0, clips: 0 };
  const lines = [t("status_head", today()), t("status_counts", stats.runs || 0, stats.clips || 0), ""];
  try {
    const runs = await listRuns(env);
    const active = runs.filter((r) => r.status !== "completed");
    const done = runs.filter((r) => r.status === "completed").slice(0, 5);
    const icon = { success: "✅", failure: "❌", cancelled: "⏹", skipped: "⏭" };
    lines.push(active.length ? t("status_active") : t("status_idle"));
    for (const r of active) {
      lines.push(`⏳ ${escapeHtml(r.display_title)} — ${r.status === "queued" ? t("status_queued") : t("status_running")}`);
    }
    if (done.length) {
      lines.push("", t("status_recent"));
      for (const r of done) {
        lines.push(`${icon[r.conclusion] || "•"} <a href="${r.html_url}">${escapeHtml(r.display_title)}</a>`);
      }
    }
  } catch (e) {
    lines.push(t("status_gh_fail", e.message));
  }
  lines.push("", t("status_limits"));
  return send(env, chatId, lines.join("\n"));
}

async function handleCallback(env, origin, cq) {
  const [kind, login, field, op] = String(cq.data || "").split("|");
  const chatId = cq.message && cq.message.chat.id;
  const messageId = cq.message && cq.message.message_id;
  const streamers = await loadStreamers(env);
  const entry = streamers[login];
  const t = tr(await getLang(env));
  let toast = "";

  if (kind === "t") {
    if (entry) {
      entry.enabled = !entry.enabled;
      await saveStreamers(env, streamers);
      toast = entry.enabled ? t("toast_on") : t("toast_off");
    }
    await tg(env, "editMessageText", {
      chat_id: chatId, message_id: messageId, text: listText(streamers, t),
      parse_mode: "HTML", reply_markup: listKeyboard(streamers),
    });
  } else if (kind === "o") {
    if (entry) {
      await send(env, chatId, settingsText(login, entry, t), { reply_markup: settingsKeyboard(login, entry, t) });
    } else toast = t("toast_gone");
  } else if (kind === "s") {
    if (!entry) toast = t("toast_gone");
    else if (field !== "noop") {
      entry.settings = applySetting(entry.settings, field, op);
      await saveStreamers(env, streamers);
      await tg(env, "editMessageText", {
        chat_id: chatId, message_id: messageId, text: settingsText(login, entry, t),
        parse_mode: "HTML", reply_markup: settingsKeyboard(login, entry, t),
      });
      toast = t("toast_saved");
    }
  } else if (kind === "r") {
    await tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text: t("toast_starting") });
    await runCommand(env, origin, chatId, login);
    return;
  } else if (kind === "d") {
    if (entry) {
      delete streamers[login];
      await saveStreamers(env, streamers);
      await tg(env, "editMessageText", {
        chat_id: chatId, message_id: messageId,
        text: t("deleted", entry.display || login, login),
        parse_mode: "HTML",
      });
    }
    toast = t("toast_deleted");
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
      await send(env, env.TELEGRAM_OWNER_ID, tr(await getLang(env))("auto_started", entry.display || login, AUTO_OVERRIDE.max_clips));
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

// Запускает GitHub Actions и заводит задачу.
// override: {mode:"top", max_clips:N} | {max_clips:N} | AUTO_OVERRIDE | {mode:"build", build:{…}}.
export async function startJob(env, origin, login, entry, override, trigger) {
  const id = newJobId();
  const settings = { ...settingsOf(entry), ...(override || {}), job_id: id, ui_lang: await getLang(env) };
  await dispatchRun(env, origin, login, settings);
  const mode = override && (override.mode === "top" || override.mode === "build") ? override.mode : "run";
  const job = {
    id, login, display: (entry && entry.display) || login, avatar: (entry && entry.avatar) || "",
    mode, n: mode === "build" ? 1 : settings.max_clips, raw: mode === "run", trigger,
    status: "queued", steps: [], created: Date.now(), updated: Date.now(),
  };
  if (mode === "build") {
    job.clip = override.build.id;
    job.format = override.build.format;
  }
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
  const runId = /^\d{1,15}$/.test(String(body.run_id || "")) ? String(body.run_id) : "";
  if (job.status === "cancelled") {
    // отменили, пока запуск ещё не начался: останавливаем его, как только он о себе сообщил
    if (runId && !job.run_id) {
      job.run_id = runId;
      await env.STATE.put(`job:${id}`, JSON.stringify(job), { expirationTtl: JOB_TTL });
      await cancelRun(env, runId).catch(() => {});
    }
    return new Response("cancelled");
  }
  if (runId) job.run_id = runId;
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

// Вырезанные паузы для сборки: [[от, до], …] во времени записи, внутри [start, end],
// по порядку и без наложений; слишком короткие отбрасываются.
export function cleanSkips(raw, start, end) {
  const out = [];
  for (const x of Array.isArray(raw) ? raw.slice(0, 40) : []) {
    if (!Array.isArray(x)) continue;
    const a = Math.round(Math.max(start, Number(x[0])) * 100) / 100, b = Math.round(Math.min(end, Number(x[1])) * 100) / 100;
    if (!(b - a >= 0.3)) continue;
    out.push([a, b]);
  }
  out.sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]); else merged.push(p);
  }
  return merged.slice(0, 30);
}

// ---------------------------------------------------------------------------
// Клипы: что бот прислал (сырые фрагменты) — для вкладки «Клипы» и редактора.
// Всё в одном ключе KV «clips» (одна запись на клип), последние 100 за 30 дней.

const MAX_STORED_CLIPS = 100;
const CLIP_DAYS = 30;
const CLIP_ID_RE = /^[a-z0-9]{6,24}$/;
const FORMATS = ["wide", "crop", "blur", "split"];
const PLATE_BG = ["white", "black", "purple", "yellow", "red", "none"];
const PLATE_COLORS = ["white", "black", "yellow", "purple", "red"];

const str = (v, max) => String(v ?? "").slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pair = (v) => (Array.isArray(v) && v.length === 2 ? [num(v[0]), num(v[1])] : [0, 0]);

export function cleanClip(b) {
  return {
    id: String(b.id),
    login: LOGIN_RE.test(String(b.login || "")) ? b.login : "",
    display: str(b.display, 40),
    kind: ["auto", "cut", "top"].includes(b.kind) ? b.kind : "cut",
    video_id: /^\d{1,20}$/.test(String(b.video_id || "")) ? String(b.video_id) : "",
    vod: !!b.vod,
    n: Math.round(num(b.n)),
    win: pair(b.win),
    sel: pair(b.sel),
    src: pair(b.src).map(Math.round),
    quote: str(b.quote, 200),
    why: str(b.why, 120),
    score: Math.round(num(b.score) * 10) / 10,
    stream_title: str(b.stream_title, 100),
    title: str(b.title, 100),
    views: Math.round(num(b.views)),
    url: /^https:\/\/(clips|www)\.twitch\.tv\//.test(String(b.url || "")) ? str(b.url, 200) : "",
    msg: Math.round(num(b.msg)) || null,
    thumb: str(b.thumb, 200),
    pv: !!b.pv,
    pp: !!b.pp,
    pw: !!b.pw,
    pv_off: Math.max(0, num(b.pv_off)),
    cam: Array.isArray(b.cam) && b.cam.length === 4 ? b.cam.map((v) => Math.round(Math.max(0, Math.min(1, num(v))) * 10000) / 10000) : null,
    track: Array.isArray(b.track) ? b.track.slice(0, 300).map(pair).map(([t, x]) => [t, Math.max(0, Math.min(1, x))]) : [],
    created: Date.now(),
  };
}

// форма плашки (как в plate.py): поля по бокам и сверху-снизу, закругление, межстрочный интервал
const PLATE_SHAPE = { px: [0.2, 3, 0.6], py: [0.05, 1.5, 0.34], rad: [0, 1, 0.38], lh: [0.8, 2.2, 1.22] };

// «Вебка + экран»: r — доля высоты под вебку, cam / game — [x, y, ширина] области в долях кадра
export function cleanSplit(sp) {
  if (!sp || typeof sp !== "object") return null;
  const box = (v) => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((t) => Number.isFinite(Number(t)))
    ? v.slice(0, 3).map((t, i) => Math.round(Math.max(i === 2 ? 0.02 : 0, Math.min(1, Number(t))) * 10000) / 10000) : null);
  const cam = box(sp.cam), game = box(sp.game);
  if (!cam || !game) return null;
  return { r: Math.round(Math.max(0.2, Math.min(0.7, num(sp.r ?? 0.4))) * 1000) / 1000, cam, game };
}

export function cleanStyle(st) {
  const s = st || {};
  const nw = Number.isFinite(Number(s.weight)) ? Number(s.weight) : 700;
  const w = [500, 700, 900].reduce((a, b) => (Math.abs(b - nw) < Math.abs(a - nw) ? b : a));
  return {
    bg: PLATE_BG.includes(s.bg) ? s.bg : "white",
    opacity: Math.max(0, Math.min(100, Math.round(num(s.opacity ?? 100)))),
    color: PLATE_COLORS.includes(s.color) ? s.color : "black",
    weight: w,
    outline: Math.max(0, Math.min(2, Math.round(num(s.outline)))),
    font: ["tiktok", "montserrat"].includes(s.font) ? s.font : "tiktok",
    pos: ["top", "middle", "bottom"].includes(s.pos) ? s.pos : "top",
    y: Number.isFinite(Number(s.y)) && s.y !== null && s.y !== "" ? Math.max(0.05, Math.min(0.95, Number(s.y))) : null,
    ...Object.fromEntries(Object.entries(PLATE_SHAPE).map(([k, [lo, hi, d]]) => {
      const v = s[k] === undefined || s[k] === null || s[k] === "" ? d : Number(s[k]);
      return [k, Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v)) * 1000) / 1000 : d];
    })),
  };
}

// Превью клипа: ссылка подписана токеном бота — тег <video> не умеет слать заголовки.
export async function mediaSig(env, id, kind) {
  return (await sha256hex(`media:${env.TELEGRAM_BOT_TOKEN}:${id}:${kind}`)).slice(0, 32);
}

async function withMediaUrls(env, clips) {
  return Promise.all(clips.map(async (c) => ({
    ...c,
    mv: c.pv ? `/m/${c.id}/v?k=${await mediaSig(env, c.id, "v")}` : "",
    mp: c.pp ? `/m/${c.id}/p?k=${await mediaSig(env, c.id, "p")}` : "",
  })));
}

const MEDIA_MAX = 20 * 1024 * 1024;

async function handleMediaUpload(request, env, url) {
  const expected = await sha256hex(`report:${env.TELEGRAM_BOT_TOKEN}`);
  if (request.headers.get("X-Report-Secret") !== expected) return new Response("forbidden", { status: 403 });
  const id = url.searchParams.get("id") || "";
  const kind = url.searchParams.get("kind");
  if (!CLIP_ID_RE.test(id) || !["v", "p", "w"].includes(kind)) return new Response("bad media", { status: 400 });
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > (kind === "w" ? 256 * 1024 : MEDIA_MAX)) return new Response("too big", { status: 413 });
  await env.STATE.put(`media:${kind}:${id}`, body, { expirationTtl: CLIP_DAYS * 86400 });
  return new Response("ok");
}

async function handleMedia(request, env, url) {
  const [, , id, kind] = url.pathname.split("/");
  if (!CLIP_ID_RE.test(id || "") || !["v", "p"].includes(kind)) return new Response("not found", { status: 404 });
  if (url.searchParams.get("k") !== (await mediaSig(env, id, kind))) return new Response("forbidden", { status: 403 });
  const buf = await env.STATE.get(`media:${kind}:${id}`, "arrayBuffer");
  if (!buf) return new Response("not found", { status: 404 });
  const type = kind === "v" ? "video/mp4" : "image/jpeg";
  const base = { "content-type": type, "accept-ranges": "bytes", "cache-control": "private, max-age=86400" };
  const size = buf.byteLength;
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") || "");
  if (m && (m[1] || m[2])) {
    let start, end;
    if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
    else { start = Math.max(0, size - Number(m[2])); end = size - 1; }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${size}` } });
    }
    return new Response(buf.slice(start, end + 1), {
      status: 206, headers: { ...base, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
    });
  }
  return new Response(buf, { headers: { ...base, "content-length": String(size) } });
}

async function loadClips(env) {
  const cutoff = Date.now() - CLIP_DAYS * 86400 * 1000;
  return ((await env.STATE.get("clips", "json")) || []).filter((c) => c.created > cutoff);
}

async function handleClip(request, env) {
  const expected = await sha256hex(`report:${env.TELEGRAM_BOT_TOKEN}`);
  if (request.headers.get("X-Report-Secret") !== expected) {
    return new Response("forbidden", { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  if (!CLIP_ID_RE.test(String(body.id || ""))) return new Response("bad clip", { status: 400 });
  const clips = await loadClips(env);
  const i = clips.findIndex((c) => c.id === body.id);
  if (body.built) {
    if (i < 0) return new Response("ok");
    const b = body.built;
    clips[i].built = {
      format: FORMATS.includes(b.format) ? b.format : "crop", text: str(b.text, 70),
      start: num(b.start), end: num(b.end), at: Date.now(), msg: Math.round(num(b.msg)) || null, thumb: str(b.thumb, 200),
    };
  } else {
    const rec = cleanClip(body);
    if (i >= 0) clips[i] = { ...clips[i], ...rec, built: clips[i].built };
    else clips.unshift(rec);
  }
  await env.STATE.put("clips", JSON.stringify(clips.slice(0, MAX_STORED_CLIPS)));
  return new Response("ok");
}

async function thumbResponse(env, fileId) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://thumb.cache/${encodeURIComponent(fileId)}`);
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return hit;
  }
  const f = await tg(env, "getFile", { file_id: fileId });
  if (!f.ok || !f.result || !f.result.file_path) return null;
  const img = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${f.result.file_path}`);
  if (!img.ok) return null;
  const resp = new Response(await img.arrayBuffer(), {
    headers: { "content-type": img.headers.get("content-type") || "image/jpeg", "cache-control": "private, max-age=86400" },
  });
  if (cache) await cache.put(key, resp.clone()).catch(() => {});
  return resp;
}

// Кнопка команд для владельца — на языке приложения.
async function setCommands(env, lang) {
  const t = tr(lang);
  await tg(env, "setMyCommands", {
    commands: t("commands").map(([command, description]) => ({ command, description })),
    scope: { type: "chat", chat_id: Number(env.TELEGRAM_OWNER_ID) || env.TELEGRAM_OWNER_ID },
  });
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

// Долгий ответ: сразу 200, пробелы раз в 3 с, пока work() не вернёт объект; ошибки — в поле error.
export function keepAlive(work, everyMs = 3000) {
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter();
  const enc = new TextEncoder();
  w.write(enc.encode(" ")).catch(() => {});
  const timer = setInterval(() => { w.write(enc.encode(" ")).catch(() => {}); }, everyMs);
  (async () => {
    let out;
    try {
      out = await work();
    } catch (e) {
      out = { error: String((e && e.message) || e).slice(0, 200) };
    }
    clearInterval(timer);
    await w.write(enc.encode(JSON.stringify(out))).catch(() => {});
    await w.close().catch(() => {});
  })();
  return new Response(readable, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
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
  const lang = await getLang(env);
  const t = tr(lang);
  const user = await verifyInitData(request.headers.get("X-Init-Data") || "", env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(env.TELEGRAM_OWNER_ID || "").trim()) {
    return json({ error: t("api_auth") }, 401);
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
    return json({ streamers: cards, jobs: await loadJobs(env), stats, lang, ai: !!env.GEMINI_API_KEY, taste: tasteOf(await loadRefs(env)) });
  }

  if (path === "clips") {
    return json({ clips: await withMediaUrls(env, await loadClips(env)) });
  }

  if (path === "thumb") {
    const c = (await loadClips(env)).find((x) => x.id === url.searchParams.get("id"));
    const fileId = c && (url.searchParams.get("built") && c.built && c.built.thumb ? c.built.thumb : c.thumb);
    const resp = fileId && (await thumbResponse(env, fileId));
    return resp || json({ error: t("api_no_thumb") }, 404);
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

  if (path === "lang") {
    const next = UI_LANGS.includes(body.lang) ? body.lang : "ru";
    await env.STATE.put("ui_lang", next);
    await setCommands(env, next).catch(() => {});
    return json({ ok: true, lang: next });
  }

  if (path === "clip-remove") {
    // один клип (id) или сразу несколько (ids) — для чистки списка
    const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).map(String).filter((x) => CLIP_ID_RE.test(x)).slice(0, MAX_STORED_CLIPS);
    const clips = await loadClips(env);
    const left = clips.filter((c) => !ids.includes(c.id));
    if (left.length !== clips.length) await env.STATE.put("clips", JSON.stringify(left));
    await Promise.all(ids.flatMap((x) => ["v", "p", "w"].map((k) => env.STATE.delete(`media:${k}:${x}`))));
    return json({ ok: true, removed: clips.length - left.length });
  }

  // Отмена задачи из вкладки «Сейчас»: останавливаем запуск в GitHub и помечаем задачу
  if (path === "job-cancel") {
    const id = String(body.id || "");
    if (!/^[a-z0-9]{6,20}$/.test(id)) return json({ error: t("api_no_job") }, 404);
    const job = await env.STATE.get(`job:${id}`, "json");
    if (!job) return json({ error: t("api_no_job") }, 404);
    if (job.status !== "queued" && job.status !== "running") return json({ ok: true, job });
    let runId = job.run_id;
    if (!runId) {
      const run = findRunFor(job, await listRuns(env).catch(() => []));
      if (run) runId = String(run.id);
    }
    if (runId) {
      try {
        await cancelRun(env, runId);
      } catch (e) {
        return json({ error: t("api_cancel_fail", e.message) }, 502);
      }
      job.run_id = runId;
    }
    job.status = "cancelled";
    for (const st of job.steps || []) if (st.state === "active" || st.state === "wait") st.state = "wait";
    job.updated = Date.now();
    await env.STATE.put(`job:${id}`, JSON.stringify(job), { expirationTtl: JOB_TTL });
    return json({ ok: true, job });
  }

  // ИИ смотрит превью и предлагает монтаж; ответ запоминается в клипе (повторно — только с refresh)
  if (path === "ai") {
    if (!env.GEMINI_API_KEY) return json({ error: t("api_no_ai") }, 400);
    const c = (await loadClips(env)).find((x) => x.id === String(body.id));
    if (!c) return json({ error: t("api_no_clip") }, 404);
    if (c.ai && !body.refresh) return json({ ok: true, ai: c.ai });
    const s = streamers[c.login] && streamers[c.login].settings;
    // Gemini думает до минуты и дольше, а телефон рвёт запрос без ответа примерно через 60 с.
    // Поэтому ответ начинается сразу и каждые 3 с получает пробел (JSON их пропускает), а в конце — сам результат.
    return keepAlive(async () => {
      const video = c.pv ? await env.STATE.get(`media:v:${c.id}`, "arrayBuffer") : null;
      const off = video ? c.pv_off || 0 : 0;
      const duration = Math.max(3, c.win[1] - c.win[0] - off);
      let idea;
      try {
        // речь фрагмента (секунды от его начала) → секунды превью
        const w = c.pw ? await env.STATE.get(`media:w:${c.id}`, "json") : null;
        const words = Array.isArray(w) ? w.map(([a, b, x]) => [a - off, b - off, String(x)]).filter((x) => x[0] >= 0) : null;
        idea = await aiIdea(env, c, { video, duration, titleLang: (s && s.lang) || "en", uiLang: lang, taste: await tasteFor(env), words });
      } catch (e) {
        console.error("ai", e && e.message);
        return { error: aiError(e, t) };
      }
      // время из ИИ (от начала превью) → время записи стрима
      // секунды превью → секунды записи; всегда внутри сырого фрагмента
      const at = (x) => Math.round(Math.max(c.win[0], Math.min(c.win[1], c.win[0] + off + x)) * 100) / 100;
      const ai = { ...idea, start: at(idea.start), end: at(idea.end), skips: (idea.skips || []).map(([a, b]) => [at(a), at(b)]), at: Date.now() };
      const fresh = await loadClips(env);
      const i = fresh.findIndex((x) => x.id === c.id);
      if (i >= 0) {
        fresh[i].ai = ai;
        await env.STATE.put("clips", JSON.stringify(fresh));
      }
      return { ok: true, ai };
    });
  }

  // ✨ у поля «Текст»: 3 варианта текста по выбранному куску (start/end — время записи стрима)
  if (path === "ai-titles") {
    if (!env.GEMINI_API_KEY) return json({ error: t("api_no_ai") }, 400);
    const c = (await loadClips(env)).find((x) => x.id === String(body.id));
    if (!c) return json({ error: t("api_no_clip") }, 404);
    const s = streamers[c.login] && streamers[c.login].settings;
    return keepAlive(async () => {
      const video = c.pv ? await env.STATE.get(`media:v:${c.id}`, "arrayBuffer") : null;
      const off = video ? c.pv_off || 0 : 0;
      const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
      const a = Math.max(c.win[0], Math.min(c.win[1], num(body.start, c.sel[0])));
      const b = Math.max(a + 1, Math.min(c.win[1], num(body.end, c.sel[1])));
      try {
        const w = c.pw ? await env.STATE.get(`media:w:${c.id}`, "json") : null;
        const words = Array.isArray(w) ? w.map(([x, y, z]) => [x - off, y - off, String(z)]) : null;
        const titles = await aiTitles(env, c, {
          video, from: Math.max(0, a - c.win[0] - off), to: Math.max(1, b - c.win[0] - off),
          titleLang: (s && s.lang) || "en", taste: await tasteFor(env), words, current: String(body.current || "").slice(0, 70),
        });
        if (!titles.length) return { error: t("api_ai_fail") };
        return { ok: true, titles };
      } catch (e) {
        console.error("ai-titles", e && e.message);
        return { error: aiError(e, t) };
      }
    });
  }

  // обучение: образцы, «вкус», правила
  if (path === "learn") {
    if (request.method === "POST") {
      if (typeof body.rules === "string") await env.STATE.put("rules", body.rules.replace(/\s+/g, " ").trim().slice(0, 600));
      if (body.retry) {
        const r = (await loadRefs(env)).find((x) => x.id === String(body.retry));
        if (!r || (!r.url && !r.file_id)) return json({ error: t("ref_fail") }, 400);
        try { await startLearn(env, origin, r.url ? { url: r.url } : { file_id: r.file_id }); } catch (e) { return json({ error: e.message }, 400); }
      }
      if (body.remove) await env.STATE.put("refs", JSON.stringify((await loadRefs(env)).filter((r) => r.id !== String(body.remove))));
      if (body.url) {
        const u = (String(body.url).match(REF_URL_RE) || [])[0];
        if (!u) return json({ error: t("ref_bad_url") }, 400);
        try { await startLearn(env, origin, { url: u }); } catch (e) { return json({ error: e.message }, 400); }
      }
    }
    const refs = await loadRefs(env);
    return json({ ok: true, refs, rules: await loadRules(env), taste: tasteOf(refs) });
  }

  // где вебка: ИИ смотрит кадр клипа; ответ (и «вебки нет») запоминается в клипе
  if (path === "cam") {
    if (!env.GEMINI_API_KEY) return json({ error: t("api_no_ai") }, 400);
    const c = (await loadClips(env)).find((x) => x.id === String(body.id));
    if (!c) return json({ error: t("api_no_clip") }, 404);
    // приложение подтянуло рамку ИИ к краям вебки на кадре — сохраняем уточнённую
    if (Array.isArray(body.set)) {
      const v = body.set.map(Number);
      if (v.length !== 4 || v.some((n) => !(n >= 0 && n <= 1)) || v[2] < 0.03 || v[3] < 0.03) return json({ error: "bad box" }, 400);
      const fresh = await loadClips(env);
      const i = fresh.findIndex((x) => x.id === c.id);
      const cam = v.map((n) => Math.round(n * 10000) / 10000);
      if (i >= 0) { fresh[i].cam = cam; fresh[i].cam_ai = cam; await env.STATE.put("clips", JSON.stringify(fresh)); }
      return json({ ok: true, cam });
    }
    if (c.cam_ai !== undefined && !body.refresh) return json({ ok: true, cam: c.cam_ai });
    return keepAlive(async () => {
      const jpeg = c.pp ? await env.STATE.get(`media:p:${c.id}`, "arrayBuffer") : null;
      if (!jpeg) return { error: t("api_cam_noframe") };
      let cam;
      try {
        cam = await aiCam(env, jpeg);
      } catch (e) {
        console.error("cam", e && e.message);
        return { error: aiError(e, t) };
      }
      const fresh = await loadClips(env);
      const i = fresh.findIndex((x) => x.id === c.id);
      if (i >= 0) {
        fresh[i].cam_ai = cam;
        if (cam) fresh[i].cam = cam;
        await env.STATE.put("clips", JSON.stringify(fresh));
      }
      return { ok: true, cam };
    });
  }

  if (path === "build") {
    if (!env.GH_DISPATCH_TOKEN || !env.GITHUB_REPO) return json({ error: t("api_no_token") }, 500);
    const c = (await loadClips(env)).find((x) => x.id === String(body.id));
    if (!c) return json({ error: t("api_no_clip") }, 404);
    if (!c.vod || !c.video_id) return json({ error: t("api_no_vod") }, 400);
    const r2 = (v) => Math.round(Number(v) * 100) / 100;
    const start = r2(body.start), end = r2(body.end);
    if (!(start >= c.win[0] - 0.05 && end <= c.win[1] + 0.05 && end - start >= 3 && end - start <= 240)) {
      return json({ error: t("api_bad_range") }, 400);
    }
    const skips = cleanSkips(body.skips, start, end);
    if (end - start - skips.reduce((t, [a, b]) => t + b - a, 0) < 3) return json({ error: t("api_bad_range") }, 400);
    const frame = body.frame === "auto" ? "auto" : Math.max(0, Math.min(1, num(body.frame ?? 0.5)));
    const build = {
      id: c.id, video_id: c.video_id, start, end, skips,
      format: FORMATS.includes(body.format) ? body.format : "crop", frame,
      zoom: Math.round(Math.max(0.5, Math.min(3, num(body.zoom ?? 1.35))) * 100) / 100,
      split: cleanSplit(body.split), cam: c.cam || null,
      bx: Math.round(Math.max(0, Math.min(1, num(body.bx ?? 0.5))) * 1000) / 1000,
      bauto: body.bauto === true,  // размытие: человек посередине на каждом плане
      text: String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 70), style: cleanStyle(body.style),
      display: c.display, msg: c.msg,
    };
    try {
      const entry = streamers[c.login] || { display: c.display };
      const job = await startJob(env, origin, c.login || login, entry, { mode: "build", build }, "app");
      return json({ ok: true, job });
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }

  if (path === "add") {
    if (!LOGIN_RE.test(login)) return json({ error: t("api_bad_login") }, 400);
    const data = await helix(env, `users?login=${encodeURIComponent(login)}`);
    const u = (data.data || [])[0];
    if (!u) return json({ error: t("api_no_channel") }, 404);
    const e = streamers[u.login] || { settings: { ...DEFAULT_SETTINGS }, added: today() };
    Object.assign(e, { display: u.display_name, id: u.id, avatar: u.profile_image_url || "", enabled: true });
    streamers[u.login] = e;
    await saveStreamers(env, streamers);
    return json({ ok: true, login: u.login });
  }

  const entry = streamers[login];
  if (!entry) return json({ error: t("api_not_listed") }, 404);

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
    if (!env.GH_DISPATCH_TOKEN || !env.GITHUB_REPO) return json({ error: t("api_no_token") }, 500);
    const n = Math.round(Number(body.n));
    let override;
    if (body.mode === "top") {
      if (!(n >= 1 && n <= 20)) return json({ error: t("api_top_range") }, 400);
      override = { mode: "top", max_clips: n, layout: "original" };
    } else {
      if (!(n >= 1 && n <= MAX_CUT)) return json({ error: t("api_run_range", MAX_CUT) }, 400);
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
