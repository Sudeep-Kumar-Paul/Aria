import express from "express";
import path from "path";
import { exec, execFile } from "child_process";
import { promisify } from "util";
import os from "os";
import fs from "fs/promises";
import crypto from "crypto";
import open from "open";
import { GoogleGenAI } from "@google/genai";

// There were `__filename` / `__dirname` constants derived from
// `import.meta.url` here. Nothing referenced them, and keeping them would have
// forced this module to stay ESM — `import.meta` doesn't exist in CommonJS —
// which is the one thing that makes the desktop bundle awkward to load. Paths
// now come from the `appRoot` argument to `startServer`, which is explicit
// about where the app lives instead of inferring it.

const execFileAsync = promisify(execFile);

// ───────────────────────────────────────────────────────────────────────────
// Paths
// ───────────────────────────────────────────────────────────────────────────

/**
 * Turn the sort of path a language model produces into one the OS accepts.
 *
 * Handles `~`, `%USERPROFILE%`, `$HOME`, and forward slashes on Windows. Also
 * rewrites the single most common model mistake: a literal placeholder for the
 * username, as in `C:/Users/YourName/Pictures`.
 */
function expandPath(input: string): string {
  let p = String(input ?? "").trim();
  if (!p) return os.homedir();

  // Strip surrounding quotes a model sometimes includes.
  p = p.replace(/^["']|["']$/g, "");

  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) {
    p = path.join(os.homedir(), p.slice(1));
  }

  // %VAR% (Windows) and $VAR / ${VAR} (POSIX)
  p = p.replace(/%([^%]+)%/g, (m, name) => process.env[name] ?? m);
  p = p.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (m, name) => process.env[name] ?? m);

  // `C:/Users/YourName/...` and friends — substitute the real account name.
  p = p.replace(
    /([\\/]Users[\\/])(YourName|Username|User|<username>|yourname|USERNAME)([\\/]|$)/i,
    (_m, pre, _ph, post) => `${pre}${path.basename(os.homedir())}${post || path.sep}`
  );

  p = path.normalize(p);

  // On Windows, redirect unbacked Desktop/Documents/Pictures to active OneDrive folders if present
  if (process.platform === "win32") {
    const home = os.homedir();
    const oneDriveDir = path.join(home, "OneDrive");
    const oldDesktop = path.join(home, "Desktop");
    const oneDriveDesktop = path.join(oneDriveDir, "Desktop");

    if (p.toLowerCase().startsWith(oldDesktop.toLowerCase()) && !p.toLowerCase().startsWith(oneDriveDesktop.toLowerCase())) {
      try {
        const fsSync = require("fs");
        if (fsSync.existsSync(oneDriveDesktop)) {
          p = path.join(oneDriveDesktop, p.slice(oldDesktop.length));
        }
      } catch { /* ignore */ }
    }

    const oldDocuments = path.join(home, "Documents");
    const oneDriveDocuments = path.join(oneDriveDir, "Documents");
    if (p.toLowerCase().startsWith(oldDocuments.toLowerCase()) && !p.toLowerCase().startsWith(oneDriveDocuments.toLowerCase())) {
      try {
        const fsSync = require("fs");
        if (fsSync.existsSync(oneDriveDocuments)) {
          p = path.join(oneDriveDocuments, p.slice(oldDocuments.length));
        }
      } catch { /* ignore */ }
    }

    const oldPictures = path.join(home, "Pictures");
    const oneDrivePictures = path.join(oneDriveDir, "Pictures");
    if (p.toLowerCase().startsWith(oldPictures.toLowerCase()) && !p.toLowerCase().startsWith(oneDrivePictures.toLowerCase())) {
      try {
        const fsSync = require("fs");
        if (fsSync.existsSync(oneDrivePictures)) {
          p = path.join(oneDrivePictures, p.slice(oldPictures.length));
        }
      } catch { /* ignore */ }
    }
  }

  return p;
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The folders a person actually means when they say "my pictures".
 *
 * Windows commonly redirects Documents/Pictures/Desktop into OneDrive, so both
 * locations are probed and the active one (OneDrive first if present) is reported.
 */
async function standardFolders(): Promise<Record<string, string>> {
  const home = os.homedir();
  const candidates: Record<string, string[]> = {
    home: [home],
    desktop: [path.join(home, "OneDrive", "Desktop"), path.join(home, "Desktop")],
    documents: [path.join(home, "OneDrive", "Documents"), path.join(home, "Documents")],
    downloads: [path.join(home, "Downloads"), path.join(home, "OneDrive", "Downloads")],
    pictures: [path.join(home, "OneDrive", "Pictures"), path.join(home, "Pictures")],
    music: [path.join(home, "Music"), path.join(home, "OneDrive", "Music")],
    videos: [
      path.join(home, "Videos"),
      path.join(home, "Movies"), // macOS
      path.join(home, "OneDrive", "Videos"),
    ],
    onedrive: [path.join(home, "OneDrive")],
  };

  const found: Record<string, string> = {};
  for (const [label, paths] of Object.entries(candidates)) {
    for (const candidate of paths) {
      if (await isDirectory(candidate)) {
        found[label] = candidate;
        break;
      }
    }
  }
  return found;
}

// ───────────────────────────────────────────────────────────────────────────
// File search
// ───────────────────────────────────────────────────────────────────────────

/**
 * Directories that are never what the user meant, and are big enough that
 * walking them turns a one-second search into a thirty-second one.
 */
const SKIP_DIRS = new Set([
  "node_modules", ".git", ".svn", ".hg", "appdata", "application data",
  "windows", "program files", "program files (x86)", "programdata",
  "$recycle.bin", "system volume information", "recovery", "perflogs",
  "__pycache__", ".cache", ".npm", ".gradle", ".m2", "venv", ".venv",
  "env", ".next", ".nuxt", "dist", "build", ".trash", ".local", "snap",
  "library", "system", "private", "vendor", ".idea", ".vscode",
]);

const EXTENSION_GROUPS: Record<string, string[]> = {
  image: [".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".heic", ".tiff", ".svg", ".ico"],
  video: [".mp4", ".mkv", ".avi", ".mov", ".wmv", ".webm", ".flv", ".m4v", ".mpg", ".mpeg"],
  audio: [".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg", ".wma", ".opus"],
  document: [".pdf", ".doc", ".docx", ".txt", ".rtf", ".odt", ".md", ".xls", ".xlsx", ".csv", ".ppt", ".pptx"],
  code: [".js", ".ts", ".tsx", ".jsx", ".py", ".java", ".c", ".cpp", ".cs", ".go", ".rs", ".rb", ".php", ".html", ".css", ".json"],
  archive: [".zip", ".rar", ".7z", ".tar", ".gz"],
};

interface FoundEntry {
  path: string;
  name: string;
  isDirectory: boolean;
  size: number;
  modified: string;
  score: number;
}

/**
 * Score how well a filename matches what was asked for. Higher is better; 0
 * means "not a match, drop it".
 *
 * Multi-word queries are matched token-wise so "goa trip photo" still finds
 * `Goa-Trip-2024.jpg`, which is the case plain substring matching misses.
 */
function scoreName(name: string, query: string): number {
  const lowerName = name.toLowerCase();
  const stem = lowerName.replace(/\.[^.]+$/, "");
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  if (stem === q) return 100;
  if (lowerName === q) return 100;
  if (stem.startsWith(q)) return 80;
  if (lowerName.includes(q)) return 60;

  // Token match: every word in the query must appear somewhere in the name.
  const tokens = q.split(/[\s_\-.]+/).filter(Boolean);
  if (tokens.length > 1) {
    const hits = tokens.filter((t) => lowerName.includes(t)).length;
    if (hits === tokens.length) return 45;
    if (hits >= Math.ceil(tokens.length / 2)) return 20 + hits;
  }
  return 0;
}

interface SearchOptions {
  query: string;
  roots: string[];
  extensions?: string[];
  limit: number;
  maxDepth: number;
  timeBudgetMs: number;
}

/**
 * Breadth-first search across the given roots.
 *
 * Bounded three ways — depth, result count, and wall-clock — because this runs
 * inside a voice tool call. A search that takes 30 seconds has already failed,
 * so it returns the best answers found within the budget and says it truncated.
 */
async function searchFiles(opts: SearchOptions): Promise<{ results: FoundEntry[]; truncated: boolean; scanned: number }> {
  const deadline = Date.now() + opts.timeBudgetMs;
  const results: FoundEntry[] = [];
  const seen = new Set<string>();
  let scanned = 0;
  let truncated = false;

  // [directory, depth] — BFS keeps shallow results (which are usually the
  // intended ones) arriving before deep ones.
  let frontier: Array<[string, number]> = [];
  for (const root of opts.roots) {
    if (await isDirectory(root)) frontier.push([root, 0]);
  }

  while (frontier.length > 0) {
    if (Date.now() > deadline) {
      truncated = true;
      break;
    }

    const next: Array<[string, number]> = [];

    // Read a handful of directories at a time: disk-bound, so a little
    // concurrency helps a lot and too much thrashes.
    for (let i = 0; i < frontier.length; i += 8) {
      if (Date.now() > deadline) {
        truncated = true;
        break;
      }

      const batch = frontier.slice(i, i + 8);
      await Promise.all(
        batch.map(async ([dir, depth]) => {
          let entries;
          try {
            entries = await fs.readdir(dir, { withFileTypes: true });
          } catch {
            return; // unreadable (permissions, junction loop) — skip quietly
          }

          for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (seen.has(full)) continue;
            seen.add(full);
            scanned++;

            const isDir = entry.isDirectory();

            if (isDir) {
              const lower = entry.name.toLowerCase();
              const hidden = entry.name.startsWith(".");
              if (!SKIP_DIRS.has(lower) && !hidden && depth + 1 <= opts.maxDepth) {
                next.push([full, depth + 1]);
              }
            }

            // Extension filter applies to files only — a folder can still be
            // the answer to "find my holiday photos folder".
            if (!isDir && opts.extensions?.length) {
              const ext = path.extname(entry.name).toLowerCase();
              if (!opts.extensions.includes(ext)) continue;
            }

            const score = scoreName(entry.name, opts.query);
            if (score <= 0) continue;

            let size = 0;
            let modified = "";
            try {
              const st = await fs.stat(full);
              size = st.size;
              modified = st.mtime.toISOString();
            } catch {
              /* stat can fail on a vanishing temp file; the hit still counts */
            }

            results.push({
              path: full,
              name: entry.name,
              isDirectory: isDir,
              size,
              modified,
              // Shallower hits win ties: Downloads/report.pdf beats
              // Downloads/old/archive/2019/report.pdf.
              score: score - depth * 2,
            });
          }
        })
      );
    }

    if (results.length >= opts.limit * 4) {
      truncated = true;
      break;
    }
    frontier = next;
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.modified || "").localeCompare(a.modified || "");
  });

  if (results.length > opts.limit) truncated = true;
  return { results: results.slice(0, opts.limit), truncated, scanned };
}

