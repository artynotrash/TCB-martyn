// Мини-приложение: проверка подписи Telegram, API и ход задач. Сеть подменена.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker, { verifyInitData, cleanSettings, sha256hex, keepAlive } from "../src/index.js";

const BOT = "123:abc";

class MemKV {
  constructor() { this.m = new Map(); }
  async get(k, type) {
    let v = this.m.get(k);
    if (v === undefined) return null;
    if (type === "json" && typeof v !== "string") v = new TextDecoder().decode(v);  // как настоящий KV
    return type === "json" ? JSON.parse(v) : v;
  }
  async put(k, v, opts) { this.m.set(k, v); this.opts = { ...(this.opts || {}), [k]: opts }; }
  async delete(k) { this.m.delete(k); }
}

// Подписывает initData так же, как Telegram.
function initData(userId, authDate = Math.floor(Date.now() / 1000)) {
  const p = new URLSearchParams({ auth_date: String(authDate), query_id: "q1", user: JSON.stringify({ id: userId, first_name: "A" }) });
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(BOT).digest();
  p.set("hash", createHmac("sha256", secret).update(check).digest("hex"));
  return p.toString();
}

function setup() {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body && typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ url: u, body });
    if (u.includes("/dispatches")) return new Response(null, { status: 204 });
    if (u.includes("id.twitch.tv")) return Response.json({ access_token: "t", expires_in: 999999 });
    if (u.includes("/helix/users")) {
      const logins = new URL(u).searchParams.getAll("login");
      return Response.json({ data: logins.filter((l) => l !== "nobody").map((l) => ({
        id: "id_" + l, login: l, display_name: l.toUpperCase(), profile_image_url: `https://img/${l}.png` })) });
    }
    if (u.includes("/helix/streams")) return Response.json({ data: [{ user_id: "id_kaicenat", started_at: "2026-12-11T10:00:00Z", title: "live" }] });
    if (u.includes("/helix/videos")) return Response.json({ data: [
      { id: "v9", title: "old", url: "https://twitch.tv/videos/v9", created_at: "2026-12-10T10:00:00Z", duration: "2h0m0s" }] });
    if (u.includes("/helix/search/channels")) return Response.json({ data: [
      { broadcaster_login: "kaicenat", display_name: "KaiCenat", thumbnail_url: "https://img/k.png", is_live: true }] });
    return Response.json({ ok: true, result: {} });
  };
  const env = {
    STATE: new MemKV(), TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_OWNER_ID: "42", TWITCH_CLIENT_ID: "cid",
    TWITCH_CLIENT_SECRET: "cs", GH_DISPATCH_TOKEN: "ghp", GITHUB_REPO: "o/r", GITHUB_REF: "main",
    WORKER_URL: "https://w.example",
  };
  const api = async (path, body, who = 42) => {
    const r = await worker.fetch(new Request(`https://w.example/api/${path}`, {
      method: body ? "POST" : "GET",
      headers: { "X-Init-Data": who === null ? "" : initData(who), "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    }), env, {});
    return { status: r.status, data: await r.json() };
  };
  return { env, calls, api };
}

test("verifyInitData accepts Telegram's signature and rejects forgeries", async () => {
  const good = initData(42);
  assert.equal((await verifyInitData(good, BOT)).id, 42);
  assert.equal(await verifyInitData(good, "999:other"), null);
  assert.equal(await verifyInitData(good.replace("first_name%22%3A%22A", "first_name%22%3A%22B"), BOT), null);
  assert.equal(await verifyInitData(initData(42, 1000), BOT), null, "старая подпись");
  assert.equal(await verifyInitData("", BOT), null);
});

test("app page is served; API only for the owner", async () => {
  const { env, api } = setup();
  const page = await worker.fetch(new Request("https://w.example/app"), env, {});
  assert.match(await page.text(), /telegram-web-app\.js/);
  assert.equal((await api("state", null, 7)).status, 401);
  assert.equal((await api("state", null, null)).status, 401);
  assert.equal((await api("state")).status, 200);
});

test("add from search, state with avatar and live, settings, remove", async () => {
  const { api } = setup();
  const s = await api("search?q=twitch.tv/kaicenat");
  assert.deepEqual(s.data.results[0], { login: "kaicenat", display: "KaiCenat", avatar: "https://img/k.png", live: true, added: false });
  assert.equal((await api("add", { login: "nobody" })).status, 404);
  assert.equal((await api("add", { login: "kaicenat" })).data.login, "kaicenat");
  await api("add", { login: "lacy" });

  let st = (await api("state")).data;
  const k = st.streamers.find((x) => x.login === "kaicenat");
  assert.equal(k.avatar, "https://img/kaicenat.png");
  assert.equal(k.live, true);
  const lacy = st.streamers.find((x) => x.login === "lacy");
  assert.equal(lacy.live, false);
  assert.ok(lacy.lastEnded > 0);
  assert.equal(st.streamers[0].login, "kaicenat", "кто в эфире — сверху");

  const up = await api("update", { login: "lacy", enabled: false, settings: { max_clips: 99, min_len: 30, lang: "xx" } });
  assert.equal(up.data.enabled, false);
  assert.equal(up.data.settings.max_clips, 30);
  assert.equal(up.data.settings.lang, "en");

  const h = await api("history?login=lacy");
  assert.equal(h.data.videos[0].seconds, 7200);

  await api("remove", { login: "lacy" });
  st = (await api("state")).data;
  assert.deepEqual(st.streamers.map((x) => x.login), ["kaicenat"]);
});

test("run and top start jobs; progress updates them", async () => {
  const { env, calls, api } = setup();
  await api("add", { login: "lacy" });
  calls.length = 0;
  const r = await api("run", { login: "lacy", mode: "top", n: 7 });
  assert.equal(r.status, 200);
  const d = calls.find((c) => c.url.includes("/dispatches"));
  const s = JSON.parse(d.body.inputs.settings);
  assert.equal(s.mode, "top");
  assert.equal(s.max_clips, 7);
  assert.equal(s.job_id, r.data.job.id);
  assert.equal(d.body.inputs.report_url, "https://w.example/report");
  assert.equal((await api("run", { login: "lacy", mode: "top", n: 50 })).status, 400);

  const secret = await sha256hex(`report:${BOT}`);
  const prog = (body, sec = secret) => worker.fetch(new Request("https://w.example/progress", {
    method: "POST", headers: { "X-Report-Secret": sec, "content-type": "application/json" }, body: JSON.stringify(body),
  }), env, {});
  assert.equal((await prog({ job_id: r.data.job.id }, "bad")).status, 403);
  await prog({ job_id: r.data.job.id, status: "running", steps: [
    { name: "Клипы зрителей", state: "done", detail: "клипов: 40" },
    { name: "Нарезка и отправка", state: "active", detail: "клип 3 из 7", pct: 28.6 }] });
  let jobs = (await api("jobs")).data.jobs;
  assert.equal(jobs[0].status, "running");
  assert.equal(jobs[0].steps[1].pct, 28.6);
  assert.equal(jobs[0].avatar, "https://img/lacy.png");

  await prog({ job_id: r.data.job.id, status: "error", error: "упала", log_url: "https://github.com/o/r/actions/runs/1" });
  jobs = (await api("jobs")).data.jobs;
  assert.equal(jobs[0].status, "error");
  assert.equal(jobs[0].steps[1].state, "error");

  assert.equal((await api("run", { login: "lacy" })).status, 400, "нарезке нужно число");
  assert.equal((await api("run", { login: "lacy", n: 31 })).status, 400);
  const r2 = await api("run", { login: "lacy", n: 30 });
  const s2 = JSON.parse(calls.filter((c) => c.url.includes("/dispatches")).pop().body.inputs.settings);
  assert.equal(s2.mode, undefined);
  assert.equal(s2.max_clips, 30);
  assert.equal(r2.data.job.n, 30);
  jobs = (await api("jobs")).data.jobs;
  assert.deepEqual(jobs.map((j) => j.id), [r2.data.job.id, r.data.job.id]);
  assert.equal(jobs[0].mode, "run");
});

test("cleanSettings keeps sane bounds", () => {
  assert.deepEqual(cleanSettings({ min_len: 2, max_len: 500, max_clips: 0, layout: "x" }),
    { min_len: 5, max_len: 180, max_clips: 1, lang: "en", layout: "crop" });
  assert.equal(cleanSettings({ min_len: 60, max_len: 30 }).max_len, 65);
});

test("clips are stored from Actions, listed, built and removed", async () => {
  const { env, calls, api } = setup();
  await api("add", { login: "lacy" });
  const secret = await sha256hex(`report:${BOT}`);
  const post = (body, sec = secret) => worker.fetch(new Request("https://w.example/clip", {
    method: "POST", headers: { "X-Report-Secret": sec, "content-type": "application/json" }, body: JSON.stringify(body),
  }), env, {});
  const rec = { id: "job12301", login: "lacy", display: "Lacy", kind: "cut", video_id: "2001", vod: true, n: 1,
    win: [100, 160], sel: [115, 145], src: [1920, 1080], quote: "no way", why: "чат ×4", score: 3.24,
    msg: 55, thumb: "TH1", evil: "<script>" };
  assert.equal((await post(rec, "bad")).status, 403);
  assert.equal((await post({ ...rec, id: "BAD ID" })).status, 400);
  await post(rec);
  await post({ ...rec, id: "job12302", vod: false, kind: "top", url: "javascript:alert(1)" });
  let clips = (await api("clips")).data.clips;
  assert.deepEqual(clips.map((c) => c.id), ["job12302", "job12301"]);
  assert.equal(clips[1].score, 3.2);
  assert.equal(clips[1].evil, undefined);
  assert.equal(clips[0].url, "");

  // превью — через getFile Telegram
  const base = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/getFile")) return Response.json({ ok: true, result: { file_path: "thumbs/a.jpg" } });
    if (u.includes("/file/bot")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
    return base(url, init);
  };
  const th = await worker.fetch(new Request("https://w.example/api/thumb?id=job12301", {
    headers: { "X-Init-Data": "" },
  }), env, {});
  assert.equal(th.status, 401, "превью тоже только владельцу");
  const ok = await worker.fetch(new Request("https://w.example/api/thumb?id=job12301", {
    headers: { "X-Init-Data": initData(42) },
  }), env, {});
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/jpeg");
  assert.deepEqual([...new Uint8Array(await ok.arrayBuffer())], [1, 2, 3]);
  const { status } = await api("thumb?id=nope");
  assert.equal(status, 404);
  globalThis.fetch = base;

  // сборка: только внутри сырого фрагмента, запись нужна
  calls.length = 0;
  assert.equal((await api("build", { id: "job12302", start: 0, end: 10 })).status, 400, "нет записи");
  assert.equal((await api("build", { id: "job12301", start: 90, end: 120 })).status, 400, "за краем фрагмента");
  assert.equal((await api("build", { id: "job12301", start: 120, end: 121 })).status, 400, "короче 3 с");
  assert.equal((await api("build", { id: "zzz999", start: 120, end: 130 })).status, 404);
  const b = await api("build", { id: "job12301", start: 114, end: 146, format: "crop", frame: 0.3, zoom: 5,
    text: "  Чат   не поверил  ", style: { bg: "black", opacity: 70, weight: 900, outline: 2, pos: "bottom", color: "pink" } });
  const shaped = (await import("../src/index.js")).cleanStyle({ px: 9, py: "0.5", rad: -1, lh: "x" });
  assert.deepEqual([shaped.px, shaped.py, shaped.rad, shaped.lh], [3, 0.5, 0, 1.22]);
  assert.equal(b.status, 200);
  assert.equal(b.data.job.mode, "build");
  assert.equal(b.data.job.clip, "job12301");
  const s = JSON.parse(calls.find((c) => c.url.includes("/dispatches")).body.inputs.settings);
  assert.equal(s.mode, "build");
  assert.equal(s.ui_lang, "ru");
  assert.deepEqual(s.build, { id: "job12301", video_id: "2001", start: 114, end: 146, format: "crop", frame: 0.3, zoom: 3, bx: 0.5, split: null, cam: null,
    text: "Чат не поверил", style: { bg: "black", opacity: 70, color: "black", weight: 900, outline: 2, font: "tiktok", pos: "bottom", y: null,
      px: 0.6, py: 0.34, rad: 0.38, lh: 1.22 },
    display: "Lacy", msg: 55, skips: [], bauto: false });

  // готовый клип отмечается в записи
  await post({ id: "job12301", built: { format: "crop", text: "Чат не поверил", start: 114, end: 146, msg: 60, thumb: "TH2" } });
  clips = (await api("clips")).data.clips;
  assert.equal(clips[1].built.thumb, "TH2");
  await post(rec); // повторный отчёт не стирает сборку
  assert.equal((await api("clips")).data.clips[1].built.msg, 60);

  await api("clip-remove", { id: "job12302" });
  assert.deepEqual((await api("clips")).data.clips.map((c) => c.id), ["job12301"]);
});

test("language switch changes bot texts, commands and job settings", async () => {
  const { env, calls, api } = setup();
  assert.equal((await api("state")).data.lang, "ru");
  calls.length = 0;
  const r = await api("lang", { lang: "en" });
  assert.equal(r.data.lang, "en");
  const cmds = calls.find((c) => c.url.includes("/setMyCommands"));
  assert.equal(cmds.body.commands[0].description, "Open the app");
  assert.equal(cmds.body.scope.chat_id, 42);
  assert.equal((await api("state")).data.lang, "en");
  assert.equal((await api("run", { login: "nobody", n: 3 })).data.error, "The streamer is not in the list");
  await api("add", { login: "lacy" });
  calls.length = 0;
  await api("run", { login: "lacy", n: 3 });
  assert.equal(JSON.parse(calls.find((c) => c.url.includes("/dispatches")).body.inputs.settings).ui_lang, "en");

  const secret = await sha256hex(`tg-webhook:${BOT}`);
  calls.length = 0;
  await worker.fetch(new Request("https://w.example/telegram", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify({ message: { text: "/help", chat: { id: 42 }, from: { id: 42 } } }),
  }), env, {});
  const sent = calls.find((c) => c.url.includes("/sendMessage"));
  assert.match(sent.body.text, /Twitch stream clipper/);
  assert.equal(sent.body.reply_markup.inline_keyboard[0][0].text, "Open the app");
  assert.equal((await api("lang", { lang: "de" })).data.lang, "ru", "только ru и en");
});

test("clip previews: upload from Actions, signed links, video with ranges", async () => {
  const { env, api } = setup();
  const secret = await sha256hex(`report:${BOT}`);
  const up = (id, kind, bytes, sec = secret) => worker.fetch(new Request(`https://w.example/media?id=${id}&kind=${kind}`, {
    method: "POST", headers: { "X-Report-Secret": sec }, body: bytes,
  }), env, {});
  const video = new Uint8Array(1000).map((_, i) => i % 256);
  assert.equal((await up("job12301", "v", video, "bad")).status, 403);
  assert.equal((await up("job12301", "x", video)).status, 400);
  assert.equal((await up("job12301", "v", video)).status, 200);
  assert.equal((await up("job12301", "p", new Uint8Array([9, 9]))).status, 200);
  assert.equal(env.STATE.opts["media:v:job12301"].expirationTtl, 30 * 86400);
  await worker.fetch(new Request("https://w.example/clip", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify({
      id: "job12301", login: "lacy", video_id: "1", vod: true, win: [0, 60], sel: [15, 45], pv: true, pp: true,
      track: [[0, 0.5], [0.5, 1.7]], pv_off: 15 }),
  }), env, {});
  const c = (await api("clips")).data.clips[0];
  assert.deepEqual(c.track, [[0, 0.5], [0.5, 1]]);
  assert.equal(c.pv_off, 15);
  assert.match(c.mv, /^\/m\/job12301\/v\?k=[0-9a-f]{32}$/);
  const get = (path, headers = {}) => worker.fetch(new Request("https://w.example" + path, { headers }), env, {});
  assert.equal((await get("/m/job12301/v?k=wrong")).status, 403);
  assert.equal((await get(c.mv.replace("/v?", "/p?"))).status, 403, "подпись своя для видео и картинки");
  const full = await get(c.mv);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("accept-ranges"), "bytes");
  assert.equal((await full.arrayBuffer()).byteLength, 1000);
  const part = await get(c.mv, { Range: "bytes=10-19" });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 10-19/1000");
  assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal((await get(c.mv, { Range: "bytes=990-" })).headers.get("content-range"), "bytes 990-999/1000");
  assert.equal((await get(c.mv, { Range: "bytes=5000-" })).status, 416);
  const pic = await get(c.mp);
  assert.equal(pic.headers.get("content-type"), "image/jpeg");

  await api("clip-remove", { id: "job12301" });
  assert.equal(await env.STATE.get("media:v:job12301"), null);
});

