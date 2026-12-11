// ИИ-монтажёр (Gemini, бесплатный ключ из Google AI Studio).
// Смотрит превью фрагмента (360p со звуком) и предлагает: где резать, заголовки для плашки,
// формат кадра, где поставить плашку и что вообще происходит.
// Ключ — секрет GEMINI_API_KEY (GitHub Secrets → деплой кладёт его в Worker), в коде ключей нет.

const API = "https://generativelanguage.googleapis.com";
// «последний flash» — Google сам переводит на свежую модель; если псевдонима нет — обычная 2.5 flash
// если первая перегружена (Google: «high demand») — пробуем следующую
const MODELS = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite"];
// перегрузка у Google обычно на секунды–минуты: повторяем с паузой
const BUSY_RETRIES = [3000, 8000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const _timing = { sleep };
const LANG_NAMES = { en: "English", ru: "Russian", es: "Spanish", de: "German", fr: "French", pt: "Portuguese" };

export const AI_SCHEMA = {
  type: "OBJECT",
  properties: {
    start: { type: "NUMBER", description: "start of the short, seconds from the beginning of this video" },
    end: { type: "NUMBER", description: "end of the short, seconds from the beginning of this video" },
    titles: { type: "ARRAY", items: { type: "STRING" }, description: "3 on-screen hook titles" },
    format: { type: "STRING", enum: ["split", "crop", "blur", "wide"] },
    pos: { type: "STRING", enum: ["top", "middle", "bottom"] },
    what: { type: "STRING", description: "what happens, one sentence" },
    why: { type: "STRING", description: "why this cut works, one short sentence" },
    cut_before: { type: "BOOLEAN", description: "true if the story clearly started before this video begins (setup or sentence cut off at the very start)" },
    cut_after: { type: "BOOLEAN", description: "true if the story clearly goes on after this video ends (payoff, reaction or sentence cut off at the very end)" },
  },
  required: ["start", "end", "titles", "format", "pos", "what", "why", "cut_before", "cut_after"],
};

export function aiPrompt(clip, { duration, titleLang, uiLang, hasVideo, taste = "" }) {
  const tl = LANG_NAMES[titleLang] || "English";
  const ul = LANG_NAMES[uiLang] || "Russian";
  const ctx = [
    `Streamer: ${clip.display || clip.login}.`,
    clip.stream_title ? `Stream title: "${clip.stream_title}".` : "",
    clip.title ? `Viewer clip title: "${clip.title}".` : "",
    clip.why ? `Why the bot picked it (chat/volume spike): ${clip.why}.` : "",
    clip.quote ? `Speech near the peak: "${clip.quote}".` : "",
    clip.cam ? "A webcam overlay was detected on top of the screen / gameplay." : "",
  ].filter(Boolean).join("\n");
  return [
    "You are an expert short-form video editor (TikTok, YouTube Shorts, Reels) who cuts Twitch streams.",
    hasVideo
      ? `Watch and listen to this stream fragment (${Math.round(duration)} s). Times are seconds from the start of THIS video.`
      : `You only have text about a ${Math.round(duration)} s stream fragment (no video). Times are seconds from its start.`,
    ctx,
    "",
    "Tasks:",
    "1. Pick the single best self-contained moment for a vertical short: start right before the setup, end right after the payoff or reaction.",
    "   The length is decided ONLY by the content: keep the whole story with its context, even if it takes 90 s or more.",
    "   Never shorten it to hit a target length and never cut in the middle of a sentence; trim only dead air and parts unrelated to the story.",
    "   If the whole fragment is one story, use all of it. If the story is cut off at the very start or end of this video, set cut_before / cut_after.",
    `2. Write 3 different on-screen hook titles in ${tl}: max 55 characters, no hashtags, no quotes around them, at most one emoji,`,
    "   make people curious without spoiling the ending, sound like a real clip channel (not clickbait spam). Best one first.",
    "3. format: 'split' if the streamer's webcam is a small overlay on top of a game / desktop / browser (webcam goes on top,",
    "   the screen below — the standard clip-channel layout); 'crop' if it is IRL or a face cam filling the frame and a 9:16",
    "   window fits the people; 'blur' if important things span the whole width and there is no webcam overlay;",
    "   'wide' only if it must stay 16:9.",
    "4. pos: where the title plate goes so it does not cover faces or important action: usually 'top'.",
    `5. what: one sentence in ${ul} about what happens. why: one short sentence in ${ul} on why this cut works.`,
    taste ? "\n" + taste : "",
  ].join("\n");
}

// Ответ модели → безопасные значения в пределах фрагмента
export function cleanIdea(raw, duration) {
  const r = raw || {};
  const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  let start = Math.max(0, Math.min(duration - 3, n(r.start, 0)));
  let end = Math.max(start + 3, Math.min(duration, n(r.end, duration)));
  if (end - start > 180) end = start + 180;
  const titles = (Array.isArray(r.titles) ? r.titles : [])
    .map((s) => String(s || "").replace(/#\S+/g, "").replace(/\s+/g, " ").trim().replace(/^["'«“]+|["'»”]+$/g, "").trim().slice(0, 70))
    .filter(Boolean).slice(0, 3);
  return {
    start: Math.round(start * 10) / 10,
    end: Math.round(end * 10) / 10,
    titles,
    format: ["split", "crop", "blur", "wide"].includes(r.format) ? r.format : "crop",
    pos: ["top", "middle", "bottom"].includes(r.pos) ? r.pos : "top",
    what: String(r.what || "").slice(0, 300),
    why: String(r.why || "").slice(0, 200),
    cut_before: !!r.cut_before,
    cut_after: !!r.cut_after,
  };
}

async function uploadVideo(env, bytes) {
  const key = { "x-goog-api-key": env.GEMINI_API_KEY };
  const start = await fetch(`${API}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      ...key, "content-type": "application/json",
      "x-goog-upload-protocol": "resumable", "x-goog-upload-command": "start",
      "x-goog-upload-header-content-length": String(bytes.byteLength), "x-goog-upload-header-content-type": "video/mp4",
    },
    body: JSON.stringify({ file: { display_name: "clip" } }),
  });
  const upUrl = start.headers.get("x-goog-upload-url");
  if (!start.ok || !upUrl) throw new Error(`upload start ${start.status}: ${(await start.text()).slice(0, 200)}`);
  const up = await fetch(upUrl, {
    method: "POST",
    headers: { "x-goog-upload-offset": "0", "x-goog-upload-command": "upload, finalize" },
    body: bytes,
  });
  const f = (await up.json().catch(() => ({}))).file;
  if (!up.ok || !f) throw new Error(`upload ${up.status}`);
  // видео сначала обрабатывается — ждём, пока станет ACTIVE (обычно несколько секунд)
  let file = f;
  for (let i = 0; i < 40 && file.state === "PROCESSING"; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const g = await fetch(`${API}/v1beta/${file.name}`, { headers: key });
    file = await g.json().catch(() => file);
  }
  if (file.state !== "ACTIVE") throw new Error(`video state ${file.state}`);
  return file;
}

// низкое разрешение кадров: быстрее и дешевле, для монтажа хватает
const IDEA_CONFIG = { responseMimeType: "application/json", responseSchema: AI_SCHEMA, temperature: 0.7, mediaResolution: "MEDIA_RESOLUTION_LOW" };

async function generate(env, parts, config = IDEA_CONFIG) {
  const body = JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: config });
  let last = "";
  const models = env.GEMINI_MODEL ? [env.GEMINI_MODEL, ...MODELS] : MODELS;
  let busy = null;
  for (const m of models) {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(`${API}/v1beta/models/${m}:generateContent`, {
        method: "POST", headers: { "x-goog-api-key": env.GEMINI_API_KEY, "content-type": "application/json" }, body,
      });
      if (r.status === 404) { last = `${m}: 404`; break; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = (d.error && d.error.message) || `HTTP ${r.status}`;
        const e = new Error(msg);
        e.status = r.status;
        // модель перегружена / сбой у Google — подождать и повторить, потом взять другую модель
        if (r.status >= 500 || (r.status === 429 && /demand|overload|unavailable/i.test(msg))) {
          busy = e;
          if (attempt < BUSY_RETRIES.length) { await _timing.sleep(BUSY_RETRIES[attempt]); continue; }
          break;
        }
        throw e;
      }
      const text = (((d.candidates || [])[0] || {}).content || { parts: [] }).parts.map((p) => p.text || "").join("");
      return { json: JSON.parse(text), model: m };
    }
  }
  if (busy) { busy.busy = true; throw busy; }
  throw new Error(`no model: ${last}`);
}

// Идея для клипа. video — ArrayBuffer превью (или null: тогда только по тексту).
export async function aiIdea(env, clip, { video, duration, titleLang, uiLang, taste }) {
  const parts = [];
  let file = null;
  if (video) {
    file = await uploadVideo(env, video);
    parts.push({ file_data: { mime_type: "video/mp4", file_uri: file.uri } });
  }
  parts.push({ text: aiPrompt(clip, { duration, titleLang, uiLang, hasVideo: !!file, taste }) });
  try {
    const { json, model } = await generate(env, parts);
    return { ...cleanIdea(json, duration), model, video: !!file };
  } finally {
    if (file) {
      // файл и так удалится через 2 дня; убираем сразу
      await fetch(`${API}/v1beta/${file.name}`, { method: "DELETE", headers: { "x-goog-api-key": env.GEMINI_API_KEY } }).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------------------
// Где вебка стримера: ИИ смотрит кадр клипа (постер) и обводит вебку рамкой.
export const CAM_SCHEMA = {
  type: "OBJECT",
  properties: {
    found: { type: "BOOLEAN", description: "true only if a separate webcam overlay of the streamer is visible on top of a game / desktop / screen" },
    box_2d: { type: "ARRAY", items: { type: "INTEGER" }, description: "[ymin, xmin, ymax, xmax] of the webcam overlay, 0-1000" },
  },
  required: ["found"],
};

export const CAM_PROMPT = `This is a frame from a Twitch stream.
Find the streamer's webcam overlay: the small live camera picture of the streamer (their face / upper body)
placed on top of the game, desktop or screen capture, usually a rectangle near a corner or an edge.
Return box_2d = [ymin, xmin, ymax, xmax] normalized to 0-1000: tightly around the camera picture itself,
following its rectangular border; do not include chat, alerts, game HUD, logos or the area around it.
If the whole frame is a camera (IRL / just chatting, no game or screen) or there is no webcam overlay, return found=false.`;

// ответ ИИ → [x, y, w, h] в долях кадра или null
export function cleanCam(raw) {
  if (!raw || !raw.found || !Array.isArray(raw.box_2d) || raw.box_2d.length !== 4) return null;
  const v = raw.box_2d.map((n) => Math.max(0, Math.min(1000, Number(n) || 0)) / 1000);
  const [y0, x0, y1, x1] = v;
  const w = x1 - x0, h = y1 - y0;
  if (!(w >= 0.05 && h >= 0.05) || w * h > 0.5) return null;  // крошечное или почти весь кадр — это не вебка-оверлей
  const r = (n) => Math.round(n * 10000) / 10000;
  return [r(x0), r(y0), r(w), r(h)];
}

function b64(buf) {
  const u = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function aiCam(env, jpeg) {
  const parts = [{ inline_data: { mime_type: "image/jpeg", data: b64(jpeg) } }, { text: CAM_PROMPT }];
  const { json } = await generate(env, parts, { responseMimeType: "application/json", responseSchema: CAM_SCHEMA, temperature: 0 });
  return cleanCam(json);
}

// ---------------------------------------------------------------------------
// Обучение на образцах: владелец присылает ролики (TikTok, Shorts, своё видео),
// ИИ разбирает каждый — раскладку, длину, заголовок, плашку, монтаж — и из всех образцов
// складывается «вкус», который подмешивается в каждую идею.
export const REF_SCHEMA = {
  type: "OBJECT",
  properties: {
    layout: { type: "STRING", enum: ["split", "crop", "blur", "wide", "other"], description: "split = streamer webcam on top and game/screen below; crop = one 9:16 crop of the stream; blur = 16:9 picture over a blurred background; wide = horizontal" },
    cam_share: { type: "NUMBER", description: "for split: share of the frame height taken by the webcam part on top (0-1), else 0" },
    length: { type: "NUMBER", description: "video length, seconds" },
    hook: { type: "STRING", description: "the on-screen hook title exactly as written (empty if none)" },
    hook_case: { type: "STRING", enum: ["upper", "normal", "none"] },
    plate: { type: "STRING", enum: ["white", "black", "color", "none"], description: "background box behind the hook title" },
    text_color: { type: "STRING", enum: ["white", "black", "yellow", "other"] },
    outline: { type: "STRING", enum: ["none", "thin", "thick"] },
    position: { type: "STRING", enum: ["top", "middle", "bottom"], description: "where the hook title is" },
    title_y: { type: "NUMBER", description: "vertical centre of the hook title, share of the frame height (0 top - 1 bottom)" },
    subtitles: { type: "BOOLEAN", description: "spoken words are shown as captions" },
    notes: { type: "STRING", description: "how it is edited: where it starts and ends, cuts, zooms, sound effects, pacing" },
    summary: { type: "STRING", description: "what the video is and why it works, one sentence" },
  },
  required: ["layout", "length", "hook", "hook_case", "plate", "text_color", "outline", "position", "subtitles", "notes", "summary"],
};

export function refPrompt(uiLang) {
  const ul = LANG_NAMES[uiLang] || "Russian";
  return [
    "This is a reference short-form video (TikTok / Shorts / Reels) that the owner of a Twitch clip channel likes",
    "and wants their own clips to look like. Watch and listen to it and describe its editing style precisely:",
    "the layout of the frame, length, the on-screen hook title (text, case, box, colour, outline, position),",
    "whether spoken words are captioned, and how it is cut (start, end, pacing, zooms, sound effects).",
    `Write notes and summary in ${ul}, short and concrete. Keep hook exactly as on screen.`,
  ].join("\n");
}

const pick = (v, list, d) => (list.includes(v) ? v : d);
export function cleanRef(raw) {
  const r = raw || {};
  const n = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
  return {
    layout: pick(r.layout, ["split", "crop", "blur", "wide", "other"], "other"),
    cam_share: Math.round(n(r.cam_share, 0, 1, 0) * 100) / 100,
    length: Math.round(n(r.length, 0, 600, 0)),
    hook: String(r.hook || "").replace(/\s+/g, " ").trim().slice(0, 120),
    hook_case: pick(r.hook_case, ["upper", "normal", "none"], "none"),
    plate: pick(r.plate, ["white", "black", "color", "none"], "none"),
    text_color: pick(r.text_color, ["white", "black", "yellow", "other"], "white"),
    outline: pick(r.outline, ["none", "thin", "thick"], "none"),
    position: pick(r.position, ["top", "middle", "bottom"], "top"),
    title_y: Math.round(n(r.title_y, 0, 1, -1) * 100) / 100,
    subtitles: !!r.subtitles,
    notes: String(r.notes || "").slice(0, 400),
    summary: String(r.summary || "").slice(0, 300),
  };
}

export async function aiRef(env, video, uiLang) {
  const file = await uploadVideo(env, video);
  try {
    const parts = [{ file_data: { mime_type: "video/mp4", file_uri: file.uri } }, { text: refPrompt(uiLang) }];
    const { json } = await generate(env, parts, { responseMimeType: "application/json", responseSchema: REF_SCHEMA, temperature: 0.2, mediaResolution: "MEDIA_RESOLUTION_LOW" });
    return cleanRef(json);
  } finally {
    await fetch(`${API}/v1beta/${file.name}`, { method: "DELETE", headers: { "x-goog-api-key": env.GEMINI_API_KEY } }).catch(() => {});
  }
}

function most(list) {
  const c = {};
  let best = null;
  for (const v of list) { c[v] = (c[v] || 0) + 1; if (best === null || c[v] > c[best]) best = v; }
  return { v: best, n: best === null ? 0 : c[best], counts: c };
}
function median(list) {
  const a = list.filter((x) => x > 0).sort((x, y) => x - y);
  return a.length ? a[Math.floor((a.length - 1) / 2)] : 0;
}

// все разобранные образцы → «вкус» владельца (что чаще всего)
export function tasteOf(refs) {
  const ok = (refs || []).filter((r) => r.status === "ok" && r.a).map((r) => r.a);
  if (!ok.length) return null;
  const layout = most(ok.map((a) => a.layout));
  const split = ok.filter((a) => a.layout === "split" && a.cam_share > 0.1);
  const withHook = ok.filter((a) => a.hook);
  const ys = withHook.map((a) => a.title_y).filter((y) => y >= 0);
  return {
    n: ok.length,
    layouts: layout.counts,
    layout: layout.v,
    cam_share: split.length ? median(split.map((a) => a.cam_share)) : 0,
    length: median(ok.map((a) => a.length)),
    min: Math.min(...ok.map((a) => a.length || 999)),
    max: Math.max(...ok.map((a) => a.length || 0)),
    hooks: withHook.map((a) => a.hook).slice(0, 8),
    upper: withHook.length ? most(withHook.map((a) => a.hook_case)).v === "upper" : false,
    plate: withHook.length ? most(withHook.map((a) => a.plate)).v : "none",
    text_color: withHook.length ? most(withHook.map((a) => a.text_color)).v : "white",
    outline: withHook.length ? most(withHook.map((a) => a.outline)).v : "none",
    position: withHook.length ? most(withHook.map((a) => a.position)).v : "top",
    title_y: ys.length ? median(ys.map((y) => y + 0.0001)) : 0,
    subtitles: ok.filter((a) => a.subtitles).length * 2 > ok.length,
    notes: ok.map((a) => a.notes).filter(Boolean).slice(0, 5),
  };
}

// «вкус» и правила владельца → текст для ИИ
export function tasteText(taste, rules) {
  const out = [];
  if (taste) {
    out.push(`The owner taught you with ${taste.n} reference short(s) they like. Make this clip match their style:`);
    out.push(`- layouts in the references: ${Object.entries(taste.layouts).map(([k, v]) => `${k} ×${v}`).join(", ")}` +
      (taste.layout === "split" ? " → prefer 'split' whenever the streamer has a webcam overlay" : ""));
    if (taste.hooks.length) {
      out.push(`- hook titles they like (copy the tone, length, wording style${taste.upper ? ", ALL CAPS" : ""} and emoji use, not the words):`);
      for (const h of taste.hooks) out.push(`  • ${h}`);
    }
    if (taste.upper) out.push("- write the titles in ALL CAPS");
    out.push(`- title position in the references: ${taste.position}`);
    if (taste.notes.length) out.push(`- editing notes: ${taste.notes.join(" | ")}`);
  }
  if (rules) out.push(`The owner's own rules (follow them): ${rules}`);
  return out.join("\n");
}
