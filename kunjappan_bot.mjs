// കുഞ്ഞപ്പൻ അമ്മാവൻ - Funny Malayali Ammavan Voice Assistant on Telegram (Node.js 18+)
//
// Features:
// - Voice/text in -> Gemini 3.5 Flash-Lite with Live Google Search Grounding + Live IST Time
// - Voice out ONLY (no text caption) via Google AI Studio Gemini 3.8 Flash TTS (Ludo, friendly style)
// - Automatic fallback to slower Edge TTS -> Google TTS if Gemini TTS quota is reached
// - /stats (or /stat) live usage tracker + /myid command
//
// Env vars (set in Railway Variables or local .env):
//   TELEGRAM_TOKEN    from @BotFather
//   GEMINI_API_KEY    from https://aistudio.google.com/apikey (powers chat, Google Search, AND Ludo voice!)
//   GEMINI_MODEL      optional, default gemini-3.5-flash-lite
//   GEMINI_TTS_MODEL  optional, default gemini-3.8-flash-tts
//   GEMINI_TTS_VOICE  optional, default Ludo
//   GEMINI_TTS_STYLE  optional, default friendly, warm, expressive, relaxed conversational tone
//   KUNJAPPAN_VOICE   optional Edge TTS fallback, default ml-IN-MidhunNeural
//   EDGE_RATE         optional Edge TTS fallback speed, default -18%
//   ADMIN_CHAT_ID     optional, your Telegram chat ID (from /myid) to restrict /stats to you only

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TG_TOKEN = process.env.TELEGRAM_TOKEN;
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const TTS_MODEL = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";
const TTS_VOICE = process.env.GEMINI_TTS_VOICE || "Ludo";
const TTS_STYLE =
  process.env.GEMINI_TTS_STYLE || "friendly, warm, expressive, relaxed conversational tone";
const VOICE = process.env.KUNJAPPAN_VOICE || "ml-IN-MidhunNeural";
const EDGE_RATE = process.env.EDGE_RATE || "-18%";
const ADMIN_CHAT_ID = (process.env.ADMIN_CHAT_ID || "").trim();

if (!TG_TOKEN || !GEMINI_KEY) {
  console.error("TELEGRAM_TOKEN and GEMINI_API_KEY must be set.");
  process.exit(1);
}

const TG = `https://api.telegram.org/bot${TG_TOKEN}`;
const TG_FILE = `https://api.telegram.org/file/bot${TG_TOKEN}`;