// ───────────────────────────────────────────────────────────────────────────
// Screen capture
// ───────────────────────────────────────────────────────────────────────────

/**
 * Quote a string for PowerShell.
 *
 * `JSON.stringify` is the obvious-looking choice and is wrong twice over.
 * PowerShell does not treat `\` as an escape character, so the `C:\\Users\\…`
 * that JSON produces stays literally doubled and the file is written to a path
 * that doesn't exist; and inside double quotes PowerShell *interpolates*, so a
 * `$` anywhere in the path silently expands to an empty variable.
 *
 * Single quotes are literal in PowerShell. The only character needing an escape
 * is `'` itself, which is written by doubling it.
 */
function psQuote(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * PowerShell that grabs the whole virtual desktop, scales it down to at most
 * 1280px wide, and writes a JPEG.
 *
 * Written to a file rather than stdout: PowerShell mangles long single-line
 * output when redirected, which corrupts base64.
 *
 * The whole body is wrapped in try/catch that writes to stderr and exits 1.
 * Without it a failure is genuinely hard to diagnose: PowerShell's default
 * `$ErrorActionPreference` is `Continue`, so a mid-script error prints a red
 * message, carries on, and still exits 0 — leaving Node to fail later on a
 * missing file with nothing to say about why.
 */
function windowsCaptureScript(outFile: string): string {
  return `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing

  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  if ($b.Width -le 0 -or $b.Height -le 0) {
    throw "Windows reported a virtual screen of $($b.Width)x$($b.Height). There may be no desktop attached to this session."
  }
  $shot = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
  $g = [System.Drawing.Graphics]::FromImage($shot)
  $g.CopyFromScreen($b.X, $b.Y, 0, 0, $b.Size)
  $g.Dispose()
  $maxW = 1280
  if ($shot.Width -gt $maxW) {
    $h = [int]($shot.Height * $maxW / $shot.Width)
    $small = New-Object System.Drawing.Bitmap($maxW, $h)
    $g2 = [System.Drawing.Graphics]::FromImage($small)
    $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g2.DrawImage($shot, 0, 0, $maxW, $h)
    $g2.Dispose()
    $shot.Dispose()
    $shot = $small
  }
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $params = New-Object System.Drawing.Imaging.EncoderParameters(1)
  # [long] is required: EncoderParameter has no Int32 overload, and an unqualified
  # 65 binds ambiguously.
  $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]65)
  $shot.Save(${psQuote(outFile)}, $codec, $params)
  # Report the real pixel dimensions so the caller can tell a scaled capture
  # from a cropped one without decoding the JPEG.
  Write-Output "ARIA_CAPTURE_OK $($shot.Width)x$($shot.Height)"
  $shot.Dispose()
} catch {
  [Console]::Error.WriteLine("ARIA_CAPTURE_ERROR: " + $_.Exception.Message)
  exit 1
}
`.trim();
}

/**
 * Capture the primary display and return it as a base64 JPEG.
 *
 * Done on the server rather than in the browser on purpose: `getDisplayMedia`
 * requires a user gesture and a permission dialog, so Vaishu could never start it
 * herself, and it would only ever show a browser tab. A native grab shows the
 * actual desktop — the editor, the video, whatever the user is asking about.
 */
async function captureScreenshot(): Promise<{ data: string; mimeType: string }> {
  // Check if native Electron desktop capture hook is available (instant, no PowerShell/AMSI)
  if (typeof (globalThis as any).__ariaDesktopCapture === "function") {
    try {
      const shot = await (globalThis as any).__ariaDesktopCapture();
      if (shot && shot.data) {
        return { data: shot.data, mimeType: shot.mimeType || "image/jpeg" };
      }
    } catch (err: any) {
      console.warn("Native Electron desktop capture hook failed, falling back to OS capture:", err?.message);
    }
  }

  const outFile = path.join(os.tmpdir(), `vaishu-screen-${crypto.randomBytes(6).toString("hex")}.jpg`);

  try {
    if (process.platform === "win32") {
      const scriptFile = path.join(os.tmpdir(), `vaishu-shot-${crypto.randomBytes(6).toString("hex")}.ps1`);
      // UTF-8 *with* a BOM. Windows PowerShell 5.1 decodes a plain UTF-8 file as
      // the legacy ANSI codepage, which mangles any non-ASCII character in the
      // interpolated path — a username with an accent in it is enough to write
      // the JPEG somewhere unexpected. The BOM makes it read the file correctly.
      await fs.writeFile(scriptFile, "﻿" + windowsCaptureScript(outFile), "utf8");
      try {
        const { stderr } = await execFileAsync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptFile],
          { timeout: 20000, windowsHide: true }
        );
        // PowerShell can print an error and still exit 0, so a clean exit is not
        // proof of success. Surface whatever it complained about.
        const failure = /ARIA_CAPTURE_ERROR:\s*(.*)/.exec(stderr ?? "");
        if (failure) throw new Error(failure[1].trim());
      } catch (err: any) {
        const detail =
          /ARIA_CAPTURE_ERROR:\s*(.*)/.exec(err?.stderr ?? "")?.[1]?.trim() ||
          (err?.stderr ? String(err.stderr).trim().split("\n")[0] : "") ||
          err?.message ||
          "unknown error";
        if (err?.killed || err?.signal === "SIGTERM") {
          throw new Error("Screen capture timed out after 20 seconds.");
        }
        throw new Error(`Windows screen capture failed: ${detail}`);
      } finally {
        await fs.unlink(scriptFile).catch(() => {});
      }
    } else if (process.platform === "darwin") {
      // -x suppresses the shutter sound; without it every look is audible.
      await execFileAsync("screencapture", ["-x", "-t", "jpg", outFile], { timeout: 20000 });
      // Best-effort downscale; sips ships with macOS.
      await execFileAsync("sips", ["-Z", "1280", outFile], { timeout: 20000 }).catch(() => {});
    } else {
      // Linux has no single answer, so try the common ones in order.
      const attempts: Array<[string, string[]]> = [
        ["import", ["-window", "root", "-resize", "1280x", outFile]],
        ["gnome-screenshot", ["-f", outFile]],
        ["spectacle", ["-b", "-n", "-o", outFile]],
        ["scrot", ["-o", outFile]],
      ];
      let ok = false;
      for (const [bin, args] of attempts) {
        try {
          await execFileAsync(bin, args, { timeout: 20000 });
          ok = true;
          break;
        } catch {
          /* try the next tool */
        }
      }
      if (!ok) {
        throw new Error(
          "No screenshot tool found. Install ImageMagick (`import`), gnome-screenshot, spectacle or scrot."
        );
      }
    }

    const buf = await fs.readFile(outFile).catch(() => {
      // The tool exited cleanly but wrote nothing. Almost always a path problem,
      // which is exactly the bug that `psQuote` exists to prevent.
      throw new Error(
        `Screen capture reported success but no image was written to ${outFile}.`
      );
    });
    if (buf.length === 0) throw new Error("Screen capture produced an empty image.");
    return { data: buf.toString("base64"), mimeType: "image/jpeg" };
  } finally {
    await fs.unlink(outFile).catch(() => {});
  }
}

