// ИИ-монтажёр (Gemini, бесплатный ключ из Google AI Studio).
// Смотрит превью фрагмента (360p со звуком) и предлагает: где резать, заголовки для плашки,
// формат кадра, где поставить плашку и что вообще происходит.
// Ключ — секрет GEMINI_API_KEY (GitHub Secrets → деплой кладёт его в Worker), в коде ключей нет.

const API = "https://generativelanguage.googleapis.com";
// «последний flash» — Google сам переводит на свежую модель; если псевдонима нет — обычная 2.5 flash
const MODELS = ["gemini-flash-latest", "gemini-2.5-flash"];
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
  },
  required: ["start", "end", "titles", "format", "pos", "what", "why"],
};

export function aiPrompt(clip, { duration, titleLang, uiLang, hasVideo }) {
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
    "   Never cut in the middle of a sentence. Length 8–45 s is ideal, 3–60 s allowed. If the whole fragment is good, use most of it.",
    `2. Write 3 different on-screen hook titles in ${tl}: max 55 characters, no hashtags, no quotes around them, at most one emoji,`,
    "   make people curious without spoiling the ending, sound like a real clip channel (not clickbait spam). Best one first.",
    "3. format: 'split' if the streamer's webcam is a small overlay on top of a game / desktop / browser (webcam goes on top,",
    "   the screen below — the standard clip-channel layout); 'crop' if it is IRL or a face cam filling the frame and a 9:16",
    "   window fits the people; 'blur' if important things span the whole width and there is no webcam overlay;",
    "   'wide' only if it must stay 16:9.",
    "4. pos: where the title plate goes so it does not cover faces or important action: usually 'top'.",
    `5. what: one sentence in ${ul} about what happens. why: one short sentence in ${ul} on why this cut works.`,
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
  for (const m of models) {
    const r = await fetch(`${API}/v1beta/models/${m}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": env.GEMINI_API_KEY, "content-type": "application/json" }, body,
    });
    if (r.status === 404) { last = `${m}: 404`; continue; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (d.error && d.error.message) || `HTTP ${r.status}`;
      const e = new Error(msg);
      e.status = r.status;
      throw e;
    }
    const text = (((d.candidates || [])[0] || {}).content || { parts: [] }).parts.map((p) => p.text || "").join("");
    return { json: JSON.parse(text), model: m };
  }
  throw new Error(`no model: ${last}`);
}

// Идея для клипа. video — ArrayBuffer превью (или null: тогда только по тексту).
export async function aiIdea(env, clip, { video, duration, titleLang, uiLang }) {
  const parts = [];
  let file = null;
  if (video) {
    file = await uploadVideo(env, video);
    parts.push({ file_data: { mime_type: "video/mp4", file_uri: file.uri } });
  }
  parts.push({ text: aiPrompt(clip, { duration, titleLang, uiLang, hasVideo: !!file }) });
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
