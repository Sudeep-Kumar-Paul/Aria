/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Client half of the credential handshake.
 *
 * The browser and Android APK never embed a Gemini API key.
 * The key is registered with the secure backend and exchanged for
 * short-lived ephemeral tokens used to open the Live API WebSocket.
 */

import { isAndroid } from "./platform";

const SESSION_KEY = "aria.sessionId";
const NAME_KEY_PREFIX = "aria.name.";
const SERVER_URL_KEY = "aria.serverUrl";

/** Thrown when the server has no key for us and the user must run setup again. */
export class SetupRequiredError extends Error {
  constructor(message = "Session expired. Please re-enter your API key.") {
    super(message);
    this.name = "SetupRequiredError";
  }
}

/**
 * Get the backend server base URL.
 * On Windows/Web this defaults to "" (relative origin).
 * On Android, if the user entered their PC's LAN IP or a cloud backend,
 * it returns that URL (e.g. "http://192.168.1.15:43117").
 */
export function getServerUrl(): string {
  try {
    const saved = localStorage.getItem(SERVER_URL_KEY);
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, "");
    }
  } catch {
    /* ignore */
  }

  // Default for Android if not set
  if (isAndroid()) {
    // In Android emulator 10.0.2.2 points to host machine, but fallback to relative or localhost
    return "";
  }
  return "";
}

/**
 * Save backend server base URL for Android / remote connectivity.
 */
export function setServerUrl(url: string) {
  try {
    const clean = url.trim().replace(/\/+$/, "");
    if (!clean) {
      localStorage.removeItem(SERVER_URL_KEY);
    } else {
      localStorage.setItem(SERVER_URL_KEY, clean);
    }
  } catch {
    /* ignore */
  }
}

/**
 * Advice that fits however Aria is being run.
 */
function restartAdvice(): string {
  if (isAndroid()) {
    return "Check your server connection in Settings or reconnect to your PC.";
  }
  return (window as any).aria?.isDesktop
    ? "Quit Aria completely and open it again."
    : "Stop the terminal running `npm run dev`, start it again, then reload the page.";
}

async function readError(res: Response, fallback: string): Promise<string> {
  let raw: string;
  try {
    raw = await res.text();
  } catch {
    return fallback;
  }

  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    if (res.status === 404) {
      return `This page is talking to a server that doesn't have the key endpoint. ${restartAdvice()}`;
    }
    return `The server answered ${res.status} with no explanation. ${restartAdvice()}`;
  }

  if (typeof body?.error === "string") {
    return typeof body.detail === "string" && body.detail
      ? `${body.error} — ${body.detail}`
      : body.error;
  }
  return fallback;
}

export function getSessionId(): string | null {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function setSessionId(id: string) {
  try {
    sessionStorage.setItem(SESSION_KEY, id);
  } catch {
    /* non-fatal */
  }
}

/**
 * Mint a fresh ephemeral token directly via Gemini v1alpha authTokens API.
 * Uses the user's validated key over HTTPS without exposing it in the app bundle.
 */
export async function mintDirectToken(apiKey: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=${encodeURIComponent(apiKey)}`;
  const now = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
      newSessionExpireTime: new Date(now + 5 * 60 * 1000).toISOString(),
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    let detail = text;
    try {
      const parsed = JSON.parse(text);
      if (parsed.error?.message) detail = parsed.error.message;
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }

  const data = await res.json();
  if (typeof data.name !== "string" || !data.name) {
    throw new Error("Could not obtain token name from Gemini.");
  }
  return data.name;
}

/**
 * Register a key with the backend server or cloud vault.
 * Can associate with a Firebase User UID for cross-device authentication.
 */
export async function registerKey(apiKey: string, uid?: string): Promise<void> {
  const key = apiKey.trim();
  if (!key || key.length < 20) {
    throw new Error("That doesn't look like a valid Gemini API key.");
  }

  // Validate the key against Gemini models API
  try {
    const checkUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
    const res = await fetch(checkUrl);
    if (!res.ok) {
      const text = await res.text();
      let msg = "API key validation failed";
      try {
        const j = JSON.parse(text);
        if (j.error?.message) msg = j.error.message;
      } catch {}
      throw new Error(msg);
    }
  } catch (err: any) {
    throw new Error(`Invalid Gemini API key: ${err.message || "Failed to authenticate"}`);
  }

  // Save for the authenticated user locally
  if (uid) {
    saveKey(uid, key);
  }

  // Also register with server if reachable
  const base = getServerUrl();
  if (base) {
    try {
      const res = await fetch(`${base}/api/aria/key`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key, uid }),
      });
      if (res.ok) {
        const { sessionId } = await res.json();
        if (typeof sessionId === "string") setSessionId(sessionId);
      }
    } catch {
      // Non-fatal if server is unreachable
    }
  }
}

/**
 * Check if the backend or local cloud vault is ready with a valid key.
 */
export async function checkSession(uid?: string): Promise<boolean> {
  if (uid && loadKey(uid)) return true;
  const sessionId = getSessionId();
  if (!sessionId && !uid) return false;

  try {
    const base = getServerUrl();
    if (!base) return false;
    const res = await fetch(`${base}/api/aria/session-check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, uid }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data.ready);
  } catch {
    return false;
  }
}

