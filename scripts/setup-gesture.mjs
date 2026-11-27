/**
 * Vendors the MediaPipe hand-tracking assets into ./public so gesture control
 * works offline and doesn't depend on a CDN at runtime.
 *
 *   node scripts/setup-gesture.mjs      (or: npm run setup:gesture)
 *
 * Copies the WASM runtime out of node_modules and downloads the hand landmark
 * model. Safe to re-run; it skips anything already in place.
 */

import { existsSync } from "node:fs";
import { mkdir, copyFile, readdir, writeFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmSrc = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const wasmDest = join(root, "public", "mediapipe", "wasm");
const modelDest = join(root, "public", "models", "hand_landmarker.task");
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

async function copyWasm() {
  if (!existsSync(wasmSrc)) {
    console.error(
      "! @mediapipe/tasks-vision not found in node_modules.\n" +
        "  Run `npm install` first, then re-run this script."
    );
    return false;
  }

  await mkdir(wasmDest, { recursive: true });
  const files = await readdir(wasmSrc);
  let copied = 0;
  for (const f of files) {
    const from = join(wasmSrc, f);
    if (!(await stat(from)).isFile()) continue;
    await copyFile(from, join(wasmDest, f));
    copied++;
  }
  console.log(`✓ WASM runtime: ${copied} files → public/mediapipe/wasm`);
  return true;
}

async function fetchModel() {
  if (existsSync(modelDest)) {
    const { size } = await stat(modelDest);
    if (size > 1_000_000) {
      console.log("✓ Hand model already present, skipping download");
      return true;
    }
  }

  await mkdir(dirname(modelDest), { recursive: true });
  console.log("· Downloading hand landmark model (~7 MB)…");

  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1_000_000) {
      throw new Error(`suspiciously small (${buf.length} bytes)`);
    }
    await writeFile(modelDest, buf);
    console.log(
      `✓ Hand model: ${(buf.length / 1e6).toFixed(1)} MB → public/models/hand_landmarker.task`
    );
    return true;
  } catch (err) {
    console.error(`! Model download failed: ${err.message}`);
    console.error("  Not fatal — the app falls back to loading it from Google's CDN.");
    return false;
  }
}

const a = await copyWasm();
const b = await fetchModel();
console.log(
  a && b
    ? "\nGesture assets ready. Run `npm run dev` and show your hands."
    : "\nSetup incomplete — gesture control will use CDN assets at runtime."
);