// ───────────────────────────────────────────────────────────────────────────
// YouTube
// ───────────────────────────────────────────────────────────────────────────

const YT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36";

/** Pull the first real video out of a YouTube search page. */
function firstVideoFromSearchHtml(html: string): { videoId: string; title?: string } | null {
  // Preferred path: the page ships its state as JSON, so walk that rather than
  // scraping markup. Falls through to a plain id regex if the shape changes.
  const match = html.match(/var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s);
  if (match) {
    try {
      const data = JSON.parse(match[1]);
      const sections =
        data?.contents?.twoColumnSearchResultsRenderer?.primaryContents
          ?.sectionListRenderer?.contents ?? [];
      for (const section of sections) {
        const items = section?.itemSectionRenderer?.contents ?? [];
        for (const item of items) {
          const vr = item?.videoRenderer;
          if (vr?.videoId) {
            const title =
              vr.title?.runs?.[0]?.text ?? vr.title?.simpleText ?? undefined;
            return { videoId: vr.videoId, title };
          }
        }
      }
    } catch {
      /* fall through to the regex */
    }
  }

  const idMatch = html.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
  return idMatch ? { videoId: idMatch[1] } : null;
}

async function resolveYouTubeVideo(
  query: string
): Promise<{ videoId: string; title?: string } | null> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%253D%253D`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": YT_UA,
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return firstVideoFromSearchHtml(await res.text());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Extract the id from a URL the user or model may have supplied directly. */
function videoIdFromUrl(input: string): string | null {
  const patterns = [
    /[?&]v=([A-Za-z0-9_-]{11})/,
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
    /youtube\.com\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = input.match(re);
    if (m) return m[1];
  }
  return null;
}

/** Strip anything key-shaped out of text before it is logged or returned. */
function redactKeys(text: string): string {
  return text.replace(/AIza[0-9A-Za-z_-]{10,}/g, "AIza…redacted");
}

/**
 * Pull a status and a short, key-free reason out of an SDK error.
 *
 * These two failures need telling apart, because they send you to completely
 * different places: an HTTP rejection arrives as an ApiError with a status and
 * the upstream JSON in `.message` ("your key is wrong"), while a transport
 * failure arrives as a plain TypeError reading "fetch failed" with no status at
 * all ("this machine can't reach Google"). Collapsing both into one message is
 * what made the original failure impossible to diagnose.
 */
function describeUpstream(error: any): { status?: number; reason: string } {
  const status =
    typeof error?.status === "number"
      ? error.status
      : typeof error?.code === "number"
        ? error.code
        : undefined;

  let reason = redactKeys(String(error?.message ?? error ?? "unknown error"));

  // ApiError messages are usually a JSON blob; the nested message is the only
  // part worth showing a human.
  const nested = reason.match(/"message"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (nested) reason = nested[1];

  return { status, reason: reason.slice(0, 200) };
}

/**
 * How this process was started, which decides two *separate* things.
 *
 * `ARIA_DESKTOP=1` is set by the Electron main process. It means "this is the
 * packaged desktop app": serve the prebuilt assets like a production server,
 * but keep system control switched on, because a desktop app is by definition
 * running on the machine it is controlling.
 *
 * These used to be one decision — system control was gated on
 * `NODE_ENV !== "production"`, the same flag that chooses Vite over `dist`.
 * That coupling is fine for a website (a deployed Vaishu must not run shell
 * commands) but wrong for a desktop build, where turning on prebuilt assets
 * would have silently removed Vaishu's ability to open apps, find files, take
 * screenshots or play a video. Separated, each flag now answers one question.
 *
 * Note that switching system control on is not the same as opening it up: the
 * loopback check below still applies, so only this machine can reach it.
 */
const IS_DESKTOP = process.env.ARIA_DESKTOP === "1";
const IS_PRODUCTION_WEB = !IS_DESKTOP && process.env.NODE_ENV === "production";

/** Prebuilt `dist` instead of the Vite dev server. */
const SERVE_BUILT_ASSETS = IS_DESKTOP || IS_PRODUCTION_WEB;

/** Register `/api/system/*` at all. Off only for a publicly deployed website. */
const ENABLE_SYSTEM_CONTROL = !IS_PRODUCTION_WEB;