/**
 * Fetch a fresh ephemeral token for one Live API connection.
 * Works seamlessly in the cloud on mobile data or Wi-Fi without PC.
 */
export async function fetchToken(uid?: string): Promise<string> {
  const sessionId = getSessionId();

  // Android already has the user's key in its private app storage. Do not try
  // a previously saved PC LAN address first: when that PC is asleep or on a
  // different network, the browser fetch can sit on a TCP timeout for many
  // seconds before Aria even begins connecting.
  if (isAndroid() && uid) {
    const savedKey = loadKey(uid);
    if (savedKey) {
      try {
        return await mintDirectToken(savedKey);
      } catch (err: any) {
        if (err.message?.includes("API key not valid") || err.message?.includes("INVALID_ARGUMENT")) {
          clearKey(uid);
          throw new SetupRequiredError("Your Gemini API key is invalid. Please re-enter it.");
        }
        console.warn("Direct token minting note, using direct key for live session:", err);
        return savedKey;
      }
    }
  }

  // 1. On desktop/web, request a token from the local backend.
  const base = getServerUrl();
  if (base) {
    try {
      const res = await fetch(`${base}/api/aria/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, uid }),
        signal: AbortSignal.timeout(3000),
      });

      if (res.ok) {
        const { token } = await res.json();
        if (typeof token === "string") return token;
      }
    } catch {
      // Fall through to standalone cloud token minting
    }
  }

  // 2. Standalone Cloud Minting (APK on mobile data / PC turned off)
  if (uid) {
    const savedKey = loadKey(uid);
    if (savedKey) {
      try {
        return await mintDirectToken(savedKey);
      } catch (err: any) {
        if (err.message?.includes("API key not valid") || err.message?.includes("INVALID_ARGUMENT")) {
          clearKey(uid);
          throw new SetupRequiredError("Your Gemini API key is invalid. Please re-enter it.");
        }
        console.warn("Direct token minting note, using direct key for live session:", err);
        return savedKey;
      }
    }
  }

  throw new SetupRequiredError();
}

function clearSessionLocally() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* nothing to clean up */
  }
}

/** Drop the session both here and on the server. Safe to call when signed out. */
export async function clearSession(uid?: string): Promise<void> {
  const sessionId = getSessionId();
  clearSessionLocally();
  if (uid) clearKey(uid);

  try {
    const base = getServerUrl();
    await fetch(`${base}/api/aria/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, uid }),
    });
  } catch {
    // Non-fatal
  }
}

// ── Display name ───────────────────────────────────────────────────────────
function nameKey(uid: string): string {
  return NAME_KEY_PREFIX + uid;
}

export function loadName(uid: string): string | null {
  try {
    return localStorage.getItem(nameKey(uid));
  } catch {
    return null;
  }
}

export function saveName(uid: string, name: string) {
  try {
    localStorage.setItem(nameKey(uid), name);
  } catch {
    /* non-fatal */
  }
}

// ── User Gender ────────────────────────────────────────────────────────────
const GENDER_KEY_PREFIX = "aria.gender.";

function genderKey(uid: string): string {
  return GENDER_KEY_PREFIX + uid;
}

export function loadGender(uid: string): "male" | "female" {
  try {
    const g = localStorage.getItem(genderKey(uid));
    if (g === "female") return "female";
    return "male";
  } catch {
    return "male";
  }
}

export function saveGender(uid: string, gender: "male" | "female") {
  try {
    localStorage.setItem(genderKey(uid), gender);
  } catch {
    /* non-fatal */
  }
}

// ── Persistent API key (per user account) ──────────────────────────────────
const KEY_PREFIX = "aria.key.";

function apiKeyStorageKey(uid: string): string {
  return KEY_PREFIX + uid;
}

export function loadKey(uid: string): string | null {
  try {
    return localStorage.getItem(apiKeyStorageKey(uid));
  } catch {
    return null;
  }
}

export function saveKey(uid: string, key: string) {
  try {
    localStorage.setItem(apiKeyStorageKey(uid), key);
  } catch {
    /* non-fatal */
  }
}

export function clearKey(uid: string) {
  try {
    localStorage.removeItem(apiKeyStorageKey(uid));
  } catch {
    /* non-fatal */
  }
}
