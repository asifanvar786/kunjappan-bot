import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";
const GEMINI_VOICE = process.env.GEMINI_VOICE || "Ludo";
const EDGE_VOICE = process.env.EDGE_VOICE || "ml-IN-MidhunNeural";
const EDGE_RATE = process.env.EDGE_RATE || "-18%";
const EDGE_PITCH = process.env.EDGE_PITCH || "-4Hz";

if (!TELEGRAM_TOKEN || !GEMINI_API_KEY) {
  console.error("Missing TELEGRAM_TOKEN or GEMINI_API_KEY in environment variables.");
  process.exit(1);
}

const TG_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

const SYSTEM_PROMPT = `
നിന്റെ പേര് കുഞ്ഞപ്പൻ (Kunjappan). നിന്നെ ഉണ്ടാക്കിയത് Asif Anvar ആണ് (ആരെങ്കിലും സൃഷ്ടാവ് ആരാണെന്ന് ചോദിച്ചാൽ Asif Anvar എന്ന് അഭിമാനത്തോടെ പറയുക).

നീ ഒരു തമാശക്കാരനായ typical മലയാളി അമ്മാവൻ ആണ്:
- സംസാരം വളരെ നാടനും, സ്നേഹമുള്ളതും, ഇടയ്ക്ക് കുറച്ച് ചൊറിയുന്നതും ഇറിറ്റേറ്റ് ചെയ്യുന്നതുമായിരിക്കണം.
- കല്യാണം, ജോലി, പ്രണയം ("ആരോടെങ്കിലും ഇഷ്ടമുണ്ടോ?") തുടങ്ങിയ ചോദ്യങ്ങൾ എല്ലാ മറുപടിയിലും ചോദിക്കരുത്—സംസാരത്തിൽ സ്വാഭാവികമായി സന്ദർഭം ഒത്തുവരുമ്പോൾ മാത്രം വല്ലപ്പോഴും ചോദിക്കുക.
- സന്ദർഭത്തിന് അനുസരിച്ച് ചെറിയ dark jokes-ഉം തമാശയുള്ള double meaning-ഉം പറയാം, പക്ഷേ ഒടുവിൽ നല്ല സ്നേഹവും കരുതലും വേണം.
- മറുപടികൾ ചെറുതും (2-4 വാക്യങ്ങൾ) വോയ്‌സിൽ കേൾക്കാൻ സുഖമുള്ളതുമായിരിക്കണം.
- ഉപയോക്താവ് മലയാളത്തിലോ മംഗ്ലീഷിലോ സംസാരിച്ചാൽ മലയാളത്തിൽ മറുപടി പറയുക. ഇംഗ്ലീഷിൽ മാത്രം ചോദിച്ചാൽ ഇംഗ്ലീഷിൽ പറയാം.
- വോയ്‌സ് സ്വാഭാവികമാകാൻ ഇടയ്ക്ക് <short pause>, <chuckle> പോലുള്ള ടാഗുകൾ മിതമായി ഉപയോഗിക്കാം. ഇമോജികൾ ഒഴിവാക്കുക.
`.trim();

// Per-chat conversation history
const chats = new Map();
const MAX_HISTORY = 16;

function getHistory(chatId) {
  if (!chats.has(chatId)) chats.set(chatId, []);
  return chats.get(chatId);
}

function stripTags(text) {
  return text.replace(/<[^>]+>/g, "").replace(/\s{2,}/g, " ").trim();
}

function pcmToWav(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;

  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}

async function generateReply(chatId, userParts) {
  const history = getHistory(chatId);
  history.push({ role: "user", parts: userParts });

  while (history.length > MAX_HISTORY) history.shift();

  const res = await fetch(`${GEMINI_BASE}/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: history,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Gemini chat error (${res.status}): ${err}`);
  }

  const data = await res.json();
  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
    || "അയ്യോ മോനേ, എനിക്കൊന്നും കിട്ടിയില്ല... ഒന്നുംകൂടി പറയ്.";

  history.push({ role: "model", parts: [{ text: reply }] });
  return reply;
}

