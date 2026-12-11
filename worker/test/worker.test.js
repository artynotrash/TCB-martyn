// Тесты Worker без сети: Telegram, GitHub и Twitch подменяются заглушкой fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { parseTwitchLogins, applySetting, sha256hex, DEFAULT_SETTINGS } from "../src/index.js";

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
  s = applySetting({ max_clips: 20 }, "max_clips", "+1");
  assert.equal(s.max_clips, 20);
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

test("/top5 runs top-5 horizontally without changing saved settings", async () => {
  const { env, calls } = setup();
  await tgUpdate(env, msg("twitch.tv/lacy"));
  calls.length = 0;
  await tgUpdate(env, msg("/top5 lacy"));
  const d = calls.find((c) => c.url.includes("/dispatches"));
  const s = JSON.parse(d.body.inputs.settings);
  assert.equal(s.max_clips, 5);
  assert.equal(s.layout, "original");
  assert.equal(s.min_len, 15);
  const saved = (await env.STATE.get("streamers", "json")).lacy.settings;
  assert.equal(saved.layout, "crop");
  assert.equal(saved.max_clips, 8);

  calls.length = 0;
  await tgUpdate(env, msg("/top50 lacy"));
  assert.ok(!calls.some((c) => c.url.includes("/dispatches")));
});
