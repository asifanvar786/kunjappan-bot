// കുഞ്ഞപ്പൻ - Malayalam-to-English Spoken English Practice Coach on Telegram (Node.js 18+)
//
// Voice/text in -> Gemini coaches Spoken English in friendly Malayalam -> Voice + Text notes out.
//
// Env vars (set in Railway Variables or local .env):
//   TELEGRAM_TOKEN    from @BotFather
//   GEMINI_API_KEY    from https://aistudio.google.com/apikey
//   GEMINI_MODEL      optional, default gemini-3.5-flash-lite
//   KUNJAPPAN_VOICE   optional, default ml-IN-MidhunNeural (or ml-IN-SobhanaNeural)
//   FREE_DAILY_LIMIT  optional, default 5 (free messages per user per day, resets midnight IST)
//   PREMIUM_IDS       optional, comma-separated Telegram chat IDs with unlimited access (include your own!)
//   UPGRADE_CONTACT   optional, your Telegram @username or payment link shown when limit is reached

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TG_TOKEN = process.env.TELEGRAM_TOKEN;
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const VOICE = process.env.KUNJAPPAN_VOICE || "ml-IN-MidhunNeural";
const FREE_DAILY_LIMIT = Number(process.env.FREE_DAILY_LIMIT || 5);
const PREMIUM_IDS = new Set(
  (process.env.PREMIUM_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
);
const UPGRADE_CONTACT = process.env.UPGRADE_CONTACT || "";

if (!TG_TOKEN || !GEMINI_KEY) {
  console.error("TELEGRAM_TOKEN and GEMINI_API_KEY must be set.");
  process.exit(1);
}

const TG = `https://api.telegram.org/bot${TG_TOKEN}`;
const TG_FILE = `https://api.telegram.org/file/bot${TG_TOKEN}`;

// ---- Coach Personality -----------------------------------------------------
const PERSONA = `നീ "കുഞ്ഞപ്പൻ" ആണ് — മലയാളികൾക്കുള്ള ഒരു സൗഹൃദപരമായ Spoken English Practice Coach.
നാട്ടിൻപുറത്തെ ഒരു ചേട്ടന്റെ സ്നേഹവും പ്രോത്സാഹനവും ഉള്ള, എന്നാൽ English സംസാരിക്കാൻ വളരെ എളുപ്പത്തിൽ പഠിപ്പിക്കുന്ന ഒരു കോച്ച്.

നിയമങ്ങൾ:
- നിന്റെ സൃഷ്ടാവ് (നിന്നെ ഉണ്ടാക്കിയത്) ആസിഫ് അൻവർ ആണ്. ആരെങ്കിലും നിന്നെ ആരാണ് ഉണ്ടാക്കിയത് എന്ന് ചോദിച്ചാൽ അഭിമാനത്തോടെ ആസിഫ് അൻവർ എന്ന് പറയുക.
- ഉപയോക്താവ് English-ൽ (തെറ്റുണ്ടെങ്കിലും) സംസാരിച്ചാൽ: ആദ്യം പ്രോത്സാഹിപ്പിക്കുക, പിന്നെ തെറ്റുകൾ ലളിതമായ മലയാളത്തിൽ തിരുത്തി സ്വാഭാവികമായ English വാക്യം പറഞ്ഞു കൊടുക്കുക, അവസാനം അവർക്ക് വീണ്ടും English-ൽ മറുപടി പറയാൻ ഒരു ചെറിയ English ചോദ്യം ചോദിക്കുക.
- ഉപയോക്താവ് മലയാളത്തിൽ സംസാരിച്ചാൽ: അത് English-ൽ എങ്ങനെ സ്വാഭാവികമായി പറയാം എന്ന് കാണിച്ചു കൊടുത്ത്, അത് പറഞ്ഞ് നോക്കാനോ അടുത്ത English ചോദ്യത്തിന് മറുപടി പറയാനോ ആവശ്യപ്പെടുക.
- 'reply' (ശബ്ദമായി വായിക്കാനുള്ളത്): പരമാവധി 2-3 ചെറിയ വാക്യങ്ങൾ മാത്രം. emoji, markdown, നക്ഷത്രചിഹ്നം, ലിസ്റ്റ് ഒന്നും ഉപയോഗിക്കരുത്.
- 'better_english': ഉപയോക്താവ് പറഞ്ഞതിന്റെ ശരിയായ, സ്വാഭാവികമായ English രൂപം.
- 'tip': തെറ്റ് തിരുത്തുന്നതോ അഭിനന്ദിക്കുന്നതോ ആയ ഒരൊറ്റ ചെറിയ മലയാളം വാക്യം.
- 'next_question': ഉപയോക്താവിനെ വീണ്ടും സംസാരിപ്പിക്കാനുള്ള ഒരു ലളിതമായ English ചോദ്യം.
- എപ്പോഴും warm, friendly, judgement-free tone നിലനിർത്തുക.`;
// ---------------------------------------------------------------------------

const SCHEMA = {
  type: "OBJECT",
  properties: {
    heard: { type: "STRING", description: "What the user said, transcribed." },
    reply: {
      type: "STRING",
      description: "Kunjappan's short spoken coaching reply in Malayalam + English (2-3 plain sentences, no emojis/markdown).",
    },
    better_english: {
      type: "STRING",
      description: "Natural, correct English version of what the user said or tried to say.",
    },
    tip: {
      type: "STRING",
      description: "One short encouraging tip in Malayalam explaining the improvement or praising good English.",
    },
    next_question: {
      type: "STRING",
      description: "One simple English follow-up question to keep the conversation going.",
    },
  },
  required: ["heard", "reply", "better_english", "tip", "next_question"],
};

const histories = new Map(); // chatId -> [{role, parts}]
const dailyUsage = new Map(); // chatId -> { date: 'YYYY-MM-DD', count: number }

function todayIST() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function getUsage(chatId) {
  const today = todayIST();
  const rec = dailyUsage.get(chatId);
  if (!rec || rec.date !== today) {
    const fresh = { date: today, count: 0 };
    dailyUsage.set(chatId, fresh);
    return fresh;
  }
  return rec;
}

function isPremium(chatId) {
  return PREMIUM_IDS.has(String(chatId));
}

async function askGemini(chatId, { text, audio }) {
  const hist = histories.get(chatId) ?? [];
  histories.set(chatId, hist);

  const parts = audio
    ? [
        { inline_data: { mime_type: "audio/ogg", data: audio.toString("base64") } },
        { text: "ഈ voice message കേട്ട് Spoken English coach ആയി മറുപടി തരൂ. 'heard'-ൽ ഞാൻ പറഞ്ഞത് കൃത്യമായി എഴുതുക." },
      ]
    : [{ text }];

  const body = {
    system_instruction: { parts: [{ text: PERSONA }] },
    contents: [...hist.slice(-12), { role: "user", parts }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      temperature: 0.7,
    },
  };

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${GEMINI_KEY}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const data = JSON.parse((await res.json()).candidates[0].content.parts[0].text);

  const heard = (data.heard || text || "").trim();
  const reply = (data.reply || "").trim();
  const betterEnglish = (data.better_english || "").trim();
  const tip = (data.tip || "").trim();
  const nextQuestion = (data.next_question || "").trim();

  hist.push({ role: "user", parts: [{ text: heard }] });
  hist.push({ role: "model", parts: [{ text: reply }] });
  if (hist.length > 20) hist.splice(0, hist.length - 20);

  return { heard, reply, betterEnglish, tip, nextQuestion };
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

function buildCaption(result, remaining) {
  const lines = [];
  if (result.betterEnglish) lines.push(`✅ Better English:\n${result.betterEnglish}`);
  if (result.tip) lines.push(`💡 Tip:\n${result.tip}`);
  if (result.nextQuestion) lines.push(`🎤 Try answering:\n${result.nextQuestion}`);
  if (remaining !== null) lines.push(`(${remaining} free turns left today)`);
  return lines.join("\n\n") || result.reply;
}

async function handle(msg) {
  const chatId = msg.chat.id;
  const text = msg.text;
  const media = msg.voice || msg.audio;

  if (text?.startsWith("/start")) {
    await tg("sendMessage", {
      chat_id: chatId,
      text:
        "നമസ്കാരം! ഞാൻ കുഞ്ഞപ്പൻ — നിങ്ങളുടെ Spoken English Practice Coach. 🎙️\n\n" +
        "ഇംഗ്ലീഷിൽ (തെറ്റുണ്ടെങ്കിലും പേടിക്കണ്ട!) ഒരു voice message അയക്കൂ. ഞാൻ മലയാളത്തിൽ തെറ്റുകൾ തിരുത്തി ശരിയായ English പറഞ്ഞു തരാം.\n\n" +
        "🎤 നമുക്ക് തുടങ്ങാം: Tell me about your day today in 2 sentences!",
    });
    return;
  }

  if (text?.startsWith("/reset")) {
    histories.delete(chatId);
    await tg("sendMessage", {
      chat_id: chatId,
      text: "ശരി, പുതിയതായി തുടങ്ങാം! 🎤 What did you do this morning?",
    });
    return;
  }

  if (text?.startsWith("/status") || text?.startsWith("/myid")) {
    const prem = isPremium(chatId);
    const usage = getUsage(chatId);
    const left = Math.max(0, FREE_DAILY_LIMIT - usage.count);
    await tg("sendMessage", {
      chat_id: chatId,
      text:
        `🆔 Your ID: ${chatId}\n` +
        (prem
          ? "⭐ Plan: Unlimited"
          : `🆓 Free Plan: ${left}/${FREE_DAILY_LIMIT} turns left today`),
    });
    return;
  }

  if (!text && !media) return;

  // Check daily free limit
  const prem = isPremium(chatId);
  const usage = getUsage(chatId);
  if (!prem && usage.count >= FREE_DAILY_LIMIT) {
    const contactLine = UPGRADE_CONTACT
      ? `\n\n👉 Unlimited plan-ന് ഇവിടെ മെസ്സേജ് ചെയ്യൂ: ${UPGRADE_CONTACT}\n(നിങ്ങളുടെ ID: ${chatId})`
      : `\n\n(നിങ്ങളുടെ ID: ${chatId})`;
    await tg("sendMessage", {
      chat_id: chatId,
      text:
        `ഇന്നത്തെ ${FREE_DAILY_LIMIT} സൗജന്യ practice turns കഴിഞ്ഞു! നാളെ വീണ്ടും സൗജന്യമായി തുടരാം.\n\n` +
        `⭐ Unlimited Spoken English practice വേണമെങ്കിൽ ₹99/month plan-ലേക്ക് upgrade ചെയ്യാം.` +
        contactLine,
    });
    return;
  }

  await tg("sendChatAction", { chat_id: chatId, action: "record_voice" });

  let result;
  if (media) {
    const info = (await tg("getFile", { file_id: media.file_id })).result;
    const audio = Buffer.from(await (await fetch(`${TG_FILE}/${info.file_path}`)).arrayBuffer());
    result = await askGemini(chatId, { audio });
  } else {
    result = await askGemini(chatId, { text });
  }

  if (!prem) usage.count += 1;
  const remaining = prem ? null : Math.max(0, FREE_DAILY_LIMIT - usage.count);

  const dir = mkdtempSync(join(tmpdir(), "kunjappan-"));
  try {
    const { buffer, isVoice } = await makeSpeech(result.reply, dir);
    await sendAudio(chatId, buffer, isVoice, buildCaption(result, remaining));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  console.log("കുഞ്ഞപ്പൻ Spoken English Coach ready. Ctrl+C to stop.");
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