test("AI idea: video goes to Gemini, answer is cleaned, mapped to stream time and cached", async () => {
  const { env, api } = setup();
  assert.equal((await api("ai", { id: "job12301" })).status, 400, "без ключа — понятная ошибка");
  assert.equal((await api("ai", { id: "zzz" })).status, 400);
  env.GEMINI_API_KEY = "gk";
  const secret = await sha256hex(`report:${BOT}`);
  await worker.fetch(new Request("https://w.example/media?id=job12301&kind=v", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: new Uint8Array(500) }), env, {});
  await worker.fetch(new Request("https://w.example/clip", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify({
      id: "job12301", login: "lacy", display: "Lacy", video_id: "1", vod: true, win: [1000, 1060], sel: [1015, 1045], pv: true, pv_off: 2,
      quote: "no way", stream_title: "VEGAS" }) }), env, {});
  const prev = globalThis.fetch, g = [];
  let answer = { start: 5, end: 30.04, titles: ['"Он не поверил 😱" #fyp', "", "Вторая"], format: "zzz", pos: "bottom", what: "Лейси в шоке", why: "реакция" };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.includes("googleapis")) return prev(url, init);
    g.push({ u, init });
    if (u.includes("/upload/v1beta/files")) return new Response("{}", { headers: { "x-goog-upload-url": "https://generativelanguage.googleapis.com/up/1" } });
    if (u.endsWith("/up/1")) return Response.json({ file: { name: "files/f1", uri: "https://gf/f1", state: "ACTIVE" } });
    if (u.includes("gemini-flash-latest")) return new Response("{}", { status: 404 });
    if (u.includes(":generateContent")) return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
    return new Response("{}");
  };
  try {
    const r = await api("ai", { id: "job12301" });
    assert.equal(r.status, 200);
    const a = r.data.ai;
    assert.deepEqual([a.start, a.end], [1007, 1032], "время превью + начало окна + сдвиг превью");
    assert.deepEqual(a.titles, ["Он не поверил 😱", "Вторая"]);
    assert.equal(a.format, "crop");
    assert.equal(a.pos, "bottom");
    assert.equal(a.model, "gemini-2.5-flash");
    assert.ok(g.some((x) => x.init.method === "DELETE"), "файл убран из Gemini");
    const gen = g.find((x) => x.u.includes("gemini-2.5-flash"));
    const sent = JSON.parse(gen.init.body);
    assert.equal(sent.contents[0].parts[0].file_data.file_uri, "https://gf/f1");
    assert.match(sent.contents[0].parts[1].text, /English/, "заголовки на языке стримера");
    assert.equal(gen.init.headers["x-goog-api-key"], "gk");
    // второй раз — из памяти, без Gemini
    const n = g.length;
    assert.deepEqual((await api("ai", { id: "job12301" })).data.ai.titles, a.titles);
    assert.equal(g.length, n);
    assert.equal((await api("clips")).data.clips[0].ai.what, "Лейси в шоке");
    // лимит — понятное сообщение
    globalThis.fetch = async (url, init = {}) => String(url).includes(":generateContent")
      ? Response.json({ error: { message: "Resource exhausted" } }, { status: 429 })
      : String(url).includes("/upload/") ? new Response("{}", { headers: { "x-goog-upload-url": "https://generativelanguage.googleapis.com/up/1" } })
      : String(url).endsWith("/up/1") ? Response.json({ file: { name: "files/f1", uri: "u", state: "ACTIVE" } }) : prev(url, init);
    const lim = await api("ai", { id: "job12301", refresh: true });
    assert.equal(lim.status, 200, "ответ потоком: ошибка внутри JSON");
    assert.match(lim.data.error, /Gemini/);
  } finally {
    globalThis.fetch = prev;
  }
});

