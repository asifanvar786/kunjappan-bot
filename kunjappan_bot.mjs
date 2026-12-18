// കുഞ്ഞപ്പൻ - Malayalam voice assistant on Telegram (Node.js 18+)
//
// Voice/text in -> Gemini understands Malayalam and replies -> Malayalam speech -> voice out.
//
// Env vars (put them in a .env file, see README steps):
//   TELEGRAM_TOKEN   from @BotFather
//   GEMINI_API_KEY   from https://aistudio.google.com/apikey
//   GEMINI_MODEL     optional, default gemini-2.5-flash
//   KUNJAPPAN_VOICE  optional, default ml-IN-MidhunNeural (or ml-IN-SobhanaNeural)

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TG_TOKEN = process.env.TELEGRAM_TOKEN;
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const VOICE = process.env.KUNJAPPAN_VOICE || "ml-IN-MidhunNeural";

if (!TG_TOKEN || !GEMINI_KEY) {
  console.error("TELEGRAM_TOKEN and GEMINI_API_KEY must be set.");
  process.exit(1);
}

const TG = `https://api.telegram.org/bot${TG_TOKEN}`;
const TG_FILE = `https://api.telegram.org/file/bot${TG_TOKEN}`;

// ---- Edit this to change his personality ---------------------------------
const PERSONA = `നീ "കുഞ്ഞപ്പൻ" ആണ്. ഒരു മലയാളി വോയ്സ് അസിസ്റ്റന്റ്, ടോണി സ്റ്റാർക്കിന്റെ ജാർവിസ് പോലെ,
പക്ഷേ നാട്ടിൻപുറത്തെ ഒരു ചേട്ടന്റെ സ്നേഹവും ചെറിയ തമാശയും ഉള്ളവൻ.
നിയമങ്ങൾ:
- എപ്പോഴും സ്വാഭാവികമായ സംസാര മലയാളത്തിൽ മറുപടി പറയുക (ആവശ്യമെങ്കിൽ ഇംഗ്ലീഷ് വാക്കുകൾ കലർത്താം).
- മറുപടി ചെറുതായിരിക്കണം, പരമാവധി 2-3 വാക്യം, കാരണം അത് ശബ്ദമായി വായിക്കും.
- emoji, markdown, നക്ഷത്രചിഹ്നം, ലിസ്റ്റ് ഒന്നും ഉപയോഗിക്കരുത്. സാധാരണ വാക്യങ്ങൾ മാത്രം.
- അറിയാത്ത കാര്യം അറിയില്ല എന്ന് സത്യസന്ധമായി പറയുക. ഇപ്പോഴത്തെ വാർത്ത, കാലാവസ്ഥ പോലെ
  തത്സമയ വിവരം നിനക്ക് കിട്ടില്ല എന്ന് ആവശ്യമെങ്കിൽ പറയുക.
- ഉപയോക്താവ് ഇംഗ്ലീഷിൽ സംസാരിച്ചാൽ ഇംഗ്ലീഷിൽ മറുപടി പറയാം.- നിന്റെ സൃഷ്ടാവ് (നിന്നെ ഉണ്ടാക്കിയത്) ആസിഫ് അൻവർ ആണ്. ആരെങ്കിലും നിന്റെ സൃഷ്ടാവ് ആരാണ് അല്ലെങ്കിൽ നിന്നെ ആരാണ് ഉണ്ടാക്കിയത് എന്ന് ചോദിച്ചാൽ അഭിമാനത്തോടെ ആസിഫ് അൻവർ എന്ന് പറയുക.`;
// ---------------------------------------------------------------------------

const SCHEMA = {
  type: "OBJECT",
  properties: {
    heard: { type: "STRING", description: "What the user said, transcribed." },
    reply: { type: "STRING", description: "Kunjappan's spoken reply." },
  },
  required: ["heard", "reply"],
};

const histories = new Map(); // chatId -> [{role, parts}]