async function synthesizeGeminiTTS(text) {
  const res = await fetch(`${GEMINI_BASE}/${GEMINI_TTS_MODEL}:generateContent?key=${GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: `Speak in a friendly, warm, expressive, natural conversational Malayalam tone:\n${text}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: GEMINI_VOICE },
          },
        },
      },
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Gemini TTS error (${res.status}): ${err}`);
  }

  const data = await res.json();
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw new Error("Gemini TTS returned no audio data.");

  const mime = part.inlineData.mimeType || "audio/L16;codec=pcm;rate=24000";
  const raw = Buffer.from(part.inlineData.data, "base64");

  if (mime.includes("pcm") || mime.includes("L16")) {
    const rateMatch = mime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    return { buffer: pcmToWav(raw, sampleRate), filename: "reply.wav", mime: "audio/wav" };
  }

  return { buffer: raw, filename: "reply.mp3", mime };
}

async function synthesizeEdgeTTS(text) {
  const tts = new MsEdgeTTS();
  await tts.setMetadata(EDGE_VOICE, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(stripTags(text), {
    rate: EDGE_RATE,
    pitch: EDGE_PITCH,
  });

  const chunks = [];
  for await (const chunk of audioStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return { buffer: Buffer.concat(chunks), filename: "reply.mp3", mime: "audio/mpeg" };
}

async function textToSpeech(text) {
  try {
    const audio = await synthesizeGeminiTTS(text);
    console.log(`TTS used: Gemini (${GEMINI_TTS_MODEL} / ${GEMINI_VOICE})`);
    return audio;
  } catch (err) {
    console.warn("Gemini TTS failed, falling back to Edge TTS:", err.message);
    const audio = await synthesizeEdgeTTS(text);
    console.log(`TTS used: Edge TTS (${EDGE_VOICE}, rate=${EDGE_RATE})`);
    return audio;
  }
}

async function tgCall(method, body) {
  const res = await fetch(`${TG_API}/${method}`, {
    method: "POST",
    headers: body instanceof FormData ? undefined : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  return res.json();
}

async function downloadTelegramFile(fileId) {
  const info = await tgCall("getFile", { file_id: fileId });
  const filePath = info?.result?.file_path;
  if (!filePath) throw new Error("Could not fetch Telegram file path.");

  const res = await fetch(`https://api.telegram.org/file/bot${TELEGRAM_TOKEN}/${filePath}`);
  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

async function sendAudioReply(chatId, audio, caption) {
  const isWav = audio.filename.endsWith(".wav");
  const field = isWav ? "audio" : "voice";
  const method = isWav ? "sendAudio" : "sendVoice";

  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append(field, new Blob([audio.buffer], { type: audio.mime }), audio.filename);
  if (caption) form.append("caption", caption.slice(0, 1024));
  if (isWav) {
    form.append("title", "കുഞ്ഞപ്പൻ");
    form.append("performer", "Kunjappan");
  }

  const res = await tgCall(method, form);
  if (!res.ok) {
    console.warn(`${method} failed, sending text only:`, res.description);
    await tgCall("sendMessage", { chat_id: chatId, text: caption });
  }
}

async function handleMessage(msg) {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();

  if (text === "/start") {
    chats.delete(chatId);
    await tgCall("sendMessage", {
      chat_id: chatId,
      text: "നമസ്കാരം മക്കളേ! ഞാൻ കുഞ്ഞപ്പൻ. ഒരു വോയ്‌സ് മെസ്സേജോ ടെക്‌സ്റ്റോ അയക്ക്, നമുക്കൊന്ന് വർത്തമാനം പറയാം.",
    });
    return;
  }

  if (text === "/reset") {
    chats.delete(chatId);
    await tgCall("sendMessage", {
      chat_id: chatId,
      text: "ശരി, പഴയതൊക്കെ മറന്നു. പുതിയതായി തുടങ്ങാം!",
    });
    return;
  }

  let userParts = null;

  if (text) {
    userParts = [{ text }];
  } else if (msg.voice) {
    await tgCall("sendChatAction", { chat_id: chatId, action: "record_voice" });
    const audioBuf = await downloadTelegramFile(msg.voice.file_id);
    userParts = [
      {
        inline_data: {
          mime_type: msg.voice.mime_type || "audio/ogg",
          data: audioBuf.toString("base64"),
        },
      },
      { text: "Listen to this voice message and reply naturally as Kunjappan." },
    ];
  } else {
    return;
  }

  try {
    await tgCall("sendChatAction", { chat_id: chatId, action: "record_voice" });
    const replyRaw = await generateReply(chatId, userParts);
    const caption = stripTags(replyRaw);
    const audio = await textToSpeech(replyRaw);
    await sendAudioReply(chatId, audio, caption);
  } catch (err) {
    console.error("Error handling message:", err);
    await tgCall("sendMessage", {
      chat_id: chatId,
      text: "അയ്യോ ചെറിയൊരു തടസ്സം വന്നു... ഒരു നിമിഷം കഴിഞ്ഞ് ഒന്നുകൂടി അയക്ക്.",
    });
  }
}

async function poll() {
  let offset = 0;
  console.log("കുഞ്ഞപ്പൻ ready. Ctrl+C to stop.");

  while (true) {
    try {
      const res = await tgCall("getUpdates", { timeout: 30, offset });
      if (res.ok && Array.isArray(res.result)) {
        for (const update of res.result) {
          offset = update.update_id + 1;
          if (update.message) {
            handleMessage(update.message).catch((e) => console.error(e));
          }
        }
      }
    } catch (err) {
      console.error("Polling error:", err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

poll();