test("keepAlive: answers at once, sends spaces while working, then JSON", async () => {
  const r = keepAlive(() => new Promise((ok) => setTimeout(() => ok({ ok: true, n: 1 }), 120)), 30);
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.match(text, /^ {3,}\{/);
  assert.deepEqual(JSON.parse(text), { ok: true, n: 1 });
  const bad = await keepAlive(async () => { throw new Error("boom"); }).json();
  assert.equal(bad.error, "boom");
});

test("webcam + screen: clip keeps the found webcam, build takes the layout", async () => {
  const { env, api, calls } = setup();
  const secret = await sha256hex(`report:${BOT}`);
  await worker.fetch(new Request("https://w.example/clip", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify({
      id: "job77701", login: "tarik", video_id: "5", vod: true, win: [0, 60], sel: [10, 40], cam: [0, 0.108, 0.231, 0.267] }) }), env, {});
  assert.deepEqual((await api("clips")).data.clips[0].cam, [0, 0.108, 0.231, 0.267]);
  const r = await api("build", { id: "job77701", start: 10, end: 40, format: "split",
    split: { r: 0.9, cam: [0, 0.1, 0.23], game: [0.25, -1, "0.5"] } });
  assert.equal(r.status, 200);
  const s = JSON.parse(calls.filter((c) => c.url.includes("/dispatches")).pop().body.inputs.settings);
  assert.equal(s.build.format, "split");
  assert.deepEqual(s.build.split, { r: 0.7, cam: [0, 0.1, 0.23], game: [0.25, 0, 0.5] });
  assert.deepEqual(s.build.cam, [0, 0.108, 0.231, 0.267]);
});

