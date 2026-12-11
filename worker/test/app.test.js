// Мини-приложение: проверка подписи Telegram, API и ход задач. Сеть подменена.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker, { verifyInitData, cleanSettings, sha256hex } from "../src/index.js";

const BOT = "123:abc";

class MemKV {
  constructor() { this.m = new Map(); }
  async get(k, type) { const v = this.m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; }
  async put(k, v) { this.m.set(k, v); }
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
