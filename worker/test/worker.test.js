// Тесты Worker без сети: Telegram, GitHub и Twitch подменяются заглушкой fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { parseTwitchLogins, applySetting, sha256hex, DEFAULT_SETTINGS, shouldAutoRun, autoRun, parseTwitchDuration } from "../src/index.js";

class MemKV {
  constructor() { this.m = new Map(); }
  async get(k, type) { const v = this.m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; }
  async put(k, v) { this.m.set(k, v); }
  async delete(k) { this.m.delete(k); }
}

function setup() {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body && typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ url: String(url), body });
    if (String(url).includes("/dispatches")) return new Response(null, { status: 204 });
    if (String(url).includes("/runs")) return Response.json({ workflow_runs: [
      { status: "in_progress", display_title: "clips: xqc", html_url: "https://x" },
    ] });
    return Response.json({ ok: true, result: {} });
  };
  const env = {
    STATE: new MemKV(), TELEGRAM_BOT_TOKEN: "123:abc", TELEGRAM_OWNER_ID: "42",
    GH_DISPATCH_TOKEN: "ghp", GITHUB_REPO: "o/r", GITHUB_REF: "main",
  };
  return { env, calls };
}

async function tgUpdate(env, update) {
  const secret = await sha256hex(`tg-webhook:${env.TELEGRAM_BOT_TOKEN}`);
  return worker.fetch(new Request("https://w.example/telegram", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify(update),
  }), env, {});
}
const msg = (text, from = 42) => ({ message: { text, chat: { id: from }, from: { id: from } } });

test("parseTwitchLogins", () => {
  assert.deepEqual(parseTwitchLogins("https://www.twitch.tv/StableRonaldo и twitch.tv/lacy?x=1"), ["stableronaldo", "lacy"]);
  assert.deepEqual(parseTwitchLogins("twitch.tv/videos/123"), []);
});

test("applySetting clamps", () => {
  let s = applySetting({}, "min_len", "-5");
  assert.equal(s.min_len, 10);
  s = applySetting({ min_len: 55, max_len: 60 }, "min_len", "+5");
  assert.equal(s.min_len, 55);
  s = applySetting({}, "layout", "next");
  assert.equal(s.layout, "blur");
  s = applySetting({ max_clips: 30 }, "max_clips", "+1");
  assert.equal(s.max_clips, 30);
});

test("wrong secret is rejected, stranger ignored", async () => {
  const { env, calls } = setup();
  const r = await worker.fetch(new Request("https://w.example/telegram", { method: "POST", body: "{}" }), env, {});
  assert.equal(r.status, 403);
  await tgUpdate(env, msg("twitch.tv/xqc", 999));
  assert.equal(calls.length, 0);
  assert.equal(await env.STATE.get("streamers"), null);
});

test("add, list toggle, run, status", async () => {
  const { env, calls } = setup();
  await tgUpdate(env, msg("https://twitch.tv/xQc"));
  let st = await env.STATE.get("streamers", "json");
  assert.equal(st.xqc.enabled, true);
  assert.deepEqual(st.xqc.settings, DEFAULT_SETTINGS);

  await tgUpdate(env, { callback_query: { id: "1", from: { id: 42 }, data: "t|xqc", message: { chat: { id: 42 }, message_id: 5 } } });
  st = await env.STATE.get("streamers", "json");
  assert.equal(st.xqc.enabled, false);

  await tgUpdate(env, { callback_query: { id: "2", from: { id: 42 }, data: "s|xqc|max_clips|+1", message: { chat: { id: 42 }, message_id: 6 } } });
  st = await env.STATE.get("streamers", "json");
  assert.equal(st.xqc.settings.max_clips, 9);

  calls.length = 0;
  await tgUpdate(env, msg("/run xqc"));
  const d = calls.find((c) => c.url.includes("/dispatches"));
  assert.ok(d, "dispatch called");
  assert.equal(d.url, "https://api.github.com/repos/o/r/actions/workflows/process.yml/dispatches");
  assert.equal(d.body.inputs.streamer, "xqc");
  assert.equal(JSON.parse(d.body.inputs.settings).max_clips, 9);
  assert.equal(d.body.inputs.report_url, "https://w.example/report");

  calls.length = 0;
  await tgUpdate(env, msg("/run")); // xqc выключен → ничего не запускаем
  assert.ok(!calls.some((c) => c.url.includes("/dispatches")));

  const secret = await sha256hex(`report:${env.TELEGRAM_BOT_TOKEN}`);
  await worker.fetch(new Request("https://w.example/report", { method: "POST", headers: { "X-Report-Secret": secret }, body: JSON.stringify({ clips: 3 }) }), env, {});
  calls.length = 0;
  await tgUpdate(env, msg("/status"));
  const sent = calls.find((c) => c.url.endsWith("/sendMessage"));
  assert.match(sent.body.text, /клипов отправлено: 3/);
  assert.match(sent.body.text, /clips: xqc/);
});