test("webcam by AI: frame goes to Gemini, box is cleaned, saved, refined box kept", async () => {
  const { cleanCam } = await import("../src/ai.js");
  assert.deepEqual(cleanCam({ found: true, box_2d: [100, 0, 400, 300] }), [0, 0.1, 0.3, 0.3]);
  assert.equal(cleanCam({ found: false, box_2d: [100, 0, 400, 300] }), null);
  assert.equal(cleanCam({ found: true, box_2d: [0, 0, 1000, 1000] }), null, "весь кадр — не вебка");
  assert.equal(cleanCam({ found: true, box_2d: [1, 2] }), null);
  const { env, api } = setup();
  env.GEMINI_API_KEY = "gk";
  const secret = await sha256hex(`report:${BOT}`);
  await worker.fetch(new Request("https://w.example/media?id=job77702&kind=p", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: new Uint8Array([1, 2, 3]) }), env, {});
  await worker.fetch(new Request("https://w.example/clip", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify({
      id: "job77702", login: "tarik", video_id: "5", vod: true, win: [0, 60], sel: [10, 40], pp: true }) }), env, {});
  const prev = globalThis.fetch, g = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.includes(":generateContent")) return prev(url, init);
    g.push(JSON.parse(init.body));
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ found: true, box_2d: [108, 0, 375, 290] }) }] } }] });
  };
  try {
    const r = await api("cam", { id: "job77702" });
    assert.deepEqual(r.data.cam, [0, 0.108, 0.29, 0.267]);
    assert.equal(g[0].contents[0].parts[0].inline_data.mime_type, "image/jpeg");
    assert.equal(g[0].contents[0].parts[0].inline_data.data, "AQID");
    assert.deepEqual((await api("clips")).data.clips[0].cam, [0, 0.108, 0.29, 0.267]);
    await api("cam", { id: "job77702" });
    assert.equal(g.length, 1, "второй раз — из памяти");
    assert.equal((await api("cam", { id: "job77702", set: [0, 0.1, 2, 0.3] })).status, 400);
    assert.deepEqual((await api("cam", { id: "job77702", set: [0, 0.1056, 0.2625, 0.2667] })).data.cam, [0, 0.1056, 0.2625, 0.2667]);
    assert.deepEqual((await api("clips")).data.clips[0].cam, [0, 0.1056, 0.2625, 0.2667]);
  } finally {
    globalThis.fetch = prev;
  }
});

