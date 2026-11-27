/**
 * ARIA Dedicated Cloud Backend
 *
 * Runs in Google Cloud Run, Render, Railway, or any standard container.
 * Mints short-lived ephemeral tokens for Gemini Live WebSockets without
 * exposing raw keys to mobile clients or APK builds.
 */

import express from "express";
import cors from "cors";
import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";

const app = express();
app.use(cors({ origin: "*" }));
app.use(express.json());

interface Vaulted {
  apiKey: string;
  createdAt: number;
  lastUsed: number;
}

const vault = new Map<string, Vaulted>();
const userVault = new Map<string, Vaulted>();

const TOKEN_LIFETIME_MS = 120_000;
const TOKEN_START_WINDOW_MS = 60_000;

async function mintToken(apiKey: string): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: "v1alpha" },
  });
  const now = Date.now();
  const token = await ai.authTokens.create({
    config: {
      uses: 1,
      expireTime: new Date(now + TOKEN_LIFETIME_MS).toISOString(),
      newSessionExpireTime: new Date(now + TOKEN_START_WINDOW_MS).toISOString(),
    },
  });
  if (!token.name) throw new Error("Token minted without name");
  return token.name;
}

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", service: "aria-cloud-backend", time: new Date().toISOString() });
});

app.post("/api/aria/key", async (req, res) => {
  const { apiKey, uid } = req.body ?? {};
  if (typeof apiKey !== "string" || apiKey.trim().length < 20) {
    return res.status(400).json({ error: "Invalid Gemini API key format." });
  }

  const key = apiKey.trim();
  try {
    await mintToken(key);
  } catch (err: any) {
    return res.status(401).json({ error: "Gemini rejected that API key.", detail: err.message });
  }

  const sessionId = crypto.randomBytes(32).toString("hex");
  const entry: Vaulted = { apiKey: key, createdAt: Date.now(), lastUsed: Date.now() };
  vault.set(sessionId, entry);
  if (typeof uid === "string" && uid.trim()) {
    userVault.set(uid.trim(), entry);
  }

  res.json({ sessionId });
});

app.post("/api/aria/session-check", (req, res) => {
  const { sessionId, uid } = req.body ?? {};
  const hasKey =
    (typeof sessionId === "string" && vault.has(sessionId)) ||
    (typeof uid === "string" && userVault.has(uid.trim()));
  res.json({ ready: Boolean(hasKey) });
});

app.post("/api/aria/token", async (req, res) => {
  const { sessionId, uid } = req.body ?? {};
  let entry: Vaulted | undefined;
  if (typeof sessionId === "string") entry = vault.get(sessionId);
  if (!entry && typeof uid === "string" && uid.trim()) entry = userVault.get(uid.trim());

  if (!entry) {
    return res.status(409).json({ error: "Session expired. Please re-enter your API key." });
  }

  try {
    const token = await mintToken(entry.apiKey);
    entry.lastUsed = Date.now();
    res.json({ token });
  } catch (err: any) {
    res.status(502).json({ error: "Could not obtain token from Gemini.", detail: err.message });
  }
});

app.post("/api/aria/logout", (req, res) => {
  const { sessionId, uid } = req.body ?? {};
  if (typeof sessionId === "string") vault.delete(sessionId);
  if (typeof uid === "string") userVault.delete(uid.trim());
  res.json({ success: true });
});

const port = Number(process.env.PORT) || 8080;
app.listen(port, "0.0.0.0", () => {
  console.log(`ARIA Cloud Backend listening on port ${port}`);
});