test("/top5 asks for the top-5 viewer clips horizontally without changing saved settings", async () => {
  const { env, calls } = setup();
  await tgUpdate(env, msg("twitch.tv/lacy"));
  calls.length = 0;
  await tgUpdate(env, msg("/top5 lacy"));
  const d = calls.find((c) => c.url.includes("/dispatches"));
  const s = JSON.parse(d.body.inputs.settings);
  assert.equal(s.max_clips, 5);
  assert.equal(s.mode, "top");
  assert.equal(s.layout, "original");
  assert.equal(s.min_len, 15);
  const saved = (await env.STATE.get("streamers", "json")).lacy.settings;
  assert.equal(saved.layout, "crop");
  assert.equal(saved.max_clips, 8);

  calls.length = 0;
  await tgUpdate(env, msg("/run lacy 12"));
  const r = JSON.parse(calls.find((c) => c.url.includes("/dispatches")).body.inputs.settings);
  assert.equal(r.max_clips, 12);
  assert.equal(r.mode, undefined);
  calls.length = 0;
  await tgUpdate(env, msg("/run lacy 31"));
  assert.ok(!calls.some((c) => c.url.includes("/dispatches")));

  calls.length = 0;
  await tgUpdate(env, msg("/top50 lacy"));
  assert.ok(!calls.some((c) => c.url.includes("/dispatches")));
});

test("shouldAutoRun rules", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const v = { id: "77", created_at: "2026-12-11T06:00:00Z", duration: "5h30m0s" }; // кончился в 11:30
  assert.equal(parseTwitchDuration("1h2m3s"), 3723);
  assert.equal(shouldAutoRun(v, false, null, now), "77");
  assert.equal(shouldAutoRun(v, true, null, now), null, "в эфире");
  assert.equal(shouldAutoRun(v, false, "77", now), null, "уже обработан");
  assert.equal(shouldAutoRun(v, false, null, Date.parse("2026-12-11T11:35:00Z")), null, "только что кончился");
  assert.equal(shouldAutoRun(v, false, null, Date.parse("2026-12-13T12:00:00Z")), null, "старый");
  assert.equal(shouldAutoRun(null, false, null, now), null);
});

test("autoRun dispatches once per finished stream", async () => {
  const { env } = setup();
  env.TWITCH_CLIENT_ID = "cid"; env.TWITCH_CLIENT_SECRET = "sec"; env.WORKER_URL = "https://w.example/";
  await env.STATE.put("streamers", JSON.stringify({
    lacy: { display: "Lacy", enabled: true, settings: {} },
    off: { display: "Off", enabled: false, settings: {}, id: "3" },
    live: { display: "Live", enabled: true, settings: {}, id: "2" },
  }));
  await env.STATE.put("twitch_token", "tok");
  const calls = [];
  const now = Date.parse("2026-12-11T12:00:00Z");
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    calls.push({ url, body: init.body && typeof init.body === "string" ? JSON.parse(init.body) : null });
    if (url.includes("/helix/users")) return Response.json({ data: [{ login: "lacy", id: "1" }] });
    if (url.includes("/helix/streams")) return Response.json({ data: [{ user_id: "2" }] });
    if (url.includes("/helix/videos")) {
      return Response.json({ data: [{ id: url.includes("user_id=1") ? "900" : "901", created_at: "2026-12-11T06:00:00Z", duration: "5h0m0s" }] });
    }
    if (url.includes("/dispatches")) return new Response(null, { status: 204 });
    return Response.json({ ok: true, result: {} });
  };
  assert.deepEqual(await autoRun(env, now), ["lacy"]);
  const d = calls.find((c) => c.url.includes("/dispatches"));
  assert.equal(d.body.inputs.streamer, "lacy");
  assert.equal(d.body.inputs.report_url, "https://w.example/report");
  const auto = JSON.parse(d.body.inputs.settings);
  assert.equal(auto.mode, "auto", "автозапуск — сырые фрагменты");
  assert.equal(auto.max_clips, 10);
  assert.equal(await env.STATE.get("processed:lacy"), "900");
  assert.equal((await env.STATE.get("streamers", "json")).lacy.id, "1");
  assert.ok(!calls.some((c) => c.url.includes("user_id=3")), "выключенный не проверяется");
  // следующий час — та же запись уже помечена
  assert.deepEqual(await autoRun(env, now + 3600e3), []);
});

test("report marks the stream as processed", async () => {
  const { env } = setup();
  const secret = await sha256hex(`report:${env.TELEGRAM_BOT_TOKEN}`);
  await worker.fetch(new Request("https://w.example/report", {
    method: "POST", headers: { "X-Report-Secret": secret },
    body: JSON.stringify({ streamer: "lacy", clips: 2, video_id: "555" }),
  }), env, {});
  assert.equal(await env.STATE.get("processed:lacy"), "555");
});