test("learning: TikTok link or video → Actions → AI studies it → taste goes into every idea", async () => {
  const { env, api, calls } = setup();
  const tgSecret = await sha256hex(`tg-webhook:${BOT}`);
  const say = (message) => worker.fetch(new Request("https://w.example/telegram", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": tgSecret },
    body: JSON.stringify({ message: { chat: { id: 42 }, from: { id: 42 }, ...message } }) }), env, {});
  await say({ text: "https://vm.tiktok.com/ZMabc123/" });
  assert.match(calls.filter((c) => c.url.includes("/sendMessage")).pop().body.text, /GEMINI_API_KEY|Gemini/, "без ключа — понятный ответ");
  env.GEMINI_API_KEY = "gk";
  calls.length = 0;
  await say({ text: "глянь https://vm.tiktok.com/ZMabc123/" });
  const d = calls.find((c) => c.url.includes("/dispatches"));
  assert.match(d.url, /workflows\/learn\.yml\/dispatches$/);
  const ref = JSON.parse(d.body.inputs.ref);
  assert.equal(ref.url, "https://vm.tiktok.com/ZMabc123/");
  assert.equal(d.body.inputs.report_url, "https://w.example/report");
  assert.match(calls.find((c) => c.url.includes("/sendMessage")).body.text, /образец/);
  await say({ video: { file_id: "F1", file_size: 1000 } });
  const ref2 = JSON.parse(calls.filter((c) => c.url.includes("/dispatches")).pop().body.inputs.ref);
  assert.equal(ref2.file_id, "F1");
  calls.length = 0;
  await say({ video: { file_id: "F2", file_size: 30 * 1024 * 1024 } });
  assert.ok(!calls.some((c) => c.url.includes("/dispatches")), "больше 20 МБ бот скачать не может");
  // повтор той же ссылки
  assert.equal((await api("learn", { url: "https://vm.tiktok.com/ZMabc123/" })).status, 400);
  assert.equal((await api("learn", { url: "https://example.com/x" })).status, 400);

  // Actions прислали ролик → ИИ разобрал
  const secret = await sha256hex(`report:${BOT}`);
  assert.equal((await worker.fetch(new Request(`https://w.example/ref?id=${ref.id}`, { method: "POST", body: new Uint8Array(10) }), env, {})).status, 403);
  const prev = globalThis.fetch;
  let answer = { layout: "split", cam_share: 0.38, length: 22, hook: "HE DIDN'T EXPECT THIS 💀", hook_case: "upper", plate: "white", text_color: "black",
    outline: "none", position: "middle", title_y: 0.4, subtitles: true, notes: "старт сразу с действия", summary: "Реакция стримера на проигрыш" };
  const gen = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.includes("googleapis")) return prev(url, init);
    if (u.includes("/upload/v1beta/files")) return new Response("{}", { headers: { "x-goog-upload-url": "https://generativelanguage.googleapis.com/up/1" } });
    if (u.endsWith("/up/1")) return Response.json({ file: { name: "files/f1", uri: "https://gf/f1", state: "ACTIVE" } });
    if (u.includes(":generateContent")) {
      gen.push(JSON.parse(init.body));
      const isIdea = JSON.stringify(gen.at(-1)).includes("Tasks:");
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(isIdea ? { start: 1, end: 20, titles: ["X"], format: "split", pos: "top", what: "w", why: "y" } : answer) }] } }] });
    }
    return new Response("{}");
  };
  try {
    calls.length = 0;
    const r = await (await worker.fetch(new Request(`https://w.example/ref?id=${ref.id}`, {
      method: "POST", headers: { "X-Report-Secret": secret }, body: new Uint8Array(100) }), env, {})).json();
    assert.equal(r.ok, true);
    assert.equal(r.a.layout, "split");
    assert.match(calls.find((c) => c.url.includes("/sendMessage")).body.text, /Реакция стримера/);
    // ошибка скачивания второго
    await worker.fetch(new Request(`https://w.example/ref?id=${ref2.id}&error=${encodeURIComponent("не скачалось")}`, {
      method: "POST", headers: { "X-Report-Secret": secret }, body: "" }), env, {});
    let L = (await api("learn", {})).data;
    assert.deepEqual(L.refs.map((x) => x.status), ["error", "ok"]);
    assert.equal(L.taste.n, 1);
    assert.equal(L.taste.layout, "split");
    assert.equal(L.taste.upper, true);
    assert.equal(L.taste.cam_share, 0.38);
    assert.equal((await api("state")).data.taste.n, 1);
    L = (await api("learn", { rules: "  клип 15–25 с,\n начинать с действия " })).data;
    assert.equal(L.rules, "клип 15–25 с, начинать с действия");

    // идея ИИ учитывает образцы и правила
    await worker.fetch(new Request("https://w.example/clip", {
      method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify({
        id: "job88801", login: "tarik", video_id: "5", vod: true, win: [0, 60], sel: [10, 40] }) }), env, {});
    await api("ai", { id: "job88801" });
    const prompt = gen.at(-1).contents[0].parts.at(-1).text;
    assert.match(prompt, /1 reference short/);
    assert.match(prompt, /HE DIDN'T EXPECT THIS/);
    assert.match(prompt, /ALL CAPS/);
    assert.match(prompt, /начинать с действия/);
    // удалить образец
    L = (await api("learn", { remove: ref.id })).data;
    assert.equal(L.taste, null);
  } finally {
    globalThis.fetch = prev;
  }
});