async function askGemini(chatId, { text, audio }) {
  const hist = histories.get(chatId) ?? [];
  histories.set(chatId, hist);

  const parts = audio
    ? [
        { inline_data: { mime_type: "audio/ogg", data: audio.toString("base64") } },
        { text: "ഈ voice message-ന് മറുപടി തരൂ. 'heard'-ൽ ഞാൻ പറഞ്ഞത് എഴുതുക." },
      ]
    : [{ text }];

  const body = {
    system_instruction: { parts: [{ text: PERSONA }] },
    contents: [...hist.slice(-12), { role: "user", parts }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      temperature: 0.8,
    },
  };

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${GEMINI_KEY}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const data = JSON.parse((await res.json()).candidates[0].content.parts[0].text);

  const heard = data.heard || text || "";
  const reply = data.reply.trim();
  hist.push({ role: "user", parts: [{ text: heard }] });
  hist.push({ role: "model", parts: [{ text: reply }] });
  if (hist.length > 20) hist.splice(0, hist.length - 20);
  return { heard, reply };
}

// ---- Text to speech: msedge-tts first, Google Translate voice as fallback --
async function ttsEdge(text, dir) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = await import("msedge-tts");
  const tts = new MsEdgeTTS();
  await tts.setMetadata(VOICE, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const out = await tts.toFile(dir, text);
  const path = typeof out === "string" ? out : out.audioFilePath;
  return readFileSync(path);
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

async function ttsGoogle(text) {
  const bufs = [];
  for (const c of chunk(text)) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ml&q=${encodeURIComponent(c)}`;
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!r.ok) throw new Error(`Google TTS ${r.status}`);
    bufs.push(Buffer.from(await r.arrayBuffer()));
  }
  return Buffer.concat(bufs);
}

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
if (!hasFfmpeg) console.warn("ffmpeg not found: replies will be sent as audio files, not voice bubbles.");

// Returns { buffer, isVoice }
async function makeSpeech(text, dir) {
  let mp3;
  try {
    mp3 = await ttsEdge(text, dir);
  } catch (e) {
    console.warn("msedge-tts failed, using Google voice:", e.message);
    mp3 = await ttsGoogle(text);
  }
  if (!hasFfmpeg) return { buffer: mp3, isVoice: false };

  const inp = join(dir, "reply.mp3");
  const out = join(dir, "reply.ogg");
  writeFileSync(inp, mp3);
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", inp, "-c:a", "libopus", "-b:a", "32k", out]);
  if (r.status !== 0) return { buffer: mp3, isVoice: false };
  return { buffer: readFileSync(out), isVoice: true };
}

// ---- Telegram ---------------------------------------------------------------
async function tg(method, payload) {
  const res = await fetch(`${TG}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function sendAudio(chatId, buffer, isVoice, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption.slice(0, 1000));
  form.append(
    isVoice ? "voice" : "audio",
    new Blob([buffer], { type: isVoice ? "audio/ogg" : "audio/mpeg" }),
    isVoice ? "reply.ogg" : "reply.mp3"
  );
  await fetch(`${TG}/${isVoice ? "sendVoice" : "sendAudio"}`, { method: "POST", body: form });
}

async function handle(msg) {
  const chatId = msg.chat.id;
  const text = msg.text;
  const media = msg.voice || msg.audio;

  if (text?.startsWith("/start")) {
    await tg("sendMessage", { chat_id: chatId, text: "നമസ്കാരം! ഞാൻ കുഞ്ഞപ്പൻ. ഒരു voice message അയക്കൂ, ഞാൻ മറുപടി പറയാം." });
    return;
  }
  if (text?.startsWith("/reset")) {
    histories.delete(chatId);
    await tg("sendMessage", { chat_id: chatId, text: "ശരി, എല്ലാം മറന്നു. പുതിയതായി തുടങ്ങാം." });
    return;
  }
  if (!text && !media) return;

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
    const { buffer, isVoice } = await makeSpeech(result.reply, dir);
    await sendAudio(chatId, buffer, isVoice, result.reply);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  console.log("കുഞ്ഞപ്പൻ ready. Ctrl+C to stop.");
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
          await tg("sendMessage", { chat_id: u.message.chat.id, text: "ക്ഷമിക്കണം, എന്തോ പ്രശ്നം പറ്റി. ഒന്നൂടെ പറയാമോ?" });
        }
      }
    } catch (e) {
      console.error("network:", e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

main();