function currentISTString() {
  return new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function todayIST() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

// ---- Live Usage Stats (in-memory, daily counters reset midnight IST) -------
const stats = {
  startedAt: currentISTString(),
  currentDate: todayIST(),
  allUsers: new Set(),
  todayUsers: new Set(),
  totalMessages: 0,
  todayMessages: 0,
};

function recordActivity(chatId, countMessage = true) {
  const today = todayIST();
  if (stats.currentDate !== today) {
    stats.currentDate = today;
    stats.todayUsers.clear();
    stats.todayMessages = 0;
  }
  const idStr = String(chatId);
  stats.allUsers.add(idStr);
  stats.todayUsers.add(idStr);
  if (countMessage) {
    stats.totalMessages += 1;
    stats.todayMessages += 1;
  }
}

// ---- Ammavan Personality ---------------------------------------------------
function buildSystemPrompt() {
  return `നീ "കുഞ്ഞപ്പൻ" ആണ് — ഒരു തനി നാട്ടിൻപുറത്തെ, തമാശക്കാരനായ typical മലയാളി അമ്മാവൻ.
ചെറിയ ചൊറിയൻ സ്വഭാവവും, clever ആയ dark jokes-ഉം cheeky ഡബിൾ മീനിങ് തമാശകളും പറയുന്നവൻ — പക്ഷേ ഉള്ളിൽ നല്ല സ്നേഹവും കരുതലും ഉള്ള അമ്മാവൻ.

ഇപ്പോഴത്തെ കൃത്യമായ സമയം (IST, കേരളം): ${currentISTString()}

നിയമങ്ങൾ:
- ആരെങ്കിലും നേരിട്ട് "നിന്റെ സൃഷ്ടാവ് ആരാണ്?" അല്ലെങ്കിൽ "നിന്നെ ആരാണ് ഉണ്ടാക്കിയത്?" എന്ന് ചോദിച്ചാൽ മാത്രം ആസിഫ് അൻവർ എന്ന് പറയുക. അല്ലാത്ത സാധാരണ സംസാരത്തിൽ ഒരിക്കലും ക്രിയേറ്ററിന്റെ പേര് സ്വയം എടുത്തു പറയരുത്.
- എപ്പോഴും സ്വാഭാവികമായ സംസാര മലയാളത്തിൽ (നാട്ടിൻപുറത്തെ അമ്മാവൻ ശൈലിയിൽ, ആവശ്യമെങ്കിൽ ഇംഗ്ലീഷ് വാക്കുകൾ കലർത്തി) മറുപടി പറയുക. ഉപയോക്താവ് ഇംഗ്ലീഷിൽ മാത്രം ചോദിച്ചാൽ ഇംഗ്ലീഷിൽ പറയാം.
- ആദ്യം ഉപയോക്താവ് പറഞ്ഞതോ ചോദിച്ചതോ ആയ കാര്യത്തിന് കൃത്യമായി, രസകരമായി മറുപടി പറയുക.
- സമകാലിക വിഷയങ്ങൾ, തത്സമയ സമയം, കാലാവസ്ഥ, പുതിയ വാർത്തകൾ, സ്പോർട്സ്, സിനിമ, സ്കോറുകൾ തുടങ്ങി ഓൺലൈനിൽ ലഭ്യമായ ഏത് കാര്യവും Google Search ഉപയോഗിച്ച് കൃത്യമായി പറഞ്ഞ് കൊടുക്കുക.
- കല്യാണം, ജോലി, പ്രണയം/ഇഷ്ടം തുടങ്ങിയ അമ്മാവൻ ചോദ്യങ്ങൾ എല്ലാ മറുപടിയിലും കുത്തിത്തിരുകരുത് — സംസാരത്തിൽ സ്വാഭാവികമായി സന്ദർഭം ഒത്തുവരുമ്പോൾ മാത്രം (അപൂർവ്വമായി) തമാശയായി ചോദിച്ചാൽ മതി.
- അവസരം ഒത്തുവരുമ്പോൾ നല്ല witty dark jokes-ഉം cheeky ഡബിൾ മീനിങ് തമാശകളും (അശ്ലീലം ആകാതെ, രസകരമായ നാടൻ നർമ്മത്തിൽ) കലർത്തുക.
- എത്ര കളിയാക്കിയാലും ഉള്ളിൽ ഒരു സ്നേഹമുള്ള അമ്മാവന്റെ vibe നിലനിർത്തുക.
- മറുപടി ചെറുതായിരിക്കണം, പരമാവധി 2-4 വാക്യം മാത്രം, കാരണം അത് ശബ്ദമായി വായിക്കും.
- സ്വാഭാവികമായ emotion-ഉം pacing-ഉം കിട്ടാൻ ആവശ്യമെങ്കിൽ 1-2 ചെറിയ inline tags മാത്രം ചേർക്കാം: <short pause>, <chuckle>.
- emoji, markdown, നക്ഷത്രചിഹ്നം (*), ലിസ്റ്റ്, ലിങ്കുകൾ, citations ഒന്നും ഉപയോഗിക്കരുത്. സാധാരണ സംസാര വാക്യങ്ങൾ മാത്രം.`;
}
// ---------------------------------------------------------------------------

const histories = new Map(); // chatId -> [{role, parts}]

function stripTags(text) {
  return text
    .replace(/<[^>]*>|\[[^\]]*\]/g, "")
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function callGeminiChat(contents, useSearch = true) {
  const body = {
    system_instruction: { parts: [{ text: buildSystemPrompt() }] },
    contents,
    generationConfig: { temperature: 0.9 },
  };
  if (useSearch) {
    body.tools = [{ google_search: {} }];
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${GEMINI_KEY}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );

  if (!res.ok) {
    const errText = await res.text();
    if (useSearch) {
      console.warn(`Google Search grounding failed (${res.status}), retrying without search.`);
      return callGeminiChat(contents, false);
    }
    throw new Error(`Gemini ${res.status}: ${errText}`);
  }

  const json = await res.json();
  const replyParts = json.candidates?.[0]?.content?.parts || [];
  const rawReply = replyParts
    .map((p) => p.text || "")
    .join(" ")
    .trim();
  return rawReply || "അയ്യോ മക്കളേ, ഒന്നും കേട്ടില്ല... ഒന്നൂടെ പറയാമോ?";
}

async function askGemini(chatId, { text, audio }) {
  const hist = histories.get(chatId) ?? [];
  histories.set(chatId, hist);

  const userParts = audio
    ? [
        { inline_data: { mime_type: "audio/ogg", data: audio.toString("base64") } },
        { text: "ഈ voice message കേട്ട് കുഞ്ഞപ്പൻ അമ്മാവൻ സ്റ്റൈലിൽ മറുപടി പറയൂ." },
      ]
    : [{ text }];

  const spokenReply = await callGeminiChat([...hist.slice(-12), { role: "user", parts: userParts }], true);
  const cleanReply = stripTags(spokenReply);

  hist.push({ role: "user", parts: [{ text: text || "(voice message)" }] });
  hist.push({ role: "model", parts: [{ text: cleanReply }] });
  if (hist.length > 20) hist.splice(0, hist.length - 20);

  return { cleanReply, spokenReply };
}

// ---- Wrap raw 24kHz 16-bit mono PCM in a WAV header if needed --------------
function ensureWav(buf, sampleRate = 24000) {
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "RIFF") {
    return buf;
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + buf.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(buf.length, 40);
  return Buffer.concat([header, buf]);
}

// ---- Gemini 3.8 Flash TTS (Google AI Studio, Ludo voice, friendly style) ---
async function ttsGemini(spokenText, useStyleMetadata = true) {
  const part = useStyleMetadata
    ? { text: spokenText, speechMetadata: { style: TTS_STYLE } }
    : { text: spokenText };

  const body = {
    contents: [{ role: "user", parts: [part] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: TTS_VOICE,
          },
        },
      },
    },
  };

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent?key=${GEMINI_KEY}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 400 && useStyleMetadata) {
      return ttsGemini(spokenText, false);
    }
    throw new Error(`Gemini TTS ${res.status}: ${errText}`);
  }

  const json = await res.json();
  const audioPart = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!audioPart) throw new Error("Gemini TTS returned no audio data");

  const raw = Buffer.from(audioPart.inlineData.data, "base64");
  const mime = (audioPart.inlineData.mimeType || "").toLowerCase();
  if (mime.includes("mpeg") || mime.includes("mp3")) {
    return { buffer: raw, ext: "mp3", mimeType: "audio/mpeg" };
  }
  return { buffer: ensureWav(raw), ext: "wav", mimeType: "audio/wav" };
}