test("cut follows the speech: starts at the action, never ends mid-sentence, stays inside the fragment", async () => {
  const { sentences, snapCut } = await import("../src/ai.js");
  // как в присланном клипе: тишина, «Whoa», «Holy shit», потом говорит
  const words = [[7.68, 7.94, "Whoa."], [14.92, 15.4, "Holy"], [15.4, 15.8, "shit."], [17.8, 18.2, "This"], [18.2, 18.5, "is"],
    [18.5, 18.7, "the"], [18.7, 19.0, "Bahamas,"], [19.0, 19.2, "chat."], [31.22, 31.5, "Well,"], [31.5, 32.0, "I"], [32.0, 33.66, "streamed"],
    [34.06, 34.5, "but"], [34.5, 35.0, "now"], [35.0, 35.68, "staying"], [35.9, 36.4, "here."]];
  assert.equal(sentences(words).length, 4, "«Well, I streamed» и «but now staying here.» — одна фраза: пауза короткая");
  assert.deepEqual(snapCut(words, 18.4, 30, 40), { start: 17.55, end: 30 }, "фраза уже началась — берём её с начала");
  assert.deepEqual(snapCut(words, 7.5, 34.8, 40), { start: 7.5, end: 36.8 }, "конец посреди фразы — договариваем");
  assert.deepEqual(snapCut(words, 7.5, 34.8, 36.5), { start: 7.5, end: 19.6 }, "фраза уходит за край — заканчиваем на предыдущей");
  assert.deepEqual(snapCut(null, 1, 9, 10), { start: 1, end: 9 });

  const { env, api } = setup();
  env.GEMINI_API_KEY = "gk";
  const secret = await sha256hex(`report:${BOT}`);
  await worker.fetch(new Request("https://w.example/media?id=job99901&kind=w", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify(words) }), env, {});
  await worker.fetch(new Request("https://w.example/clip", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify({
      id: "job99901", login: "lacy", video_id: "1", vod: true, win: [1000, 1040], sel: [1010, 1030], pw: true }) }), env, {});
  const prev = globalThis.fetch;
  let gen = null;
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).includes(":generateContent")) return prev(url, init);
    gen = JSON.parse(init.body);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ start: 7, end: 34.8, titles: ["t"], format: "crop", pos: "top",
      what: "w", why: "y", cut_pauses: ["p1", "p3", "p99"], pause_note: "после «Holy shit» показывают остров" }) }] } }] });
  };
  try {
    const a = (await api("ai", { id: "job99901" })).data.ai;
    assert.deepEqual([a.start, a.end], [1007, 1036.8], "договорил фразу, внутри фрагмента");
    const prompt = gen.contents[0].parts.at(-1).text;
    assert.match(prompt, /\[14\.9–15\.8\] Holy shit\./, "ИИ видит точные секунды фраз");
    assert.match(prompt, /No dead air at the start/);
    assert.equal((await api("build", { id: "job99901", start: 990, end: 1030, format: "crop" })).status, 400, "за край фрагмента нельзя");

    // паузы: ИИ видит список и сам решает, что вырезать; по краям остаётся немного тишины
    assert.match(prompt, /p2: 15\.8–17\.8 \(2\.0 s\)/);
    assert.match(prompt, /keep it when something important is shown/);
    assert.deepEqual(a.skips, [[1008.19, 1014.67], [1019.45, 1030.97]]);
    assert.equal(a.kept, 1);
    assert.match(a.pause_note, /остров/);
    const calls = [];
    globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), body: init.body }); return prev(url, init); };
    const b = await api("build", { id: "job99901", start: a.start, end: a.end, format: "crop",
      skips: [[1019.45, 1030.97], [1008.19, 1014.67], [1000, 1000.1], [1050, 1060], "x"] });
    assert.equal(b.status, 200);
    const sent = JSON.parse(JSON.parse(calls.find((c) => c.url.includes("/dispatches")).body).inputs.settings).build;
    assert.deepEqual(sent.skips, [[1008.19, 1014.67], [1019.45, 1030.97]], "по порядку, внутри клипа, без мусора");
    assert.equal((await api("build", { id: "job99901", start: 1007, end: 1012, format: "crop", skips: [[1007.5, 1011]] })).status, 400,
      "после вырезки меньше 3 с");
  } finally {
    globalThis.fetch = prev;
  }
});



