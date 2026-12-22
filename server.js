// API REST pour le chatbot "GPT-6 Luna" de yiaho.com (plugin WordPress AI Engine Pro).
// Routes :
//   GET /api?chat=bonjour&uid=123
//   GET /api?chat=décrivez bien cette photo&image_url=URL_IMAGE_ICI&uid=123
//   GET /api?reset=1&uid=123            -> efface l'historique de l'uid

import express from "express";
import crypto from "node:crypto";

const PORT = Number(process.env.PORT || 3000);
const REST = "https://www.yiaho.com/en/wp-json";
const BOT_ID = process.env.BOT_ID || "chatbot-gpt-6-luna-en";
const CONTEXT_ID = Number(process.env.CONTEXT_ID || 11899);
const MAX_HISTORY = Number(process.env.MAX_HISTORY || 20);
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MIN || 60) * 60_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const BASE_HEADERS = {
  "User-Agent": UA,
  Origin: "https://www.yiaho.com",
  Referer: "https://www.yiaho.com/en/free-gpt-6/",
};

const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- Nonce REST (renouvelé automatiquement) ----------
let nonce = null;
let nonceAt = 0;
async function getNonce(force = false) {
  if (!force && nonce && Date.now() - nonceAt < 6 * 3600_000) return nonce;
  const res = await fetch(`${REST}/mwai/v1/start_session`, {
    method: "POST",
    headers: { ...BASE_HEADERS, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.restNonce) throw httpError(502, "Impossible d'obtenir une session yiaho");
  nonce = data.restNonce;
  nonceAt = Date.now();
  return nonce;
}

// Requête avec un nouvel essai si le nonce a expiré
async function yiaho(path, makeInit) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const n = await getNonce(attempt > 0);
    const init = makeInit();
    const res = await fetch(`${REST}${path}`, {
      ...init,
      headers: { ...BASE_HEADERS, ...init.headers, "X-WP-Nonce": n },
      signal: AbortSignal.timeout(120_000),
    });
    const data = await res.json().catch(() => ({}));
    if ((res.status === 401 || res.status === 403) && attempt === 0) continue;
    if (!res.ok || data.success === false) {
      throw httpError(502, `yiaho : ${data.message || res.statusText} (HTTP ${res.status})`);
    }
    return data;
  }
}

// ---------- Image : URL -> upload sur yiaho -> fileId ----------
async function uploadImage(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw httpError(400, "image_url invalide"); }
  if (!/^https?:$/.test(parsed.protocol)) throw httpError(400, "image_url doit être en http(s)");

  const img = await fetch(parsed, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
  if (!img.ok) throw httpError(400, `Téléchargement de l'image impossible (HTTP ${img.status})`);
  const type = (img.headers.get("content-type") || "").split(";")[0].trim();
  if (!/^image\/(png|jpe?g|gif|webp)$/.test(type)) throw httpError(400, `Format d'image non supporté (${type || "inconnu"})`);
  const buf = Buffer.from(await img.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw httpError(413, "Image trop volumineuse (max 10 Mo)");

  const ext = type.split("/")[1].replace("jpeg", "jpg");
  const data = await yiaho("/mwai-ui/v1/files/upload", () => {
    const form = new FormData();
    form.append("file", new Blob([buf], { type }), `image.${ext}`);
    form.append("type", "N/A");
    form.append("purpose", "vision");
    return { method: "POST", body: form, headers: {} };
  });
  const id = data?.data?.id;
  if (!id) throw httpError(502, "Upload de l'image refusé par yiaho");
  return id;
}

// ---------- Mémoire par uid ----------
const sessions = new Map(); // uid -> { chatId, messages, updatedAt }
function getSession(uid) {
  let s = sessions.get(uid);
  if (!s) {
    s = { chatId: crypto.randomBytes(5).toString("hex"), messages: [], updatedAt: Date.now() };
    sessions.set(uid, s);
  }
  s.updatedAt = Date.now();
  return s;
}
setInterval(() => {
  const now = Date.now();
  for (const [uid, s] of sessions) if (now - s.updatedAt > SESSION_TTL_MS) sessions.delete(uid);
}, 60_000).unref();

const msg = (role, content) => ({
  id: crypto.randomBytes(4).toString("hex"),
  role,
  content,
  who: role === "user" ? "You: " : "GPT-6 Luna: ",
  timestamp: Date.now(),
});

// ---------- Serveur ----------
const app = express();
app.set("json spaces", 2);

app.get("/api", async (req, res) => {
  const chat = String(req.query.chat ?? "").trim();
  const uid = String(req.query.uid ?? "").trim();
  const imageUrl = String(req.query.image_url ?? "").trim();
  const reset = ["1", "true", "yes"].includes(String(req.query.reset ?? "").toLowerCase());

  if (!uid) return res.status(400).json({ status: false, error: "Paramètre 'uid' requis" });
  if (reset) {
    sessions.delete(uid);
    if (!chat) return res.json({ status: true, uid, message: "Historique effacé" });
  }
  if (!chat) return res.status(400).json({ status: false, error: "Paramètre 'chat' requis" });

  try {
    const s = getSession(uid);
    const fileId = imageUrl ? await uploadImage(imageUrl) : null;

    const data = await yiaho("/mwai-ui/v1/chats/submit", () => ({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        botId: BOT_ID,
        customId: null,
        session: "N/A",
        chatId: s.chatId,
        contextId: CONTEXT_ID,
        messages: s.messages,
        newMessage: chat,
        newFileId: fileId,
        newFileIds: fileId ? [fileId] : [],
        stream: false,
      }),
    }));

    const reply = String(data.reply ?? "").trim();
    if (!reply) throw httpError(502, "Réponse vide de yiaho");

    s.messages.push(msg("user", imageUrl ? `${chat}\n[image : ${imageUrl}]` : chat), msg("assistant", reply));
    if (s.messages.length > MAX_HISTORY) s.messages.splice(0, s.messages.length - MAX_HISTORY);

    res.json({ status: true, uid, model: "GPT-6 Luna (yiaho.com)", response: reply });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, error: err.message || "Erreur interne" });
  }
});

app.get("/", (_req, res) => res.json({
  status: true,
  usage: {
    texte: "/api?chat=bonjour&uid=123",
    image: "/api?chat=décrivez bien cette photo&image_url=URL_IMAGE_ICI&uid=123",
    reset: "/api?reset=1&uid=123",
  },
}));

export default app;

// Local uniquement : sur Vercel, l'application est exécutée comme fonction
// serverless via api/index.js, sans app.listen().
if (!process.env.VERCEL) {
  app.listen(PORT, () => console.log(`API prête sur http://localhost:${PORT}`));
}