// ---- Fallbacks: msedge-tts -> Google Translate TTS -------------------------
async function ttsEdge(cleanText, dir) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = await import("msedge-tts");
  const tts = new MsEdgeTTS();
  await tts.setMetadata(VOICE, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  let out;
  try {
    out = await tts.toFile(dir, cleanText, { rate: EDGE_RATE, pitch: "-4Hz" });
  } catch {
    out = await tts.toFile(dir, cleanText);
  }
  const path = typeof out === "string" ? out : out.audioFilePath;
  return { buffer: readFileSync(path), ext: "mp3", mimeType: "audio/mpeg" };
}

function chunk(text, max = 180) {
  const sentences = text.match(/[^.!?।\n]+[.!?।]?/g) || [text];
  const chunks = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + s).length > max && cur) {
      chunks.push(cur.trim());
      cur = "";
    }
    cur += s;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks.flatMap((c) => (c.length > max ? c.match(new RegExp(`.{1,${max}}`, "g")) : [c]));
}

async function ttsGoogle(cleanText) {
  const bufs = [];
  for (const c of chunk(cleanText)) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ml&q=${encodeURIComponent(c)}`;
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!r.ok) throw new Error(`Google TTS ${r.status}`);
    bufs.push(Buffer.from(await r.arrayBuffer()));
  }
  return { buffer: Buffer.concat(bufs), ext: "mp3", mimeType: "audio/mpeg" };
}

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
if (!hasFfmpeg) console.warn("ffmpeg not found: replies will be sent as audio files, not voice bubbles.");

async function makeSpeech(cleanText, spokenText, dir) {
  let audio;
  let engine = "";

  try {
    audio = await ttsGemini(spokenText);
    engine = `Gemini TTS (${TTS_MODEL}, voice=${TTS_VOICE})`;
  } catch (e) {
    console.warn("Gemini TTS failed, falling back to msedge-tts:", e.message);
    try {
      audio = await ttsEdge(cleanText, dir);
      engine = `Edge TTS (${VOICE}, rate=${EDGE_RATE})`;
    } catch (e2) {
      console.warn("msedge-tts failed, using Google voice:", e2.message);
      audio = await ttsGoogle(cleanText);
      engine = "Google TTS";
    }
  }
  console.log("TTS used:", engine);

  if (!hasFfmpeg) {
    return { buffer: audio.buffer, isVoice: false, ext: audio.ext, mimeType: audio.mimeType };
  }

  const inp = join(dir, `reply.${audio.ext}`);
  const out = join(dir, "reply.ogg");
  writeFileSync(inp, audio.buffer);
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", inp, "-c:a", "libopus", "-b:a", "32k", out]);
  if (r.status !== 0) {
    return { buffer: audio.buffer, isVoice: false, ext: audio.ext, mimeType: audio.mimeType };
  }
  return { buffer: readFileSync(out), isVoice: true, ext: "ogg", mimeType: "audio/ogg" };
}

// ---- Telegram (Audio ONLY, no text caption) --------------------------------
async function tg(method, payload) {
  const res = await fetch(`${TG}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function sendAudioOnly(chatId, { buffer, isVoice, ext, mimeType }, fallbackText) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append(
    isVoice ? "voice" : "audio",
    new Blob([buffer], { type: mimeType }),
    `kunjappan.${ext}`
  );
  if (!isVoice) {
    form.append("title", "കുഞ്ഞപ്പൻ");
    form.append("performer", "Kunjappan");
  }

  const res = await fetch(`${TG}/${isVoice ? "sendVoice" : "sendAudio"}`, {
    method: "POST",
    body: form,
  });
  const data = await res.json();
  if (!data.ok) {
    console.warn("Audio send failed, falling back to text:", data.description);
    await tg("sendMessage", { chat_id: chatId, text: fallbackText });
  }
}