test("Gemini overloaded: waits and retries, then takes another model; failed reference can be retried", async () => {
  const ai = await import("../src/ai.js");
  const realSleep = ai._timing.sleep;
  ai._timing.sleep = async () => {};
  const { env, api, calls } = setup();
  env.GEMINI_API_KEY = "gk";
  const prev = globalThis.fetch, hits = [];
  let mode = "busy-then-ok";
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.includes(":generateContent")) return prev(url, init);
    hits.push(u.match(/models\/([^:]+)/)[1]);
    const busy = Response.json({ error: { message: "This model is currently experiencing high demand." } }, { status: 503 });
    if (mode === "all-busy" || u.includes("gemini-flash-latest")) return busy;
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ found: false }) }] } }] });
  };
  try {
    assert.equal(await ai.aiCam(env, new Uint8Array([1])), null);
    assert.deepEqual(hits, ["gemini-flash-latest", "gemini-flash-latest", "gemini-flash-latest", "gemini-2.5-flash"]);
    mode = "all-busy";
    await assert.rejects(ai.aiCam(env, new Uint8Array([1])), (e) => e.busy === true);

    // образец упал из-за перегрузки → понятный текст и «Повторить»
    const secret = await sha256hex(`report:${BOT}`);
    await api("learn", { url: "https://vm.tiktok.com/ZGd44R1G7/" });
    const id = (await api("learn", {})).data.refs[0].id;
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes("/upload/v1beta/files")) return new Response("{}", { headers: { "x-goog-upload-url": "https://generativelanguage.googleapis.com/up/1" } });
      if (u.endsWith("/up/1")) return Response.json({ file: { name: "files/f1", uri: "u", state: "ACTIVE" } });
      if (u.includes(":generateContent")) return Response.json({ error: { message: "high demand" } }, { status: 503 });
      return prev(url, init);
    };
    await worker.fetch(new Request(`https://w.example/ref?id=${id}`, { method: "POST", headers: { "X-Report-Secret": secret }, body: new Uint8Array(10) }), env, {});
    let L = (await api("learn", {})).data;
    assert.equal(L.refs[0].status, "error");
    assert.match(L.refs[0].error, /Google/);
    calls.length = 0;
    L = (await api("learn", { retry: id })).data;
    assert.equal(L.refs.length, 1, "старая неудачная запись заменена новой");
    assert.equal(L.refs[0].status, "wait");
    assert.equal(JSON.parse(calls.find((c) => c.url.includes("learn.yml")).body.inputs.ref).url, "https://vm.tiktok.com/ZGd44R1G7/");
  } finally {
    globalThis.fetch = prev;
    ai._timing.sleep = realSleep;
  }
});