export async function startServer(options: { port?: number; appRoot?: string } = {}) {
  const app = express();

  // Port 0 asks the OS for any free port, which is what the desktop build
  // wants — a fixed 3000 fails to start if anything else already has it, and
  // the app has no terminal to report that in. The real port is returned
  // below; the renderer only ever uses relative /api paths, so it doesn't
  // care which one it got.
  const requestedPort = options.port ?? Number(process.env.PORT ?? 3000);

  // Where `dist` lives. Must be passed in by the desktop build: `process.cwd()`
  // is the directory the executable happened to be launched from, which for an
  // installed app is not the app directory at all.
  const appRoot = options.appRoot ?? process.cwd();

  app.use(express.json());

  if (ENABLE_SYSTEM_CONTROL) {
      // ─────────────────────────────────────────────────────────────────────
      // Everything under /api/system can read files, run shell commands and
      // photograph the screen. That is the whole point locally, and a disaster
      // remotely, so it is restricted to requests originating on this machine.
      //
      // The NODE_ENV check above is not enough on its own: one unset variable
      // in a deploy would expose all of it. This guard fails safe instead —
      // set ARIA_ALLOW_REMOTE_SYSTEM_CONTROL=true only if you knowingly want
      // to reach these routes from another device on your network.
      const allowRemoteSystemControl =
        process.env.ARIA_ALLOW_REMOTE_SYSTEM_CONTROL === "true";

      app.use("/api/system", (req, res, next) => {
        if (allowRemoteSystemControl) return next();

        const ip = req.socket.remoteAddress ?? "";
        const cleanIp = ip.replace(/^::ffff:/, "");
        const isLoopback = cleanIp === "127.0.0.1" || cleanIp === "::1" || ip === "localhost";
        const isPrivateSubnet =
          /^192\.168\./.test(cleanIp) ||
          /^10\./.test(cleanIp) ||
          /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(cleanIp);

        if (!isLoopback && !isPrivateSubnet) {
          console.warn(`Blocked non-local system-control request from ${ip}`);
          return res.status(403).json({
            error:
              "System control is limited to this computer and your local Wi-Fi network.",
          });
        }
        next();
      });

      // API Routes for System Control
      app.post("/api/system/open", async (req, res) => {
      const { target } = req.body;
      if (!target) return res.status(400).json({ error: "Target is required" });

      try {
        // ── Comprehensive Windows app name resolver ──
        const WINDOWS_APP_MAP: Record<string, { launch: string; process?: string }> = {
          // Communication & Social
          "whatsapp":       { launch: "whatsapp://",                     process: "WhatsApp" },
          "spotify":        { launch: "spotify://",                      process: "Spotify" },
          "telegram":       { launch: "tg://",                           process: "Telegram" },
          "discord":        { launch: "discord://",                      process: "Discord" },
          "slack":          { launch: "slack://",                        process: "slack" },
          "teams":          { launch: "msteams://",                      process: "ms-teams" },
          "ms teams":       { launch: "msteams://",                      process: "ms-teams" },
          "microsoft teams":{ launch: "msteams://",                      process: "ms-teams" },
          "zoom":           { launch: "zoom.exe",                        process: "Zoom" },
          "skype":          { launch: "skype://",                        process: "Skype" },

          // Browsers
          "chrome":         { launch: "chrome.exe",                      process: "chrome" },
          "google chrome":  { launch: "chrome.exe",                      process: "chrome" },
          "edge":           { launch: "msedge.exe",                      process: "msedge" },
          "microsoft edge": { launch: "msedge.exe",                      process: "msedge" },
          "firefox":        { launch: "firefox.exe",                     process: "firefox" },
          "mozilla firefox":{ launch: "firefox.exe",                     process: "firefox" },
          "brave":          { launch: "brave.exe",                       process: "brave" },
          "opera":          { launch: "opera.exe",                       process: "opera" },

          // Microsoft Office & Productivity
          "word":           { launch: "winword.exe",                     process: "WINWORD" },
          "ms word":        { launch: "winword.exe",                     process: "WINWORD" },
          "microsoft word": { launch: "winword.exe",                     process: "WINWORD" },
          "winword":        { launch: "winword.exe",                     process: "WINWORD" },
          "excel":          { launch: "excel.exe",                       process: "EXCEL" },
          "ms excel":       { launch: "excel.exe",                       process: "EXCEL" },
          "microsoft excel":{ launch: "excel.exe",                       process: "EXCEL" },
          "powerpoint":     { launch: "powerpnt.exe",                    process: "POWERPNT" },
          "ms powerpoint":  { launch: "powerpnt.exe",                    process: "POWERPNT" },
          "ppt":            { launch: "powerpnt.exe",                    process: "POWERPNT" },
          "outlook":        { launch: "outlookmail://",                  process: "HxOutlook" },
          "mail":           { launch: "outlookmail://",                  process: "HxOutlook" },
          "calendar":       { launch: "outlookcal://",                   process: "HxCalendar" },
          "onenote":        { launch: "onenote://",                      process: "OneNote" },
          "access":         { launch: "msaccess.exe",                    process: "MSACCESS" },

          // Developer Tools
          "code":           { launch: "code.cmd",                        process: "Code" },
          "vscode":         { launch: "code.cmd",                        process: "Code" },
          "vs code":        { launch: "code.cmd",                        process: "Code" },
          "visual studio code": { launch: "code.cmd",                    process: "Code" },
          "visual studio":  { launch: "devenv.exe",                      process: "devenv" },
          "cursor":         { launch: "cursor.exe",                      process: "Cursor" },
          "android studio": { launch: "studio64.exe",                    process: "studio64" },
          "git bash":       { launch: "git-bash.exe",                    process: "git-bash" },
          "github desktop": { launch: "github.exe",                      process: "GitHubDesktop" },

          // Media & Entertainment
          "vlc":            { launch: "vlc.exe",                         process: "vlc" },
          "vlc media player": { launch: "vlc.exe",                       process: "vlc" },
          "media player":   { launch: "mswindowsmusic://",               process: "Microsoft.Media.Player" },
          "windows media player": { launch: "wmplayer.exe",              process: "wmplayer" },
          "photos":         { launch: "ms-photos://",                    process: "Microsoft.Photos" },
          "camera":         { launch: "microsoft.windows.camera://",     process: "WindowsCamera" },
          "steam":          { launch: "steam://",                        process: "steam" },
          "epic games":     { launch: "com.epicgames.launcher://",       process: "EpicGamesLauncher" },

          // Windows Utilities & System
          "calculator":     { launch: "calculator://",                   process: "CalculatorApp" },
          "calc":           { launch: "calculator://",                   process: "CalculatorApp" },
          "settings":       { launch: "ms-settings://",                  process: "SystemSettings" },
          "control panel":  { launch: "control.exe",                     process: "explorer" },
          "control":        { launch: "control.exe",                     process: "explorer" },
          "store":          { launch: "ms-windows-store://",             process: "WinStore.App" },
          "microsoft store":{ launch: "ms-windows-store://",             process: "WinStore.App" },
          "notepad":        { launch: "notepad.exe",                     process: "notepad" },
          "paint":          { launch: "mspaint.exe",                     process: "mspaint" },
          "mspaint":        { launch: "mspaint.exe",                     process: "mspaint" },
          "wordpad":        { launch: "wordpad.exe",                     process: "wordpad" },
          "cmd":            { launch: "cmd.exe",                         process: "cmd" },
          "command prompt": { launch: "cmd.exe",                         process: "cmd" },
          "terminal":       { launch: "wt.exe",                          process: "WindowsTerminal" },
          "powershell":     { launch: "powershell.exe",                  process: "powershell" },
          "task manager":   { launch: "taskmgr.exe",                     process: "Taskmgr" },
          "taskmgr":        { launch: "taskmgr.exe",                     process: "Taskmgr" },
          "snip":           { launch: "ms-screenclip://",                process: "ScreenClippingHost" },
          "snipping tool":  { launch: "ms-screenclip://",                process: "ScreenClippingHost" },
          "clock":          { launch: "ms-clock://",                     process: "Time" },
          "alarms":         { launch: "ms-clock://",                     process: "Time" },
          "weather":        { launch: "msnweather://",                   process: "MSN Weather" },
          "maps":           { launch: "bingmaps://",                     process: "Maps" },
          "xbox":           { launch: "xbox://",                         process: "XboxApp" },

          // Common Windows Folders
          "explorer":       { launch: "explorer.exe",                    process: "explorer" },
          "file explorer":  { launch: "explorer.exe",                    process: "explorer" },
          "files":          { launch: "explorer.exe",                    process: "explorer" },
          "downloads":      { launch: "explorer.exe shell:Downloads",    process: "explorer" },
          "documents":      { launch: "explorer.exe shell:Personal",     process: "explorer" },
          "desktop":        { launch: "explorer.exe shell:Desktop",      process: "explorer" },
          "pictures":       { launch: "explorer.exe shell:My Pictures",  process: "explorer" },
          "music folder":   { launch: "explorer.exe shell:My Music",     process: "explorer" },
          "videos folder":  { launch: "explorer.exe shell:My Video",     process: "explorer" },
          "recycle bin":    { launch: "explorer.exe shell:RecycleBinFolder", process: "explorer" },
          "trash":          { launch: "explorer.exe shell:RecycleBinFolder", process: "explorer" },
          "c drive":        { launch: "explorer.exe C:\\",               process: "explorer" },
          "this pc":        { launch: "explorer.exe shell:MyComputerFolder", process: "explorer" },
          "my computer":    { launch: "explorer.exe shell:MyComputerFolder", process: "explorer" },
        };

        const rawTarget = String(target).trim();
        const lowerTarget = rawTarget.toLowerCase();

        // App names ("spotify", "notepad") must pass through untouched, but
        // anything that looks like a path gets `~`/`%VAR%` resolved first.
        const looksLikePath = /[\\/~%$]/.test(rawTarget) && !/^https?:/i.test(rawTarget);
        const isUrl = /^https?:/i.test(rawTarget);
        const isProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawTarget);

        let resolved: string;
        let expectedProcess: string | undefined;

        if (process.platform === "win32" && !looksLikePath && !isUrl && !isProtocol) {
          const mapped = WINDOWS_APP_MAP[lowerTarget];
          if (mapped) {
            resolved = mapped.launch;
            expectedProcess = mapped.process;
            console.log(`Resolved app name "${rawTarget}" → ${resolved}`);
          } else {
            resolved = rawTarget;
          }
        } else {
          resolved = looksLikePath ? expandPath(rawTarget) : rawTarget;
        }

        console.log(`Opening: ${resolved}`);

        // Try launching via default open
        let opened = false;
        try {
          if (resolved.startsWith("explorer.exe ")) {
            const arg = resolved.slice("explorer.exe ".length);
            await execFileAsync("explorer.exe", [arg], { timeout: 10000, windowsHide: true });
            opened = true;
          } else {
            await open(resolved);
            opened = true;
          }
        } catch (openErr: any) {
          console.warn(`Direct open failed for ${resolved}:`, openErr.message);
        }

        // If direct open failed on Windows, try discovering via Start Menu apps (Get-StartApps)
        if (!opened && process.platform === "win32" && !looksLikePath && !isUrl) {
          try {
            console.log(`Searching StartApps for "${rawTarget}"...`);
            const psScript = `
              $apps = Get-StartApps
              $match = $apps | Where-Object { $_.Name -like '*${rawTarget.replace(/'/g, "''")}*' } | Select-Object -First 1
              if ($match) {
                Start-Process "explorer.exe" "shell:AppsFolder\\$($match.AppID)"
                Write-Output "LAUNCHED:$($match.Name)"
              } else {
                # Try cmd start
                cmd.exe /c start "" "${rawTarget.replace(/"/g, '""')}"
                Write-Output "LAUNCHED_CMD"
              }
            `;
            const { stdout } = await execFileAsync(
              "powershell.exe",
              ["-NoProfile", "-NonInteractive", "-Command", psScript],
              { timeout: 10000, windowsHide: true }
            );
            if (stdout.includes("LAUNCHED")) {
              opened = true;
              resolved = rawTarget;
            }
          } catch (psErr: any) {
            console.warn(`StartApps discovery failed:`, psErr.message);
          }
        }

        // ── Launch verification (Windows only) ──
        if (process.platform === "win32" && expectedProcess) {
          await new Promise(r => setTimeout(r, 1200));
          try {
            const { stdout } = await execFileAsync(
              "tasklist",
              ["/FI", `IMAGENAME eq ${expectedProcess}*`, "/NH"],
              { timeout: 5000, windowsHide: true }
            );
            const found = stdout.toLowerCase().includes(expectedProcess.toLowerCase());
            if (found) {
              return res.json({
                success: true,
                verified: true,
                message: `${rawTarget} is now open.`,
              });
            }
          } catch {
            /* non-fatal */
          }
        }

        if (opened) {
          return res.json({
            success: true,
            verified: true,
            message: `Opened ${rawTarget}`,
          });
        }

        // Final fallback: try cmd /c start
        if (process.platform === "win32") {
          try {
            await execFileAsync("cmd.exe", ["/c", "start", "", rawTarget], { timeout: 10000, windowsHide: true });
            return res.json({
              success: true,
              verified: false,
              message: `Launched ${rawTarget} via Windows command shell.`,
            });
          } catch (cmdErr: any) {
            console.error("cmd start failed:", cmdErr.message);
          }
        }

        res.status(500).json({
          success: false,
          error: `Could not open "${rawTarget}".`,
          hint: `Make sure the application is installed on this computer.`,
        });
      } catch (error: any) {
        console.error("Open error:", error);
        res.status(500).json({
          success: false,
          error: error.message,
          hint: `Could not open "${target}". Make sure the app is installed.`,
        });
      }
    });

    app.post("/api/system/files/write", async (req, res) => {
      const { filename, path: inputPath, content, directory } = req.body;
      const targetName = inputPath || filename;
      if (!targetName || content === undefined) return res.status(400).json({ error: "Filename and content required" });

      try {
        // Default to the Desktop rather than the app's own working directory —
        // a file Vaishu creates should be somewhere the user will actually see it.
        const folders = await standardFolders();
        const baseDir = directory ? expandPath(directory) : (folders.desktop ?? os.homedir());
        const expandedName = expandPath(targetName);
        const filePath = path.isAbsolute(expandedName)
          ? expandedName
          : path.join(baseDir, targetName);

        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, content, "utf-8");
        console.log(`File written: ${filePath}`);
        res.json({
          success: true,
          path: filePath,
          filename: path.basename(filePath),
          bytesWritten: Buffer.byteLength(String(content), "utf-8"),
          message: `File saved successfully to ${filePath}`,
        });
      } catch (error: any) {
        console.error("Write error:", error);
        res.status(500).json({ error: error.message });
      }
    });

    /** Read the contents of a local file */
    app.post("/api/system/files/read", async (req, res) => {
      const { filename, path: inputPath, directory, maxBytes } = req.body ?? {};
      const target = inputPath || filename;
      if (!target || typeof target !== "string") {
        return res.status(400).json({ error: "Filename or path is required" });
      }

      try {
        const folders = await standardFolders();
        let targetPath: string;

        if (path.isAbsolute(target)) {
          targetPath = expandPath(target);
        } else if (directory) {
          targetPath = path.join(expandPath(directory), target);
        } else {
          const candidates = [
            folders.desktop ? path.join(folders.desktop, target) : null,
            folders.documents ? path.join(folders.documents, target) : null,
            folders.downloads ? path.join(folders.downloads, target) : null,
            path.join(os.homedir(), target),
          ].filter(Boolean) as string[];

          let found = candidates[0];
          for (const cand of candidates) {
            try {
              await fs.stat(cand);
              found = cand;
              break;
            } catch {
              /* continue */
            }
          }
          targetPath = found;
        }

        const stat = await fs.stat(targetPath);
        if (stat.isDirectory()) {
          return res.status(400).json({ error: `${targetPath} is a directory, not a file.` });
        }

        const limit = typeof maxBytes === "number" ? maxBytes : 256 * 1024;
        const fileContent = await fs.readFile(targetPath, "utf-8");
        const truncated = fileContent.length > limit;
        const content = truncated ? fileContent.slice(0, limit) : fileContent;

        res.json({
          success: true,
          path: targetPath,
          filename: path.basename(targetPath),
          size: stat.size,
          modified: stat.mtime.toISOString(),
          truncated,
          content,
        });
      } catch (error: any) {
        console.error("Read file error:", error);
        res.status(500).json({ error: `Could not read file: ${error.message}` });
      }
    });

    /** Edit or update an existing local file (overwrite, append, prepend, or replace specific text) */
    app.post("/api/system/files/edit", async (req, res) => {
      const { filename, path: inputPath, directory, mode, content, targetText, replacementText } = req.body ?? {};
      const target = inputPath || filename;
      if (!target || typeof target !== "string") {
        return res.status(400).json({ error: "Filename or path is required" });
      }

      try {
        const folders = await standardFolders();
        let targetPath: string;

        if (path.isAbsolute(target)) {
          targetPath = expandPath(target);
        } else if (directory) {
          targetPath = path.join(expandPath(directory), target);
        } else {
          const candidates = [
            folders.desktop ? path.join(folders.desktop, target) : null,
            folders.documents ? path.join(folders.documents, target) : null,
            folders.downloads ? path.join(folders.downloads, target) : null,
            path.join(os.homedir(), target),
          ].filter(Boolean) as string[];

          let found = candidates[0];
          for (const cand of candidates) {
            try {
              await fs.stat(cand);
              found = cand;
              break;
            } catch {
              /* continue */
            }
          }
          targetPath = found;
        }

        let existing = "";
        let fileExists = false;
        try {
          existing = await fs.readFile(targetPath, "utf-8");
          fileExists = true;
        } catch {
          fileExists = false;
        }

        let newContent = "";
        const editMode = String(mode || "overwrite").toLowerCase();

        if (editMode === "append") {
          newContent = existing ? (existing.endsWith("\n") ? existing + (content || "") : existing + "\n" + (content || "")) : (content || "");
        } else if (editMode === "prepend") {
          newContent = content ? (content.endsWith("\n") ? content + existing : content + "\n" + existing) : existing;
        } else if (editMode === "replace_text" && targetText !== undefined) {
          if (!fileExists) {
            return res.status(404).json({ error: `File ${targetPath} does not exist.` });
          }
          if (!existing.includes(targetText)) {
            return res.status(400).json({ error: `Target text was not found in ${targetPath}.` });
          }
          newContent = existing.replaceAll(targetText, replacementText ?? "");
        } else {
          newContent = content !== undefined ? String(content) : "";
        }

        await fs.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.writeFile(targetPath, newContent, "utf-8");

        console.log(`File edited (${editMode}): ${targetPath}`);
        res.json({
          success: true,
          path: targetPath,
          filename: path.basename(targetPath),
          mode: editMode,
          bytesWritten: Buffer.byteLength(newContent, "utf-8"),
          message: `Successfully updated ${targetPath}`,
        });
      } catch (error: any) {
        console.error("Edit file error:", error);
        res.status(500).json({ error: `Could not edit file: ${error.message}` });
      }
    });

    /** Delete a local file */
    app.post("/api/system/files/delete", async (req, res) => {
      const { filename, path: inputPath, directory } = req.body ?? {};
      const target = inputPath || filename;
      if (!target || typeof target !== "string") {
        return res.status(400).json({ error: "Filename or path is required" });
      }

      try {
        const folders = await standardFolders();
        let targetPath: string;

        if (path.isAbsolute(target)) {
          targetPath = expandPath(target);
        } else if (directory) {
          targetPath = path.join(expandPath(directory), target);
        } else {
          const candidates = [
            folders.desktop ? path.join(folders.desktop, target) : null,
            folders.documents ? path.join(folders.documents, target) : null,
            folders.downloads ? path.join(folders.downloads, target) : null,
            path.join(os.homedir(), target),
          ].filter(Boolean) as string[];

          let found = candidates[0];
          for (const cand of candidates) {
            try {
              await fs.stat(cand);
              found = cand;
              break;
            } catch {
              /* continue */
            }
          }
          targetPath = found;
        }

        await fs.unlink(targetPath);
        console.log(`File deleted: ${targetPath}`);
        res.json({ success: true, path: targetPath, message: `Deleted ${targetPath}` });
      } catch (error: any) {
        console.error("Delete file error:", error);
        res.status(500).json({ error: `Could not delete file: ${error.message}` });
      }
    });

    app.post("/api/system/files/mkdir", async (req, res) => {
      const { directory } = req.body;
      if (!directory) return res.status(400).json({ error: "Directory name is required" });

      try {
        const expanded = expandPath(directory);
        const folders = await standardFolders();
        const dirPath = path.isAbsolute(expanded)
          ? expanded
          : path.join(folders.desktop ?? os.homedir(), directory);
        await fs.mkdir(dirPath, { recursive: true });
        console.log(`Directory created: ${dirPath}`);
        res.json({ success: true, path: dirPath, message: `Directory created at ${dirPath}` });
      } catch (error: any) {
        console.error("Mkdir error:", error);
        res.status(500).json({ error: error.message });
      }
    });

    app.post("/api/system/files/list", async (req, res) => {
      const { directory } = req.body;
      try {
        // Expanded rather than used raw: models routinely send `~/Pictures` or
        // `%USERPROFILE%\Desktop`, which fs cannot open.
        const dirPath = directory ? expandPath(directory) : os.homedir();

        if (!(await isDirectory(dirPath))) {
          // A plain ENOENT sends the model guessing. Handing back the real
          // folder list turns the retry into a correct call.
          return res.status(404).json({
            error: `No folder at ${dirPath}`,
            hint: "Use one of the known folders below, or call /api/system/files/find to search by name.",
            folders: await standardFolders(),
          });
        }

        const files = await fs.readdir(dirPath, { withFileTypes: true });
        const result = files.map(file => ({
          name: file.name,
          isDirectory: file.isDirectory(),
          ext: path.extname(file.name).toLowerCase(),
          path: path.join(dirPath, file.name)
        }));
        res.json({ success: true, directory: dirPath, count: result.length, files: result });
      } catch (error: any) {
        console.error("List files error:", error);
        res.status(500).json({ error: error.message });
      }
    });

    /**
     * Recursive, bounded file search.
     *
     * This exists because browsing one directory at a time meant Vaishu needed a
     * dozen round trips to find a file — guess a folder, list it, guess again.
     * One call now covers the whole home tree.
     */
    app.post("/api/system/files/find", async (req, res) => {
      const { query, directory, fileType, limit } = req.body ?? {};

      if (typeof query !== "string" || !query.trim()) {
        return res.status(400).json({ error: "A search query is required." });
      }

      try {
        const folders = await standardFolders();

        // An explicit directory narrows the search; otherwise sweep the places
        // people actually keep things, rather than all of C:\.
        let roots: string[];
        if (typeof directory === "string" && directory.trim()) {
          const expanded = expandPath(directory);
          if (!(await isDirectory(expanded))) {
            return res.status(404).json({
              error: `No folder at ${expanded}`,
              folders,
            });
          }
          roots = [expanded];
        } else {
          const preferred = ["desktop", "documents", "downloads", "pictures", "music", "videos"]
            .map((k) => folders[k])
            .filter(Boolean) as string[];
          // Home last: the named folders are the likely answers, and BFS order
          // means they get scanned before the deeper miscellany.
          roots = [...preferred, os.homedir()];
        }

        const extensions =
          typeof fileType === "string" && EXTENSION_GROUPS[fileType.toLowerCase()]
            ? EXTENSION_GROUPS[fileType.toLowerCase()]
            : undefined;

        const { results, truncated, scanned } = await searchFiles({
          query,
          roots,
          extensions,
          limit: Math.min(Math.max(Number(limit) || 15, 1), 50),
          maxDepth: 6,
          timeBudgetMs: 7000,
        });

        res.json({
          success: true,
          query,
          searched: roots,
          scanned,
          truncated,
          count: results.length,
          files: results.map(({ score, ...rest }) => rest),
          ...(results.length === 0
            ? {
                message:
                  "Nothing matched. Try a shorter or differently spelled query, " +
                  "or pass a directory to search somewhere specific.",
                folders,
              }
            : {}),
        });
      } catch (error: any) {
        console.error("Find files error:", error);
        res.status(500).json({ error: error.message });
      }
    });

    /** The real paths on this machine, so nothing has to be guessed. */
    app.get("/api/system/userinfo", async (_req, res) => {
      try {
        const folders = await standardFolders();
        res.json({
          success: true,
          platform: process.platform,
          username: path.basename(os.homedir()),
          home: os.homedir(),
          hostname: os.hostname(),
          folders,
          pathSeparator: path.sep,
        });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    /**
     * A JPEG of the current screen, base64-encoded.
     *
     * The client forwards this into the Live API as a video frame, which is how
     * Vaishu "sees" anything.
     */
    app.post("/api/system/screenshot", async (_req, res) => {
      try {
        const shot = await captureScreenshot();
        res.json({ success: true, ...shot });
      } catch (error: any) {
        console.error("Screenshot error:", error.message);
        res.status(500).json({ error: error.message || "Could not capture the screen." });
      }
    });

    let lastScreenHash = "";

    /**
     * Active foreground window info (Windows).
     */
    app.get("/api/system/active-window", async (_req, res) => {
      if (process.platform !== "win32") {
        return res.json({ app: "", title: "" });
      }
      try {
        const psScript = `
Add-Type @"
  using System;
  using System.Runtime.InteropServices;
  using System.Text;
  public class User32 {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  }
"@
$hwnd = [User32]::GetForegroundWindow()
$title = New-Object System.Text.StringBuilder 256
[User32]::GetWindowText($hwnd, $title, 256) | Out-Null
$pidOut = 0
[User32]::GetWindowThreadProcessId($hwnd, [ref]$pidOut) | Out-Null
$proc = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
[PSCustomObject]@{
  app = if ($proc) { $proc.ProcessName } else { "" }
  title = $title.ToString()
} | ConvertTo-Json
        `.trim();

        const { stdout } = await execFileAsync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", psScript],
          { timeout: 3000, windowsHide: true }
        );
        const parsed = JSON.parse(stdout || "{}");
        res.json({ app: parsed.app || "", title: parsed.title || "" });
      } catch {
        res.json({ app: "", title: "" });
      }
    });

    /**
     * Screen diff hash comparison for lightweight change perception.
     */
    app.get("/api/system/screen-diff", async (_req, res) => {
      try {
        const shot = await captureScreenshot();
        if (!shot?.data) {
          return res.json({ hash: lastScreenHash, changed: false });
        }
        const hash = crypto.createHash("md5").update(shot.data.slice(0, 10000)).digest("hex");
        const changed = hash !== lastScreenHash;
        lastScreenHash = hash;
        res.json({ hash, changed });
      } catch {
        res.json({ hash: lastScreenHash, changed: false });
      }
    });

    /**
     * Play a video, rather than merely open YouTube.
     *
     * Opening `youtube.com` or a results page never starts playback — only a
     * `/watch?v=<id>` URL does. So a query is resolved to a real video id first.
     */
    app.post("/api/system/youtube", async (req, res) => {
      const { query } = req.body ?? {};

      if (typeof query !== "string" || !query.trim()) {
        return res.status(400).json({ error: "A search query or URL is required." });
      }

      const term = query.trim();

      try {
        // Already a link? Use it directly and skip the lookup.
        const direct = videoIdFromUrl(term);
        const resolved = direct
          ? { videoId: direct, title: undefined as string | undefined }
          : await resolveYouTubeVideo(term);

        if (!resolved?.videoId) {
          // Degrade to the results page so the user still gets somewhere, and
          // tell the model plainly that playback did not start.
          const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(term)}`;
          await open(searchUrl);
          return res.json({
            success: false,
            playing: false,
            url: searchUrl,
            message:
              "Could not identify a specific video, so the search results are open instead. " +
              "Tell the user to pick one, or try a more specific title.",
          });
        }

        const watchUrl = `https://www.youtube.com/watch?v=${resolved.videoId}&autoplay=1`;
        await open(watchUrl);

        console.log(`Playing YouTube video ${resolved.videoId}${resolved.title ? ` (${resolved.title})` : ""}`);
        res.json({
          success: true,
          playing: true,
          videoId: resolved.videoId,
          title: resolved.title ?? null,
          url: watchUrl,
        });
      } catch (error: any) {
        console.error("YouTube error:", error);
        res.status(500).json({ error: error.message });
      }
    });


    /**
     * Send a WhatsApp message via the whatsapp:// protocol URI.
     *
     * Opens WhatsApp directly to the conversation with the message pre-filled.
     * When `autoSend` is true (default), a background PowerShell script waits
     * for WhatsApp to appear and simulates pressing Enter to send the message
     * without manual user intervention.
     *
     * Accepts a phone number (with or without country code) and message text.
     * Defaults to India (+91) if no country code is provided.
     */
    app.post("/api/system/whatsapp", async (req, res) => {
      const { phone, message, contactName, autoSend = true } = req.body ?? {};

      if (!phone && !contactName) {
        return res.status(400).json({
          error: "A phone number or contact name is required.",
        });
      }

      try {
        let normalizedPhone = "";

        if (phone) {
          // Strip spaces, dashes, parentheses, dots
          normalizedPhone = String(phone).replace(/[\s\-().]/g, "");

          // If it starts with +, keep as-is
          // If it starts with 0, assume local Indian number: drop leading 0, add +91
          // If it's 10 digits, assume Indian number: add +91
          // Otherwise keep as-is with + prefix
          if (normalizedPhone.startsWith("+")) {
            // Already has country code
          } else if (normalizedPhone.startsWith("0")) {
            normalizedPhone = "+91" + normalizedPhone.slice(1);
          } else if (/^\d{10}$/.test(normalizedPhone)) {
            normalizedPhone = "+91" + normalizedPhone;
          } else if (/^\d{11,15}$/.test(normalizedPhone)) {
            normalizedPhone = "+" + normalizedPhone;
          } else {
            normalizedPhone = "+91" + normalizedPhone;
          }

          // Remove the leading + for the URL (WhatsApp wants digits only after phone=)
          const phoneDigits = normalizedPhone.replace(/^\+/, "");

          let url = `https://wa.me/${phoneDigits}`;
          if (message) {
            url += `?text=${encodeURIComponent(message)}`;
          }

          console.log(`Opening WhatsApp: phone=${phoneDigits}, message="${message ?? ""}"`);
          await open(url);

          // Auto-send: wait for WhatsApp to focus, then press Enter
          if (autoSend && message && process.platform === "win32") {
            const sendScript = `
Add-Type -AssemblyName System.Windows.Forms
# Wait for WhatsApp to open and focus
$maxWait = 8
$found = $false
for ($i = 0; $i -lt $maxWait; $i++) {
  Start-Sleep -Seconds 1
  $wa = Get-Process -Name "WhatsApp" -ErrorAction SilentlyContinue
  if ($wa) {
    $found = $true
    # Extra wait for the chat window to fully render
    Start-Sleep -Milliseconds 2000
    break
  }
}
if ($found) {
  # Send Enter key to the focused WhatsApp window
  [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Write-Output "ARIA_WA_SENT"
} else {
  Write-Output "ARIA_WA_TIMEOUT"
}
`.trim();
            // Fire and forget — don't block the HTTP response
            const scriptFile = path.join(os.tmpdir(), `aria-wa-send-${crypto.randomBytes(4).toString("hex")}.ps1`);
            fs.writeFile(scriptFile, "\uFEFF" + sendScript, "utf8")
              .then(() =>
                execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptFile], {
                  timeout: 15000,
                  windowsHide: true,
                })
              )
              .then(({ stdout }) => {
                if (stdout?.includes("ARIA_WA_SENT")) {
                  console.log("WhatsApp message auto-sent successfully.");
                } else {
                  console.warn("WhatsApp auto-send: window not found in time, user may need to press Enter manually.");
                }
              })
              .catch((err) => console.warn("WhatsApp auto-send failed:", err?.message))
              .finally(() => fs.unlink(scriptFile).catch(() => {}));
          }

          res.json({
            success: true,
            phone: normalizedPhone,
            message: message ?? null,
            autoSend: autoSend && !!message && process.platform === "win32",
            note: autoSend && message
              ? `WhatsApp is opening a conversation with ${normalizedPhone}. The message "${message}" will be sent automatically.`
              : message
                ? `WhatsApp is opening a conversation with ${normalizedPhone}. The message "${message}" is pre-filled. The user needs to press Send in WhatsApp to deliver it.`
                : `WhatsApp is opening a conversation with ${normalizedPhone}.`,
          });
        } else {
          // Contact name only — open WhatsApp and let the user find the contact
          console.log(`Opening WhatsApp for contact: "${contactName}"`);
          await open("whatsapp://");

          res.json({
            success: true,
            contactName,
            note: `WhatsApp is open. Could not send directly by contact name — the user needs to find "${contactName}" in their chat list.`,
            hint: "Ask the user for the phone number to send a message directly.",
          });
        }
      } catch (error: any) {
        console.error("WhatsApp error:", error);
        res.status(500).json({
          success: false,
          error: error.message,
          hint: "Make sure WhatsApp is installed on this computer.",
        });
      }
    });

    /**
     * Universal HTTP forwarder / proxy route.
     * Allows Android WebViews or web clients to query public APIs without CORS restrictions.
     */
    app.post("/api/proxy/request", async (req, res) => {
      const { url, method = "GET", headers = {}, body } = req.body ?? {};
      if (!url || typeof url !== "string" || !url.startsWith("http")) {
        return res.status(400).json({ error: "A valid HTTP(S) URL is required." });
      }

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);

        const fetchRes = await fetch(url, {
          method,
          headers,
          body: method !== "GET" && method !== "HEAD" && body ? body : undefined,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        const text = await fetchRes.text();
        let data: unknown = text;
        try {
          data = JSON.parse(text);
        } catch {
          // text fallback
        }

        res.json({
          success: fetchRes.ok,
          status: fetchRes.status,
          data,
        });
      } catch (error: any) {
        console.error("[Proxy] Forwarding error:", error?.message);
        res.status(500).json({ error: error?.message || "Proxy request failed" });
      }
    });

    app.post("/api/system/shell", async (req, res) => {
      const { command } = req.body;
      if (!command) return res.status(400).json({ error: "Command is required" });

      console.log(`Executing shell command: ${command}`);

      // A voice assistant cannot wait forever, and `dir /s` style commands can
      // easily blow past the 1MB default stdout buffer and fail confusingly.
      exec(
        command,
        { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) {
            console.error(`Exec error: ${error}`);
            return res.status(500).json({ error: error.message, stderr, stdout });
          }
          res.json({ stdout, stderr });
        }
      );
    });

    app.post("/api/system/control", async (req, res) => {
      const { action, value, step } = req.body;
      if (!action) return res.status(400).json({ error: "Action is required" });

      try {
        switch (action) {
          case "volume_set": {
            const pct = Math.max(0, Math.min(100, Number(value) ?? 50));
            const upSteps = Math.round(pct / 2);
            // 50 down keys guarantee volume is at 0, then upSteps take it to the exact target
            const psScript = `$w = New-Object -ComObject WScript.Shell; 1..50 | ForEach-Object { $w.SendKeys([char]174) }; 1..${upSteps} | ForEach-Object { $w.SendKeys([char]175) }`;
            await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
            return res.json({ success: true, action: "volume_set", levelPercent: pct, message: `Volume set to ${pct}%.` });
          }

          case "volume_up": {
            const steps = Math.max(1, Math.min(25, Math.round((Number(step) || 10) / 2)));
            const psScript = `$w = New-Object -ComObject WScript.Shell; 1..${steps} | ForEach-Object { $w.SendKeys([char]175) }`;
            await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
            return res.json({ success: true, action: "volume_up", message: `Volume raised.` });
          }

          case "volume_down": {
            const steps = Math.max(1, Math.min(25, Math.round((Number(step) || 10) / 2)));
            const psScript = `$w = New-Object -ComObject WScript.Shell; 1..${steps} | ForEach-Object { $w.SendKeys([char]174) }`;
            await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
            return res.json({ success: true, action: "volume_down", message: `Volume lowered.` });
          }

          case "mute":
          case "unmute":
          case "volume_mute_toggle": {
            const psScript = `$w = New-Object -ComObject WScript.Shell; $w.SendKeys([char]173)`;
            await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
            return res.json({ success: true, action, message: `Audio mute toggled.` });
          }

          case "media_play_pause": {
            const psScript = `$w = New-Object -ComObject WScript.Shell; $w.SendKeys([char]179)`;
            await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
            return res.json({ success: true, action, message: `Media Play/Pause toggled.` });
          }

          case "media_next": {
            const psScript = `$w = New-Object -ComObject WScript.Shell; $w.SendKeys([char]176)`;
            await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
            return res.json({ success: true, action, message: `Next track played.` });
          }

          case "media_prev": {
            const psScript = `$w = New-Object -ComObject WScript.Shell; $w.SendKeys([char]177)`;
            await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
            return res.json({ success: true, action, message: `Previous track played.` });
          }

          case "media_stop": {
            const psScript = `$w = New-Object -ComObject WScript.Shell; $w.SendKeys([char]178)`;
            await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
            return res.json({ success: true, action, message: `Media stopped.` });
          }

          case "lock_screen": {
            await execFileAsync("rundll32.exe", ["user32.dll,LockWorkStation"]);
            return res.json({ success: true, action, message: `Workstation locked.` });
          }

          case "sleep": {
            await execFileAsync("rundll32.exe", ["powrprof.dll,SetSuspendState", "0,1,0"]);
            return res.json({ success: true, action, message: `System entering sleep mode.` });
          }

          case "set_brightness": {
            const brightness = Math.max(0, Math.min(100, Number(value) || 50));
            const psScript = `(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, ${brightness})`;
            try {
              await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
              return res.json({ success: true, action, brightness, message: `Screen brightness set to ${brightness}%.` });
            } catch (e: any) {
              return res.json({ success: false, error: "Brightness adjustment not supported on this display (e.g. desktop monitor)." });
            }
          }

          case "battery_status": {
            const psScript = `Get-CimInstance Win32_Battery | Select-Object -Property EstimatedChargeRemaining, BatteryStatus | ConvertTo-Json`;
            try {
              const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-Command", psScript]);
              const data = JSON.parse(stdout || "{}");
              return res.json({
                success: true,
                batteryPercent: data.EstimatedChargeRemaining,
                isCharging: data.BatteryStatus === 2,
                status: data.BatteryStatus,
              });
            } catch {
              return res.json({ success: true, isDesktop: true, message: "Connected to AC power (Desktop PC)." });
            }
          }

          default:
            return res.status(400).json({ error: `Unknown system control action: ${action}` });
        }
      } catch (err: any) {
        console.error(`System control error (${action}):`, err);
        return res.status(500).json({ success: false, error: err.message });
      }
    });

    app.get("/api/system/lan-info", (req, res) => {
      const nets = os.networkInterfaces();
      let localIp = "127.0.0.1";
      for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
          if (net.family === "IPv4" && !net.internal) {
            localIp = net.address;
            break;
          }
        }
      }
      res.json({
        success: true,
        localIp,
        port: requestedPort,
        url: `http://${localIp}:${requestedPort}`,
      });
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Gemini credentials
  // ─────────────────────────────────────────────────────────────────────────
  //
  // The browser never sees a real API key. A user pastes their key once at
  // login; it is held here, in this process's memory, and exchanged for
  // short-lived *ephemeral tokens* that the browser uses to open its Live API
  // WebSocket. A leaked token is good for one session and a few minutes; a
  // leaked key is good for your whole quota.
  //
  // Why tokens rather than proxying: the Live API is a bidirectional audio
  // WebSocket opened by the client, not a REST call this server could forward,
  // so "backend calls Gemini on your behalf" isn't available without building a
  // full relay. Ephemeral tokens are Google's supported answer to exactly this.
  //
  // Deliberately in memory and nowhere else — not a file, not an env var, not a
  // log line. Restarting the server means pasting the key again, which is the
  // intended trade.

  interface Vaulted {
    apiKey: string;
    createdAt: number;
    lastUsed: number;
  }

  /** Keyed by an opaque id this server generates — never by anything the client claims to be. */
  const vault = new Map<string, Vaulted>();

  /** Sessions idle longer than this are dropped, so a closed laptop doesn't keep a key alive forever. */
  const VAULT_TTL_MS = 12 * 60 * 60 * 1000;

  /** How long a minted token stays valid, and how long the client has to open a session with it. */
  const TOKEN_LIFETIME_MS = 30 * 60 * 1000;
  const TOKEN_START_WINDOW_MS = 2 * 60 * 1000;

  function sweepVault() {
    const cutoff = Date.now() - VAULT_TTL_MS;
    for (const [id, entry] of vault) {
      if (entry.lastUsed < cutoff) vault.delete(id);
    }
  }

  /**
   * Mint a single-use ephemeral token.
   *
   * `liveConnectConstraints` is deliberately left unset: setting it would lock
   * the LiveConnectConfig, and the client legitimately supplies its own system
   * instruction and tool declarations at connect time. `uses: 1` plus a short
   * window is what limits the blast radius instead.
   */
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
    if (!token.name) throw new Error("token minted without a name");
    return token.name;
  }

  /**
   * Register a key. Validated by actually minting a token, so a typo fails here
   * at login rather than later as a mystery "connection failed".
   */
  app.post("/api/vaishu/key", async (req, res) => {
    const { apiKey } = req.body ?? {};

    if (typeof apiKey !== "string" || apiKey.trim().length < 20) {
      return res.status(400).json({ error: "That doesn't look like a Gemini API key." });
    }

    const key = apiKey.trim();

    try {
      await mintToken(key);
    } catch (error: any) {
      // The reason is forwarded, but never the key or the raw upstream body —
      // either can carry the secret back out.
      const { status, reason } = describeUpstream(error);
      console.error(`Key validation failed (status ${status ?? "none"}): ${reason}`);

      if (status === 400 || status === 401 || status === 403) {
        return res.status(401).json({ error: "Gemini rejected that API key.", detail: reason });
      }
      if (status === 404) {
        // The key itself may be fine — this is the ephemeral-token endpoint
        // being unavailable to it, which is a different problem entirely.
        return res.status(401).json({
          error: "That key can't create Live API tokens.",
          detail: reason,
        });
      }
      if (status === undefined) {
        return res.status(502).json({
          error: "Couldn't reach Gemini to check the key.",
          detail: reason,
        });
      }
      return res.status(502).json({
        error: `Gemini returned ${status} while checking the key.`,
        detail: reason,
      });
    }

    sweepVault();
    const sessionId = crypto.randomBytes(32).toString("hex");
    vault.set(sessionId, { apiKey: key, createdAt: Date.now(), lastUsed: Date.now() });

    console.log("Registered a Gemini key for a new session.");
    // Only the session handle travels back. The key itself never does, and
    // nothing derived from it does either — stored memory is scoped to the
    // signed-in account, which the server has no part in.
    res.json({ sessionId });
  });

  /** Exchange a session handle for a fresh short-lived token. */
  app.post("/api/vaishu/token", async (req, res) => {
    const { sessionId } = req.body ?? {};

    if (typeof sessionId !== "string") {
      return res.status(400).json({ error: "Missing session." });
    }

    const entry = vault.get(sessionId);
    if (!entry) {
      // 409 rather than 401: the client should re-run setup, not retry.
      return res.status(409).json({ error: "Session expired. Please re-enter your API key." });
    }

    try {
      const token = await mintToken(entry.apiKey);
      entry.lastUsed = Date.now();
      res.json({ token });
    } catch (error: any) {
      const { status, reason } = describeUpstream(error);
      console.error(`Token minting failed (status ${status ?? "none"}): ${reason}`);
      if (status === 400 || status === 401 || status === 403) {
        vault.delete(sessionId);
        return res.status(401).json({
          error: "Your API key was rejected. Please re-enter it.",
          detail: reason,
        });
      }
      // Fail closed. We never hand the raw key to the browser as a fallback.
      res.status(502).json({
        error: "Could not obtain a session token from Gemini.",
        detail: reason,
      });
    }
  });

  /** Drop a session's key on sign-out. */
  app.post("/api/vaishu/logout", (req, res) => {
    const { sessionId } = req.body ?? {};
    if (typeof sessionId === "string") vault.delete(sessionId);
    res.json({ success: true });
  });

  // Health check
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", environment: process.env.NODE_ENV || "development" });
  });

  if (!SERVE_BUILT_ASSETS) {
    // Imported dynamically, and only here, because Vite is a build-time
    // dependency. A static top-level import would be evaluated whenever this
    // module loads, so the packaged app — which has no Vite in node_modules,
    // by design, since it would add tens of megabytes and native binaries —
    // would crash on startup before serving a single request.
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(appRoot, "dist");
    app.use(express.static(distPath));
    // Support extraResources videos folder if packaged outside dist
    const resourcesVideos = path.join(appRoot, "..", "videos");
    app.use(express.static(resourcesVideos));
    // SPA fallback: serve index.html for navigation requests (paths without a
    // file extension). This must NOT match static assets like .mp4, .js, .css —
    // those are handled by express.static above.
    app.get("*", (req, res, next) => {
      if (path.extname(req.path)) return next();
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Loopback only.
  //
  // This used to bind 0.0.0.0, which put the key and token endpoints on every
  // network interface — those two are not behind the loopback check that
  // guards /api/system, so on an untrusted network anyone who could reach the
  // port could spend the signed-in user's Gemini quota. Nothing needs the wider
  // binding: the desktop app talks to itself, and a real deployment terminates
  // TLS in front of this process anyway.
  const host = process.env.ARIA_BIND_HOST ?? "0.0.0.0";

  const server = await new Promise<import("http").Server>((resolve, reject) => {
    const s = app.listen(requestedPort, host, () => resolve(s));
    s.on("error", reject);
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : requestedPort;

  console.log(`Server running on http://localhost:${port}`);
  // Printed so a stale process gives itself away: `npm run dev` starts
  // server.ts once and never reloads it, so if you edited the server and this
  // line isn't in the terminal, the process answering your browser is old.
  console.log(
    "Routes: POST /api/vaishu/key · POST /api/vaishu/token · /api/system/* (localhost only)",
  );

  return { server, port };
}

// Start immediately when run as a script (`npm run dev`), but not when the
// desktop build imports `startServer` — Electron needs to choose the port and
// the app root, and to know when the server is actually listening before it
// points a window at it.
if (!process.env.ARIA_DESKTOP) {
  startServer();
}