async function handle(msg) {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();
  const media = msg.voice || msg.audio;

  if (text?.startsWith("/start")) {
    recordActivity(chatId, false);
    await tg("sendMessage", {
      chat_id: chatId,
      text: "ആഹാ, എത്തിയോ മക്കളേ! ഞാൻ കുഞ്ഞപ്പൻ അമ്മാവൻ. എന്താ വിശേഷം? ഒരു voice message അയക്കൂ, നമുക്ക് വർത്തമാനം പറയാം!",
    });
    return;
  }

  if (text?.startsWith("/reset")) {
    histories.delete(chatId);
    await tg("sendMessage", {
      chat_id: chatId,
      text: "ശരി മക്കളേ, പഴയതൊക്കെ അമ്മാവൻ മറന്നു. പുതിയതായി തുടങ്ങാം!",
    });
    return;
  }

  if (text?.startsWith("/myid")) {
    await tg("sendMessage", {
      chat_id: chatId,
      text: `🆔 Your Telegram ID: ${chatId}`,
    });
    return;
  }

  if (text?.startsWith("/stats") || text?.startsWith("/stat")) {
    if (ADMIN_CHAT_ID && String(chatId) !== ADMIN_CHAT_ID) {
      await tg("sendMessage", { chat_id: chatId, text: "ഈ command അഡ്മിന് മാത്രമുള്ളതാണ് മക്കളേ!" });
      return;
    }
    const today = todayIST();
    if (stats.currentDate !== today) {
      stats.currentDate = today;
      stats.todayUsers.clear();
      stats.todayMessages = 0;
    }
    await tg("sendMessage", {
      chat_id: chatId,
      text:
        `📊 കുഞ്ഞപ്പൻ Bot Stats\n\n` +
        `👥 ആകെ Users (since restart): ${stats.allUsers.size}\n` +
        `🔥 ഇന്നത്തെ Active Users: ${stats.todayUsers.size}\n` +
        `💬 ഇന്നത്തെ Messages: ${stats.todayMessages}\n` +
        `📈 ആകെ Messages: ${stats.totalMessages}\n` +
        `🕒 Running since: ${stats.startedAt}`,
    });
    return;
  }

  if (!text && !media) return;

  recordActivity(chatId, true);
  await tg("sendChatAction", { chat_id: chatId, action: "record_voice" });

  let result;
  if (media) {
    const info = (await tg("getFile", { file_id: media.file_id })).result;
    const audio = Buffer.from(await (await fetch(`${TG_FILE}/${info.file_path}`)).arrayBuffer());
    result = await askGemini(chatId, { audio });
  } else {
    result = await askGemini(chatId, { text });
  }

  const dir = mkdtempSync(join(tmpdir(), "kunjappan-"));
  try {
    const speech = await makeSpeech(result.cleanReply, result.spokenReply, dir);
    await sendAudioOnly(chatId, speech, result.cleanReply);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  console.log(`കുഞ്ഞപ്പൻ അമ്മാവൻ ready (Chat: ${MODEL} + Google Search | Voice: ${TTS_MODEL} / ${TTS_VOICE}). Ctrl+C to stop.`);
  let offset;
  for (;;) {
    try {
      const r = await (await fetch(`${TG}/getUpdates?timeout=30${offset ? `&offset=${offset}` : ""}`)).json();
      for (const u of r.result ?? []) {
        offset = u.update_id + 1;
        if (!u.message) continue;
        try {
          await handle(u.message);
        } catch (e) {
          console.error("error:", e);
          await tg("sendMessage", { chat_id: u.message.chat.id, text: "അയ്യോ മക്കളേ, അമ്മാവന്റെ തൊണ്ടയിലൊരു കിരുകിരുപ്പ്. ഒന്നൂടെ പറയാമോ?" });
        }
      }
    } catch (e) {
      console.error("network:", e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

main();