test("cancel from the Now tab: stops the GitHub run, also one still waiting in the queue", async () => {
  const { env, calls, api } = setup();
  await api("add", { login: "lacy" });
  const secret = await sha256hex(`report:${BOT}`);
  const prog = (body) => worker.fetch(new Request("https://w.example/progress", {
    method: "POST", headers: { "X-Report-Secret": secret, "content-type": "application/json" }, body: JSON.stringify(body),
  }), env, {});
  const prev = globalThis.fetch;
  let runs = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith("/cancel")) { calls.push({ url: u }); return new Response(null, { status: 202 }); }
    if (u.includes("/workflows/process.yml/runs")) return Response.json({ workflow_runs: runs });
    return prev(url, init);
  };
  try {
    // запуск уже идёт и прислал свой номер
    const a = (await api("run", { login: "lacy", n: 5 })).data.job;
    await prog({ job_id: a.id, status: "running", run_id: "777", steps: [{ name: "Чат", state: "active" }] });
    calls.length = 0;
    const r = await api("job-cancel", { id: a.id });
    assert.equal(r.status, 200);
    assert.equal(r.data.job.status, "cancelled");
    assert.deepEqual(calls.map((c) => c.url), ["https://api.github.com/repos/o/r/actions/runs/777/cancel"]);
    // поздний отчёт не возвращает задачу в работу
    await prog({ job_id: a.id, status: "running", run_id: "777" });
    assert.equal((await api("jobs")).data.jobs.find((j) => j.id === a.id).status, "cancelled");

    // ещё в очереди: номера нет — ищем запуск этого стримера, созданный после задачи
    const b = (await api("run", { login: "lacy", n: 5 })).data.job;
    const at = (ms) => new Date(b.created + ms).toISOString();
    runs = [
      { id: 1, status: "completed", display_title: "clips: lacy", created_at: at(2000) },
      { id: 2, status: "queued", display_title: "clips: other", created_at: at(2000) },
      { id: 3, status: "queued", display_title: "clips: lacy", created_at: at(-60000) },
      { id: 4, status: "queued", display_title: "clips: lacy", created_at: at(3000) },
    ];
    calls.length = 0;
    assert.equal((await api("job-cancel", { id: b.id })).data.job.status, "cancelled");
    assert.deepEqual(calls.map((c) => c.url), ["https://api.github.com/repos/o/r/actions/runs/4/cancel"]);

    // запуск ещё не появился: задача помечена, а запуск остановится, как только о себе сообщит
    const c = (await api("run", { login: "lacy", n: 5 })).data.job;
    runs = [];
    calls.length = 0;
    assert.equal((await api("job-cancel", { id: c.id })).data.job.status, "cancelled");
    assert.equal(calls.length, 0);
    assert.equal(await (await prog({ job_id: c.id, status: "running", run_id: "901" })).text(), "cancelled");
    assert.deepEqual(calls.map((x) => x.url), ["https://api.github.com/repos/o/r/actions/runs/901/cancel"]);

    assert.equal((await api("job-cancel", { id: "nojob123" })).status, 404);
  } finally {
    globalThis.fetch = prev;
  }
});

test("clips can be removed in bulk, with their video, poster and words", async () => {
  const { env, api } = setup();
  await api("add", { login: "lacy" });
  const secret = await sha256hex(`report:${BOT}`);
  for (const id of ["job50001", "job50002", "job50003"]) {
    await worker.fetch(new Request("https://w.example/clip", {
      method: "POST", headers: { "X-Report-Secret": secret, "content-type": "application/json" },
      body: JSON.stringify({ id, login: "lacy", display: "Lacy", kind: "cut", video_id: "1", vod: true, n: 1, win: [0, 60] }),
    }), env, {});
    for (const k of ["v", "p", "w"]) await env.STATE.put(`media:${k}:${id}`, "x");
  }
  const r = await api("clip-remove", { ids: ["job50001", "job50003", "BAD ID"] });
  assert.equal(r.data.removed, 2);
  assert.deepEqual((await api("clips")).data.clips.map((c) => c.id), ["job50002"]);
  assert.equal(await env.STATE.get("media:v:job50001"), null);
  assert.equal(await env.STATE.get("media:w:job50003"), null);
  assert.equal(await env.STATE.get("media:p:job50002"), "x");
});

test("AI titles: 3 texts for the chosen part, prompt has its times and the current text", async () => {
  const { env, api } = setup();
  assert.equal((await api("ai-titles", { id: "job12301" })).status, 400, "без ключа — понятная ошибка");
  env.GEMINI_API_KEY = "gk";
  const secret = await sha256hex(`report:${BOT}`);
  await worker.fetch(new Request("https://w.example/clip", {
    method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify({
      id: "job12301", login: "lacy", display: "Lacy", video_id: "1", vod: true, win: [1000, 1060], sel: [1015, 1045], stream_title: "VEGAS" }) }), env, {});
  const prev = globalThis.fetch, g = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.includes("googleapis")) return prev(url, init);
    g.push({ u, init });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ titles: ["Он не поверил #fyp", "«Да ладно»", "", "Третий", "Четвёртый"] }) }] } }] });
  };
  try {
    const r = await api("ai-titles", { id: "job12301", start: 1010, end: 1030, current: "старый" });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.titles, ["Он не поверил", "Да ладно", "Третий"]);
    const sent = JSON.parse(g[0].init.body);
    assert.equal(sent.generationConfig.responseSchema.required[0], "titles");
    assert.match(sent.contents[0].parts[0].text, /старый/);
    assert.match(sent.contents[0].parts[0].text, /VEGAS/);
    assert.equal((await api("clips")).data.clips[0].ai, undefined, "монтаж не трогается");
  } finally {
    globalThis.fetch = prev;
  }
});
