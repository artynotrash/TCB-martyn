// Мини-приложение Telegram: одна страница, Worker отдаёт её по адресу /app.
// Данные берёт из /api/* (см. handleApi в index.js); каждый запрос несёт initData,
// которую Telegram подписывает токеном бота, — так Worker знает, что открыл владелец.
//
// Внимание: это шаблонная строка JS. В коде страницы нельзя использовать обратные
// кавычки и последовательность «доллар + фигурная скобка».

export const APP_HTML = String.raw`<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<title>Нарезчик</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{--ink:#f2f2f5;--mute:#8b889a;--soft:#a9a4bb;--line:rgba(255,255,255,.06);--acc:#c4a6ff;
  --grad:linear-gradient(135deg,#a974ff 0%,#8a4bff 50%,#6d33e0 100%);
  --glow:0 8px 22px rgba(138,75,255,.38),inset 0 1px 0 rgba(255,255,255,.22);
  --card:linear-gradient(180deg,rgba(255,255,255,.06),rgba(255,255,255,.02));
  --cardb:1px solid rgba(255,255,255,.07);--cards:inset 0 1px 0 rgba(255,255,255,.05),0 10px 30px rgba(0,0,0,.28)}
*{box-sizing:border-box;min-width:0;-webkit-tap-highlight-color:transparent}
html,body{margin:0;background:#0b0a0f;color:var(--ink);font:16px/1.4 Inter,system-ui,-apple-system,sans-serif}
body{min-height:100vh;background:radial-gradient(140% 520px at 50% -60px,#2d1a52 0%,#18131f 55%,#0b0a0f 100%) no-repeat,#0b0a0f;overscroll-behavior:none}
a{color:var(--acc);text-decoration:none}
button{font:inherit;color:inherit;cursor:pointer;transition:transform .12s ease}
button:active{transform:scale(.97)}
button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #b794ff;outline-offset:2px}
@media (prefers-reduced-motion:reduce){button{transition:none}button:active{transform:none}}
.page{padding:20px 16px calc(96px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:16px;max-width:560px;margin:0 auto}
h1{margin:0;font-size:30px;line-height:1.1;font-weight:700;letter-spacing:-.02em}
h2{margin:0;font-size:17px;font-weight:600}
.sub{margin:4px 0 0;font-size:14px;color:var(--mute)}
.card{background:var(--card);border:var(--cardb);box-shadow:var(--cards);border-radius:18px}
.row{display:flex;align-items:center;gap:12px}
.col{display:flex;flex-direction:column;gap:2px;flex:1}
.name{font-size:16px;font-weight:600}
.meta{font-size:13px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.btn{height:44px;border-radius:12px;font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:7px;border:0}
.pri{background:var(--grad);box-shadow:var(--glow);color:#fff}
.ok{background:linear-gradient(135deg,#2f9e6f,#22795a);color:#fff}
.ghost{border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.03)}
.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.av{position:relative;flex:none;display:flex;align-items:center;justify-content:center;border-radius:50%;color:#fff;font-weight:700;box-shadow:0 0 0 2px var(--ring,transparent),0 4px 14px rgba(0,0,0,.35)}
.av img{position:absolute;inset:0;width:100%;height:100%;border-radius:50%;object-fit:cover}
.live{position:absolute;left:50%;bottom:-7px;transform:translateX(-50%);padding:1px 5px;border-radius:5px;background:#ff4d5e;color:#fff;font-size:9px;font-weight:700;line-height:12px;box-shadow:0 0 0 2px #17131f}
.tog{display:flex;flex-direction:column;align-items:center;gap:4px;background:none;border:0;padding:4px;min-width:52px;min-height:44px}
.tog i{width:42px;height:24px;border-radius:12px;position:relative;display:block;background:rgba(255,255,255,.14)}
.tog i:after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:left .15s}
.tog.on i{background:var(--grad);box-shadow:0 0 14px rgba(138,75,255,.45)}
.tog.on i:after{left:21px}
.tog span{font-size:11px;color:var(--mute)}
.search{display:flex;align-items:center;gap:10px;border-radius:14px;padding:0 14px;height:48px}
.search input{flex:1;background:transparent;border:0;outline:none;color:var(--ink);font:inherit;font-size:16px}
.search input::placeholder{color:#7d7a8c}
.list{padding:0 14px}
.item{display:flex;align-items:center;gap:12px;min-height:60px;border-bottom:1px solid var(--line);width:100%;background:none;border-left:0;border-right:0;border-top:0;padding:8px 0;text-align:left}
.list>.item:last-child{border-bottom:0}
.tabs{position:fixed;left:0;right:0;bottom:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-top:1px solid var(--line);background:rgba(11,10,15,.8);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);padding:8px 8px calc(10px + env(safe-area-inset-bottom));z-index:5}
.tab{position:relative;display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px;min-height:44px;color:var(--mute);font-size:12px;font-weight:500;background:none;border:0}
.tab.on{color:var(--acc);font-weight:600}
.tab.on:before{content:"";position:absolute;top:-9px;left:50%;width:28px;height:2px;margin-left:-14px;border-radius:1px;background:#a974ff;box-shadow:0 0 10px #a974ff}
.badge{position:absolute;top:2px;left:calc(50% + 7px);min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--grad);color:#fff;font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center}
.step{display:flex;align-items:flex-start;gap:12px;padding:7px 0}
.dot{width:20px;height:20px;margin-top:1px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;border:1.5px solid rgba(255,255,255,.18)}
.dot.done{background:#c4a6ff;border-color:#c4a6ff}
.dot.active{border-color:#a974ff;box-shadow:0 0 10px rgba(169,116,255,.7)}
.dot.error{background:#ff4d5e;border-color:#ff4d5e}
.bar{display:block;height:5px;border-radius:3px;background:rgba(255,255,255,.08);overflow:hidden;margin-top:5px}
.bar b{display:block;height:5px;border-radius:3px;background:var(--grad);box-shadow:0 0 10px rgba(169,116,255,.8)}
.hero{border-radius:20px;padding:16px;display:flex;flex-direction:column;gap:10px;background:linear-gradient(165deg,rgba(138,75,255,.2) 0%,rgba(138,75,255,.05) 45%,rgba(255,255,255,.02) 100%);border:1px solid rgba(169,116,255,.28);box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 14px 40px rgba(60,20,120,.35)}
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.stat{padding:12px;display:flex;flex-direction:column;gap:2px;border-radius:16px}
.stat b{font-size:24px;font-variant-numeric:tabular-nums}
.stat span{font-size:12px;color:var(--mute)}
.stepper{display:flex;align-items:center;gap:8px;min-height:62px;border-bottom:1px solid var(--line)}
.sq{width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center}
.val{min-width:52px;text-align:center;font-size:17px;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}
.opt{display:flex;align-items:center;gap:10px;padding:10px;min-height:64px;border-radius:14px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08);text-align:left}
.opt.on{background:linear-gradient(160deg,rgba(138,75,255,.22),rgba(138,75,255,.06));border-color:rgba(169,116,255,.7);box-shadow:0 0 18px rgba(138,75,255,.25)}
.chip{min-width:52px;height:40px;padding:0 14px;border-radius:20px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.03);font-size:14px;font-weight:600}
.chip.on{background:var(--grad);border-color:transparent;box-shadow:0 6px 16px rgba(138,75,255,.35)}
.shade{position:fixed;inset:0;z-index:20;display:flex;flex-direction:column;background:rgba(5,4,8,.74)}
.shade.anim{animation:fade .18s}.shade.anim .sheet{animation:up .22s ease-out}
.sheet{border-radius:26px 26px 0 0;padding:10px 16px calc(24px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:16px;background:linear-gradient(180deg,#24183b 0%,#16111f 55%,#100d16 100%);border-top:1px solid rgba(169,116,255,.32);box-shadow:0 -20px 50px rgba(60,20,120,.4);max-width:560px;width:100%;margin:0 auto}
.nums{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.num{height:72px;border-radius:16px;border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.04);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px}
.num b{font-size:24px;line-height:1}
.num span{font-size:12px;color:var(--mute)}
.num.on{background:linear-gradient(160deg,rgba(138,75,255,.38),rgba(138,75,255,.12));border-color:rgba(169,116,255,.85);box-shadow:0 0 20px rgba(138,75,255,.35)}
.num.on span{color:#ddcbff}
.toast{position:fixed;left:16px;right:16px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:30;padding:12px 14px;border-radius:14px;background:#2a2238;border:1px solid rgba(169,116,255,.3);box-shadow:0 10px 30px rgba(0,0,0,.4);font-size:14px;animation:up .2s}
.toast.err{background:#3a1d24;border-color:rgba(255,77,94,.4)}
.empty{padding:28px 16px;text-align:center;color:var(--mute);font-size:14px}
.skel{height:132px;border-radius:18px;background:linear-gradient(90deg,rgba(255,255,255,.03),rgba(255,255,255,.07),rgba(255,255,255,.03));background-size:200% 100%;animation:sk 1.2s infinite}
@keyframes sk{to{background-position:-200% 0}}
@keyframes up{from{transform:translateY(24px);opacity:0}}
@keyframes fade{from{opacity:0}}
</style>
</head>
<body>
<div id="root"></div>
<div id="layer"></div>
<script>
{
var tg = window.Telegram && window.Telegram.WebApp;
var INIT = (tg && tg.initData) || "";
var CRON_MINUTE = 23;
var LANGS = ["en", "ru", "es", "de", "fr", "pt"];
var MAX_CUT = 30;
var S = { tab: "list", streamers: [], jobs: [], stats: {}, open: null, q: "", results: [], sheet: null, sheetKind: "top", topN: 5, runN: "8",
  loading: true, error: "", history: {}, confirmDel: false, pending: {} };
try { S.runN = localStorage.getItem("cutN") || "8"; } catch (e) {}
var root = document.getElementById("root");
var layer = document.getElementById("layer");

var I = {
  people: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1-3.4 3.7-5.2 7-5.2s6 1.8 7 5.2"/></svg>',
  clock: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l2.8 1.8"/></svg>',
  play: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M8 5.5v13l10-6.5z"/></svg>',
  rank: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 19v-6M12 19V6M18 19v-9"/></svg>',
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#7d7a8c" stroke-width="1.5" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>',
  minus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 12h12"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 12h12M12 6v12"/></svg>',
  arrow: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 5.5L8 12l6.5 6.5"/></svg>',
  check: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#0b0a0f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  x: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};

function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function haptic(kind) {
  try {
    if (!tg || !tg.HapticFeedback) return;
    if (kind === "ok" || kind === "err") tg.HapticFeedback.notificationOccurred(kind === "ok" ? "success" : "error");
    else tg.HapticFeedback.impactOccurred("light");
  } catch (e) {}
}
function word(n) {
  var a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return "клип";
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return "клипа";
  return "клипов";
}
function ago(ms) {
  var m = Math.max(1, Math.round((Date.now() - ms) / 60000));
  if (m < 60) return m + " мин";
  var h = Math.round(m / 60);
  if (h < 24) return h + " ч";
  return Math.round(h / 24) + " дн.";
}
function dur(sec) {
  var h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? h + " ч " + m + " мин" : m + " мин";
}
function hhmm(ms) {
  var d = new Date(ms);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}
function nextCheck() {
  var d = new Date();
  var n = new Date(d.getTime());
  n.setUTCMinutes(CRON_MINUTE, 0, 0);
  if (n <= d) n = new Date(n.getTime() + 3600000);
  return hhmm(n.getTime());
}
var HUES = [["#3b1d6e", "#8b5cf6"], ["#0b3a44", "#2aa3b8"], ["#4a2208", "#d9822b"], ["#4c0b2c", "#e0467c"], ["#0d3b22", "#34a36b"], ["#0f2557", "#3b82f6"]];
function av(url, name, size, ring) {
  var h = 0, s = String(name || "?");
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  var c = HUES[h % HUES.length];
  return '<span class="av" style="width:' + size + "px;height:" + size + "px;font-size:" + Math.round(size * 0.4) +
    "px;background:linear-gradient(150deg," + c[0] + "," + c[1] + ");--ring:" + (ring || "rgba(255,255,255,.08)") + '">' +
    esc(s.charAt(0).toUpperCase()) + (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" onerror="this.remove()">' : "");
}

function api(path, body) {
  return fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { "X-Init-Data": INIT, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (d) {
      if (!r.ok) throw new Error(d.error || "Ошибка " + r.status);
      return d;
    });
  });
}
var toastTimer;
function toast(text, bad) {
  clearTimeout(toastTimer);
  var el = document.getElementById("toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; document.body.appendChild(el); }
  el.className = "toast" + (bad ? " err" : "");
  el.textContent = text;
  el.style.display = "block";
  toastTimer = setTimeout(function () { el.style.display = "none"; }, 3200);
  haptic(bad ? "err" : "ok");
}
function fail(e) { toast(e.message || String(e), true); }

function activeJobs() {
  return S.jobs.filter(function (j) {
    return (j.status === "queued" || j.status === "running") && Date.now() - j.updated < 4 * 3600000;
  });
}
function jobFor(login, mode) {
  return activeJobs().find(function (j) { return j.login === login && j.mode === mode; });
}
function byLogin(login) { return S.streamers.find(function (s) { return s.login === login; }); }

function statusLine(s) {
  if (s.live) return { text: "В эфире " + dur((Date.now() - s.liveSince) / 1000), color: "#ff8a96" };
  var t = s.lastEnded ? "Стрим закончился " + ago(s.lastEnded) + " назад" : "Записей стримов нет";
  return { text: (s.enabled ? "" : "Авто выключено · ") + t, color: "var(--mute)" };
}
function runButtons(s, big) {
  var r = jobFor(s.login, "run"), t = jobFor(s.login, "top");
  var h = big ? "48px" : "44px";
  return '<div class="grid2">' +
    '<button class="btn ' + (r ? "ok" : "pri") + '" style="height:' + h + '" data-act="run" data-login="' + esc(s.login) + '">' + I.play + (r ? "Идёт нарезка" : "Нарезать") + "</button>" +
    '<button class="btn ghost" style="height:' + h + '" data-act="top" data-login="' + esc(s.login) + '">' + I.rank + (t ? "Топ-" + t.n + " идёт" : (big ? "Топ клипов" : "Топ")) + "</button></div>";
}
function toggle(on, login) {
  return '<button class="tog' + (on ? " on" : "") + '" aria-pressed="' + on + '" aria-label="Авто-нарезка" data-act="auto" data-login="' + esc(login) + '"><i></i><span>Авто</span></button>';
}

function viewList() {
  var on = S.streamers.filter(function (s) { return s.enabled; }).length;
  var h = '<div><h1>Стримеры</h1><p class="sub">' + (S.loading ? "Загружаю…" : S.streamers.length + " в списке · " + on + " на авто-нарезке") + "</p></div>" +
    '<div style="display:flex;flex-direction:column;gap:8px"><div class="card search">' + I.search +
    '<input id="q" value="' + esc(S.q) + '" placeholder="Ник или ссылка twitch.tv/…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></div>' +
    '<div id="results"></div></div>';
  if (S.loading) return h + '<div class="skel"></div><div class="skel"></div>';
  if (S.error) return h + '<div class="card empty">' + esc(S.error) + "</div>";
  if (!S.streamers.length) return h + '<div class="card empty">Пока никого. Найдите стримера по нику выше и нажмите «Добавить».</div>';
  S.streamers.forEach(function (s) {
    var st = statusLine(s);
    h += '<div class="card" style="padding:14px;display:flex;flex-direction:column;gap:14px"><div class="row">' +
      '<button class="row" style="flex:1;background:none;border:0;padding:0;text-align:left" data-act="open" data-login="' + esc(s.login) + '">' +
      av(s.avatar, s.display, 46, s.live ? "#ff4d5e" : "") + (s.live ? '<span class="live">LIVE</span>' : "") + "</span>" +
      '<span class="col"><span class="name">' + esc(s.display) + '</span><span class="meta" style="color:' + st.color + '">' + esc(st.text) + "</span></span></button>" +
      toggle(s.enabled, s.login) + "</div>" + runButtons(s) + "</div>";
  });
  return h;
}

function viewResults() {
  var box = document.getElementById("results");
  if (!box) return;
  if (!S.results.length) { box.innerHTML = ""; return; }
  box.innerHTML = '<div class="card list">' + S.results.map(function (r) {
    return '<button class="item" data-act="add" data-login="' + esc(r.login) + '">' + av(r.avatar, r.display, 36) + "</span>" +
      '<span class="col"><span style="font-size:15px;font-weight:600">' + esc(r.display) + '</span><span class="meta">' + (r.live ? "в эфире" : "twitch.tv/" + esc(r.login)) + "</span></span>" +
      '<span style="font-size:14px;font-weight:600;color:' + (r.added ? "var(--mute)" : "var(--acc)") + '">' + (r.added ? "В списке" : "Добавить") + "</span></button>";
  }).join("") + "</div>";
}

function viewStreamer() {
  var s = byLogin(S.open);
  if (!s) { S.open = null; return viewList(); }
  var c = s.settings;
  var steppers = [
    ["min_len", "Клип от", "минимальная длина", c.min_len + " с", 5],
    ["max_len", "Клип до", "максимальная длина", c.max_len + " с", 5]
  ];
  var h = '<div style="display:flex;align-items:center;gap:14px">' + av(s.avatar, s.display, 64, "rgba(169,116,255,.55)") +
    (s.live ? '<span class="live">LIVE</span>' : "") + "</span>" +
    '<div class="col"><h1 style="font-size:24px">' + esc(s.display) + '</h1><a href="https://twitch.tv/' + esc(s.login) + '" data-act="link" style="font-size:14px">twitch.tv/' + esc(s.login) + "</a></div>" +
    toggle(s.enabled, s.login) + "</div>" + runButtons(s, true) +
    '<p style="margin:-6px 2px 0;font-size:13px;line-height:1.45;color:var(--mute)">Авто: после стрима сам пришлю 10 сырых фрагментов — горизонтально, как в стриме.' +
    (s.enabled ? "" : " Сейчас выключено.") + "</p>" +
    '<section class="card" style="padding:4px 14px;display:flex;flex-direction:column">';
  steppers.forEach(function (st) {
    h += '<div class="stepper"><span class="col"><span style="font-size:15px;font-weight:500">' + st[1] + '</span><span style="font-size:12px;color:var(--mute)">' + st[2] + "</span></span>" +
      '<button class="sq ghost" aria-label="Меньше" data-act="step" data-f="' + st[0] + '" data-d="-' + st[4] + '">' + I.minus + "</button>" +
      '<span class="val">' + st[3] + "</span>" +
      '<button class="sq ghost" aria-label="Больше" data-act="step" data-f="' + st[0] + '" data-d="' + st[4] + '">' + I.plus + "</button></div>";
  });
  h += '<div style="display:flex;flex-direction:column;gap:10px;padding:14px 0"><span style="font-size:15px;font-weight:500">Вёрстка</span><div class="grid2">' +
    [["crop", "9:16", "рамка по людям", "var(--grad)"], ["blur", "Размытие", "широкий кадр", "linear-gradient(rgba(255,255,255,.12) 0 28%,#8a4bff 28% 72%,rgba(255,255,255,.12) 72%)"]].map(function (l) {
      return '<button class="opt' + (c.layout === l[0] ? " on" : "") + '" data-act="set" data-f="layout" data-v="' + l[0] + '"><span style="width:22px;height:40px;border-radius:5px;flex:none;background:' + l[3] + '"></span>' +
        '<span class="col"><span style="font-size:14px;font-weight:600">' + l[1] + '</span><span style="font-size:12px;color:var(--mute)">' + l[2] + "</span></span></button>";
    }).join("") + "</div></div>" +
    '<div style="display:flex;flex-direction:column;gap:10px;padding:4px 0 14px"><span style="font-size:15px;font-weight:500">Язык заголовков</span><div style="display:flex;flex-wrap:wrap;gap:8px">' +
    LANGS.map(function (g) {
      return '<button class="chip' + (c.lang === g ? " on" : "") + '" data-act="set" data-f="lang" data-v="' + g + '">' + g.toUpperCase() + "</button>";
    }).join("") + "</div></div></section>";
  var hist = S.history[s.login];
  h += '<section style="display:flex;flex-direction:column;gap:8px"><h2>Последние стримы</h2><div class="card list">';
  if (!hist) h += '<div class="empty">Загружаю…</div>';
  else if (!hist.length) h += '<div class="empty">Записей стримов нет</div>';
  else hist.forEach(function (v) {
    var d = new Date(v.created);
    h += '<a class="item" href="' + esc(v.url) + '" data-act="link" style="color:var(--ink)"><span class="col"><span class="meta" style="color:var(--ink);font-size:14px;font-weight:500">' + esc(v.title || "Без названия") + "</span>" +
      '<span style="font-size:12px;color:var(--mute)">' + d.getDate() + "." + String(d.getMonth() + 1).padStart(2, "0") + " · " + dur(v.seconds) + (v.processed ? " · нарезан" : "") + "</span></span>" +
      '<span style="color:var(--mute);display:flex">' + I.arrow + "</span></a>";
  });
  h += "</div></section>" +
    '<button class="btn" style="height:48px;border-radius:14px;border:1px solid rgba(255,77,94,.28);background:rgba(255,77,94,.06);color:#ff8a96" data-act="remove" data-login="' + esc(s.login) + '">' +
    (S.confirmDel ? "Нажмите ещё раз, чтобы удалить" : "Удалить стримера") + "</button>";
  return h;
}

function stepsHtml(j) {
  var steps = j.steps && j.steps.length ? j.steps : [{ name: "Ждёт свободную машину GitHub", detail: "обычно до минуты", state: "active" }];
  return steps.map(function (s) {
    return '<div class="step"><span class="dot ' + s.state + '">' + (s.state === "done" ? I.check : "") + "</span>" +
      '<span class="col" style="gap:3px"><span style="font-size:15px;font-weight:500;color:' + (s.state === "wait" ? "var(--mute)" : "var(--ink)") + '">' + esc(s.name) + "</span>" +
      (s.detail ? '<span style="font-size:13px;color:var(--mute)">' + esc(s.detail) + "</span>" : "") +
      (s.state === "active" && s.pct ? '<span class="bar"><b style="width:' + s.pct + '%"></b></span>' : "") + "</span></div>";
  }).join("");
}
function jobKind(j) {
  var w = j.mode === "top" ? "Топ-" + j.n + " клипов зрителей" :
    j.raw ? j.n + " сырых фрагментов" : "Нарезка" + (j.n ? " · " + j.n + " " + word(j.n) : "");
  return w + " · " + ({ auto: "автозапуск", app: "из приложения", bot: "командой" }[j.trigger] || "");
}
function viewNow() {
  var act = activeJobs();
  var h = '<div><h1>Сейчас</h1><p class="sub">Следующая проверка стримов в ' + nextCheck() + "</p></div>" +
    '<div class="stats">' + [[S.stats.runs || 0, "запусков сегодня"], [S.stats.clips || 0, "клипов сегодня"], [act.length, "в работе"]].map(function (x) {
      return '<div class="card stat"><b>' + x[0] + "</b><span>" + x[1] + "</span></div>";
    }).join("") + "</div>";
  if (!act.length) h += '<div class="card empty">Сейчас ничего не обрабатывается.<br>Нажмите «Нарезать» или «Топ» у стримера.</div>';
  act.forEach(function (j) {
    h += '<section class="hero"><div class="row">' + av(j.avatar, j.display, 42, "rgba(169,116,255,.55)") + "</span>" +
      '<span class="col"><span class="name">' + esc(j.display) + '</span><span class="meta" style="color:var(--soft)">' + esc(jobKind(j)) + " · идёт " + ago(j.created) + "</span></span></div>" +
      "<div>" + stepsHtml(j) + "</div></section>";
  });
  var done = S.jobs.filter(function (j) { return act.indexOf(j) < 0; });
  if (done.length) {
    h += '<section style="display:flex;flex-direction:column;gap:8px"><h2>Недавние</h2><div class="card list">';
    done.forEach(function (j) {
      var res, col;
      if (j.status === "done") { res = (j.sent || 0) + " из " + (j.total || 0); col = j.sent && j.sent === j.total ? "#5fd6a0" : "#ffb35c"; }
      else if (j.status === "error") { res = "Ошибка"; col = "#ff8a96"; }
      else { res = "Не ответил"; col = "#ff8a96"; }
      var tag = j.log_url ? "a" : "div";
      h += "<" + tag + ' class="item"' + (j.log_url ? ' href="' + esc(j.log_url) + '" data-act="link"' : "") + ' style="color:var(--ink)">' + av(j.avatar, j.display, 34) + "</span>" +
        '<span class="col"><span style="font-size:15px;font-weight:500">' + esc(j.display) + '</span><span class="meta">' + esc(jobKind(j)) + " · " + hhmm(j.created) + "</span></span>" +
        '<span style="font-size:13px;font-weight:600;color:' + col + ';white-space:nowrap">' + res + "</span></" + tag + ">";
    });
    h += "</div></section>";
  }
  return h;
}

function viewTabs() {
  var n = activeJobs().length;
  return '<nav class="tabs"><button class="tab' + (S.tab === "list" ? " on" : "") + '" data-act="tab" data-v="list">' + I.people + "Стримеры</button>" +
    '<button class="tab' + (S.tab === "now" ? " on" : "") + '" data-act="tab" data-v="now">' + I.clock + "Сейчас" + (n ? '<span class="badge">' + n + "</span>" : "") + "</button></nav>";
}

function sheetHead(s, title, text) {
  return '<span style="align-self:center;width:38px;height:4px;border-radius:2px;background:rgba(255,255,255,.2)"></span>' +
    '<div class="row">' + av(s.avatar, s.display, 44, "rgba(169,116,255,.55)") + "</span>" +
    '<span class="col"><span style="font-size:18px;font-weight:700">' + title + '</span><span class="meta" style="color:var(--soft)">' + esc(s.display) + " · последний стрим</span></span>" +
    '<button class="sq" style="border:0;border-radius:50%;background:rgba(255,255,255,.06);color:var(--soft)" aria-label="Закрыть" data-act="close">' + I.x + "</button></div>" +
    '<p style="margin:0;font-size:14px;line-height:1.5;color:var(--soft)">' + text + "</p>";
}
function cutLabel() {
  var n = Number(S.runN);
  return n >= 1 && n <= MAX_CUT && n === Math.round(n) ? "Нарезать " + n + " " + word(n) : "Введите число от 1 до " + MAX_CUT;
}
function viewSheet() {
  if (!S.sheet) return "";
  var s = byLogin(S.sheet);
  if (!s) return "";
  var anim = S.sheetAnim ? " anim" : "";
  S.sheetAnim = false;
  var h = '<div class="shade' + anim + '"><button style="flex:1;background:none;border:0" aria-label="Закрыть" data-act="close"></button>';
  if (S.sheetKind === "run") {
    return h + '<div class="sheet" role="dialog" aria-label="Нарезка">' +
      sheetHead(s, "Нарезка", "Ищу лучшие моменты в записи по чату, громкости и речи — клипы зрителей не учитываю. К каждому моменту — вертикальный клип и сырой фрагмент.") +
      '<label for="cutn" style="font-size:13px;color:var(--mute);margin-bottom:-8px">Сколько клипов нужно — от 1 до ' + MAX_CUT + "</label>" +
      '<div class="row" style="gap:8px"><button class="sq ghost" style="width:56px;height:56px;border-radius:16px" aria-label="Меньше" data-act="cut-step" data-d="-1">' + I.minus + "</button>" +
      '<input id="cutn" type="number" inputmode="numeric" pattern="[0-9]*" min="1" max="' + MAX_CUT + '" value="' + esc(S.runN) + '" style="flex:1;height:56px;border-radius:16px;border:1px solid rgba(169,116,255,.55);background:rgba(138,75,255,.1);color:var(--ink);font:inherit;font-size:26px;font-weight:700;text-align:center;outline:none;font-variant-numeric:tabular-nums;box-shadow:0 0 20px rgba(138,75,255,.2)">' +
      '<button class="sq ghost" style="width:56px;height:56px;border-radius:16px" aria-label="Больше" data-act="cut-step" data-d="1">' + I.plus + "</button></div>" +
      '<button id="cutgo" class="btn pri" style="height:52px;border-radius:16px;font-size:16px" data-act="cut-go">' + I.play + cutLabel() + "</button></div></div>";
  }
  return h + '<div class="sheet" role="dialog" aria-label="Топ клипов от зрителей">' +
    sheetHead(s, "Топ клипов от зрителей", "Самые просматриваемые клипы, которые зрители сделали на стриме. Режу их из записи: горизонтально 16:9 и без титров.") +
    '<div class="nums" role="radiogroup" aria-label="Сколько клипов">' + [3, 5, 7, 10].map(function (n) {
      return '<button class="num' + (S.topN === n ? " on" : "") + '" role="radio" aria-checked="' + (S.topN === n) + '" data-act="n" data-v="' + n + '"><b>' + n + "</b><span>" + word(n) + "</span></button>";
    }).join("") + "</div>" +
    '<button class="btn pri" style="height:52px;border-radius:16px;font-size:16px" data-act="top-go">' + I.rank + "Прислать топ-" + S.topN + " " + word(S.topN) + "</button></div></div>";
}

function render() {
  var y = window.scrollY;
  var body = S.tab === "now" ? viewNow() : S.open ? viewStreamer() : viewList();
  root.innerHTML = '<main class="page">' + body + "</main>" + viewTabs();
  layer.innerHTML = viewSheet();
  if (S.tab === "list" && !S.open) viewResults();
  window.scrollTo(0, y);
  if (tg && tg.BackButton) {
    if (S.open && S.tab === "list") tg.BackButton.show(); else tg.BackButton.hide();
  }
}

function load() {
  return api("state").then(function (d) {
    S.streamers = d.streamers; S.jobs = d.jobs; S.stats = d.stats; S.loading = false; S.error = "";
    render();
  }).catch(function (e) { S.loading = false; S.error = e.message; render(); });
}
function poll() {
  api("jobs").then(function (d) {
    var before = activeJobs().length;
    S.jobs = d.jobs; S.stats = d.stats;
    if (!document.getElementById("q") || document.activeElement !== document.getElementById("q")) render();
    if (before && !activeJobs().length) haptic("ok");
  }).catch(function () {});
}
var pollTimer;
function schedule() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(function () {
    if (!document.hidden) poll();
    schedule();
  }, S.tab === "now" || activeJobs().length ? 5000 : 30000);
}

var saveTimer;
function saveSettings(s) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(function () {
    api("update", { login: s.login, settings: s.settings }).then(function (d) { s.settings = d.settings; }).catch(fail);
  }, 600);
}
function openStreamer(login) {
  S.open = login; S.confirmDel = false;
  render();
  window.scrollTo(0, 0);
  if (!S.history[login]) {
    api("history?login=" + encodeURIComponent(login)).then(function (d) { S.history[login] = d.videos; render(); })
      .catch(function () { S.history[login] = []; render(); });
  }
}
function back() { S.open = null; render(); }
function startRun(login, mode, n) {
  var key = login + mode;
  if (S.pending[key]) return;
  S.pending[key] = 1;
  haptic();
  api("run", { login: login, mode: mode, n: n }).then(function (d) {
    S.jobs = [d.job].concat(S.jobs);
    S.stats.runs = (S.stats.runs || 0) + 1;
    toast(mode === "top" ? "Запустил топ-" + n + ". Клипы придут в чат с ботом" : "Запустил нарезку " + n + " " + word(n) + ". Придут в чат с ботом");
    render(); schedule();
  }).catch(fail).then(function () { delete S.pending[key]; });
}

var searchTimer, searchSeq = 0;
root.addEventListener("input", function (e) {
  if (e.target.id !== "q") return;
  S.q = e.target.value;
  clearTimeout(searchTimer);
  var q = S.q.trim();
  if (q.length < 2) { S.results = []; viewResults(); return; }
  searchTimer = setTimeout(function () {
    var seq = ++searchSeq;
    api("search?q=" + encodeURIComponent(q)).then(function (d) {
      if (seq === searchSeq) { S.results = d.results; viewResults(); }
    }).catch(function () {});
  }, 350);
});
layer.addEventListener("input", function (e) {
  if (e.target.id !== "cutn") return;
  S.runN = e.target.value.replace(/[^0-9]/g, "").slice(0, 2);
  if (e.target.value !== S.runN) e.target.value = S.runN;
  document.getElementById("cutgo").innerHTML = I.play + cutLabel();
});
layer.addEventListener("keydown", function (e) {
  if (e.target.id === "cutn" && e.key === "Enter") { e.preventDefault(); document.getElementById("cutgo").click(); }
});
root.addEventListener("keydown", function (e) {
  if (e.target.id === "q" && e.key === "Enter") e.target.blur();
});

function onClick(e) {
  var el = e.target.closest("[data-act]");
  if (!el) return;
  var act = el.dataset.act, login = el.dataset.login, s = login && byLogin(login);
  if (act === "link") {
    e.preventDefault();
    if (tg && tg.openLink) tg.openLink(el.getAttribute("href")); else window.open(el.getAttribute("href"));
    return;
  }
  if (act === "tab") { if (el.dataset.v === "list" && S.tab === "list") S.open = null; S.tab = el.dataset.v; if (S.tab === "now") poll(); render(); window.scrollTo(0, 0); schedule(); haptic(); return; }
  if (act === "open") { haptic(); openStreamer(login); return; }
  if (act === "auto" && s) {
    s.enabled = !s.enabled; haptic(); render();
    api("update", { login: login, enabled: s.enabled }).catch(function (err) { s.enabled = !s.enabled; render(); fail(err); });
    return;
  }
  if (act === "run") { S.sheet = login; S.sheetKind = "run"; S.sheetAnim = true; haptic(); render(); return; }
  if (act === "top") { S.sheet = login; S.sheetKind = "top"; S.sheetAnim = true; haptic(); render(); return; }
  if (act === "cut-step") {
    var cur0 = Math.round(Number(S.runN)) || 0;
    S.runN = String(Math.max(1, Math.min(MAX_CUT, cur0 + Number(el.dataset.d))));
    document.getElementById("cutn").value = S.runN;
    document.getElementById("cutgo").innerHTML = I.play + cutLabel();
    haptic(); return;
  }
  if (act === "cut-go") {
    var k = Number(S.runN);
    if (!(k >= 1 && k <= MAX_CUT && k === Math.round(k))) { toast("Число клипов — от 1 до " + MAX_CUT, true); return; }
    try { localStorage.setItem("cutN", String(k)); } catch (e2) {}
    var l2 = S.sheet; S.sheet = null; render(); startRun(l2, "run", k); return;
  }
  if (act === "close") { S.sheet = null; render(); return; }
  if (act === "n") { S.topN = Number(el.dataset.v); haptic(); render(); return; }
  if (act === "top-go") { var l = S.sheet; S.sheet = null; render(); startRun(l, "top", S.topN); return; }
  if (act === "add") {
    var r = S.results.find(function (x) { return x.login === login; });
    if (r && r.added) { openStreamer(login); return; }
    haptic();
    api("add", { login: login }).then(function () {
      S.q = ""; S.results = []; toast("Добавил. Авто-нарезка включена");
      return load();
    }).catch(fail);
    return;
  }
  var cur = byLogin(S.open);
  if (act === "step" && cur) {
    var f = el.dataset.f, d = Number(el.dataset.d), c = cur.settings;
    if (f === "min_len") c.min_len = Math.max(5, Math.min(c.max_len - 5, c.min_len + d));
    if (f === "max_len") c.max_len = Math.max(c.min_len + 5, Math.min(180, c.max_len + d));
    if (f === "max_clips") c.max_clips = Math.max(1, Math.min(20, c.max_clips + d));
    haptic(); render(); saveSettings(cur); return;
  }
  if (act === "set" && cur) { cur.settings[el.dataset.f] = el.dataset.v; haptic(); render(); saveSettings(cur); return; }
  if (act === "remove" && cur) {
    if (!S.confirmDel) { S.confirmDel = true; haptic(); render(); return; }
    api("remove", { login: cur.login }).then(function () {
      S.streamers = S.streamers.filter(function (x) { return x.login !== cur.login; });
      S.open = null; toast("Удалил " + cur.display); render();
    }).catch(fail);
  }
}
root.addEventListener("click", onClick);
layer.addEventListener("click", onClick);
document.addEventListener("visibilitychange", function () { if (!document.hidden) poll(); });

if (tg) {
  tg.ready();
  tg.expand();
  try { tg.setHeaderColor("#1d1529"); tg.setBackgroundColor("#0b0a0f"); } catch (e) {}
  try { if (tg.disableVerticalSwipes) tg.disableVerticalSwipes(); } catch (e) {}
  if (tg.BackButton) tg.BackButton.onClick(back);
}
if (!INIT) {
  root.innerHTML = '<main class="page"><h1>Нарезчик</h1><div class="card empty">Это приложение открывается из Telegram: в чате с ботом нажмите кнопку «Открыть» слева от поля ввода.</div></main>';
} else {
  render();
  load().then(schedule);
}
}
</script>
</body>
</html>
`;
