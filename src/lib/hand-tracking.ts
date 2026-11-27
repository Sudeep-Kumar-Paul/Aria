/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * ARIA hand-gesture tracking — MediaPipe HandLandmarker → OrbControl.
 *
 * Gesture vocabulary
 * ------------------
 *   ONE HAND PINCHED (thumb + index touching), moved
 *     → orbits the camera around the orb
 *
 *   TWO HANDS PINCHED
 *     · spread apart   → camera flies in (the shell parts, the core appears)
 *     · bring together → camera pulls back out
 *
 * Note that gestures move the *camera*, not the orb: the orb keeps its own
 * life (drift, tumble, breathing) and you fly around it. Zooming in is what
 * reveals the core, so there is no separate "open" gesture to learn.
 *
 * Everything is written into a shared mutable `OrbControl` object rather than
 * React state — the Three.js render loop polls it every frame, so tracking
 * never triggers a re-render.
 */

import {
  FilesetResolver,
  HandLandmarker,
  type HandLandmarkerResult,
  type NormalizedLandmark,
} from "@mediapipe/tasks-vision";

// ---------------------------------------------------------------------------
// Tuning — all the numbers worth fiddling with live here
// ---------------------------------------------------------------------------

/** Pinch engages below PINCH_ON, releases above PINCH_OFF (hysteresis). */
const PINCH_ON = 0.32;
const PINCH_OFF = 0.45;

/** Radians of camera orbit per 1.0 of normalized hand travel across the frame. */
const ROTATE_SPEED = 5.0;

/**
 * Exponential smoothing on the tracked pinch point (0 = frozen, 1 = raw).
 *
 * Deliberately applied to the *position* rather than the emitted delta: a
 * smoothed position still travels the full distance your hand did, so it
 * removes jitter without quietly scaling sensitivity the way delta smoothing
 * would.
 */
const SMOOTHING = 0.4;

/** Below this much movement (normalized units) a frame counts as still. */
const SPIN_DEADZONE = 1e-4;

/** Per-frame zoom is clamped, so one noisy frame can't fling the camera. */
const ZOOM_MIN = 0.85;
const ZOOM_MAX = 1.18;

/** Landmark confidence floors. Higher than the defaults to cut false pinches. */
const CONFIDENCE = 0.6;

// Landmark indices (MediaPipe hand model)
const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;

/** Bone pairs, for the little skeleton preview. */
const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

// ---------------------------------------------------------------------------
// Asset locations
// ---------------------------------------------------------------------------
//
// The WASM runtime and the hand model can either be vendored into /public
// (via `npm run setup:gesture`, which makes gesture control work offline) or
// pulled from a CDN. The CDN version is pinned to match the exact npm package
// version below, because mismatched glue-JS and WASM binaries fail in
// confusing ways.
//
// Rather than try/catch around the loader — a missing file can surface as a
// 404, an HTML fallback page, or a hang depending on the dev server — we
// probe for the local copy first and only use it if it really is there.

const MEDIAPIPE_VERSION = "0.10.14";

const WASM_LOCAL = "/mediapipe/wasm";
const WASM_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const MODEL_LOCAL = "/models/hand_landmarker.task";
const MODEL_CDN =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

/**
 * True only if `url` resolves to a real asset. A dev server that answers
 * unknown paths with index.html would otherwise look like a success.
 */
async function assetExists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD" });
    if (!res.ok) return false;
    const type = res.headers.get("content-type") ?? "";
    return !type.includes("text/html");
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Shared control object
// ---------------------------------------------------------------------------

export type TrackerStatus = "off" | "loading" | "ready" | "error";

/** What the hands are currently doing. */
export type GestureMode = "idle" | "spin" | "zoom";

export interface OrbControl {
  /**
   * Camera orbit to apply, in radians, as (theta, phi) deltas. Accumulates
   * between frames; the render loop *consumes* it by zeroing both axes.
   */
  orbitDelta: { theta: number; phi: number };
  /**
   * Multiplicative zoom to apply to the camera distance — below 1 flies in,
   * above 1 pulls out. Accumulates by multiplication; the render loop consumes
   * it by resetting to 1.
   */
  zoomFactor: number;
  /**
   * Non-null asks the camera to fly to this exact distance. Used by the
   * keyboard fallback, which needs to *set* a distance rather than scale one.
   * The render loop consumes it by nulling it.
   */
  distanceRequest: number | null;
  /** Asks the camera to return to its home framing. Consumed by the loop. */
  resetView: boolean;
  /**
   * Current camera distance, written *by* the render loop each frame. Lets the
   * UI and shortcuts reason about where the camera actually is instead of
   * tracking a duplicate copy that can drift out of sync.
   */
  cameraDistance: number;
  /** Hands currently detected: 0, 1 or 2. */
  handCount: number;
  mode: GestureMode;
  status: TrackerStatus;
  statusMessage: string;
}

export function createOrbControl(): OrbControl {
  return {
    orbitDelta: { theta: 0, phi: 0 },
    zoomFactor: 1,
    distanceRequest: null,
    resetView: false,
    cameraDistance: 0,
    handCount: 0,
    mode: "idle",
    status: "off",
    statusMessage: "gesture off",
  };
}

// ---------------------------------------------------------------------------
// Small helpers over normalized landmarks (x mirrored for mirror-feel)
// ---------------------------------------------------------------------------

interface Pt { x: number; y: number }

function dist2d(a: NormalizedLandmark, b: NormalizedLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Pinch strength as a scale-invariant ratio: thumb-to-index gap divided by
 * the wrist-to-knuckle span. Near 0.15 when pinched, near 1.0 when open —
 * so it behaves the same whether the hand is near or far from the camera.
 */
function pinchRatio(hand: NormalizedLandmark[]): number {
  const span = dist2d(hand[WRIST], hand[MIDDLE_MCP]);
  if (span < 1e-6) return 1;
  return dist2d(hand[THUMB_TIP], hand[INDEX_TIP]) / span;
}

/** The point you're "holding": midway between thumb and index tips, mirrored. */
function grabPoint(hand: NormalizedLandmark[]): Pt {
  return {
    x: 1 - (hand[THUMB_TIP].x + hand[INDEX_TIP].x) / 2,
    y: (hand[THUMB_TIP].y + hand[INDEX_TIP].y) / 2,
  };
}

// ---------------------------------------------------------------------------
// Tracker
// ---------------------------------------------------------------------------

export interface HandTrackerOptions {
  video: HTMLVideoElement;
  control: OrbControl;
  /**
   * Ref to a small canvas that gets a live hand-skeleton overlay. Passed as a
   * ref rather than an element because the preview mounts and unmounts with
   * its animation — resolving it per frame keeps drawing correct across that.
   */
  previewCanvas?: { current: HTMLCanvasElement | null };
  onStatus?: (status: TrackerStatus, message: string) => void;
}

export interface HandTracker {
  start(): Promise<void>;
  stop(): void;
}

export function createHandTracker(opts: HandTrackerOptions): HandTracker {
  const { video, control } = opts;

  let landmarker: HandLandmarker | null = null;
  let stream: MediaStream | null = null;
  let rafId = 0;
  let running = false;
  let lastVideoTime = -1;

  interface HandState {
    pinching: boolean;
    /** Smoothed grab point. Replaced (not mutated) each frame — see below. */
    grab: Pt;
  }

  /**
   * Keyed by handedness label rather than by position in the result array,
   * because MediaPipe is free to reorder hands between frames and a swap would
   * otherwise hand one hand's history to the other.
   */
  const handStates = new Map<string, HandState>();

  let prevMode: GestureMode = "idle";
  let prevSpinLabel: string | null = null;
  let prevSpinGrab: Pt | null = null;
  let prevZoomDist: number | null = null;
  let lastStatus = "";

  function setStatus(status: TrackerStatus, message: string) {
    control.status = status;
    control.statusMessage = message;
    // Deduped because this crosses into React state: mode changes are rare,
    // but frames are not, and re-rendering at 30fps would be wasteful.
    const key = `${status}|${message}`;
    if (key === lastStatus) return;
    lastStatus = key;
    opts.onStatus?.(status, message);
  }

  // ── Model loading, local assets first ────────────────────────────────────
  async function loadLandmarker(): Promise<HandLandmarker> {
    const wasmBase = (await assetExists(`${WASM_LOCAL}/vision_wasm_internal.js`))
      ? WASM_LOCAL
      : WASM_CDN;
    const modelPath = (await assetExists(MODEL_LOCAL)) ? MODEL_LOCAL : MODEL_CDN;

    const vision = await FilesetResolver.forVisionTasks(wasmBase);
    const options = {
      runningMode: "VIDEO" as const,
      numHands: 2,
      minHandDetectionConfidence: CONFIDENCE,
      minHandPresenceConfidence: CONFIDENCE,
      minTrackingConfidence: CONFIDENCE,
    };

    try {
      return await HandLandmarker.createFromOptions(vision, {
        ...options,
        baseOptions: { modelAssetPath: modelPath, delegate: "GPU" },
      });
    } catch {
      // Some drivers/VMs advertise WebGL but fail on the GPU delegate.
      return await HandLandmarker.createFromOptions(vision, {
        ...options,
        baseOptions: { modelAssetPath: modelPath, delegate: "CPU" },
      });
    }
  }

  async function start() {
    if (running) return;
    running = true;
    setStatus("loading", "starting camera");

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: "user" },
        audio: false,
      });
    } catch (err) {
      running = false;
      // Distinguishing these matters: "denied" is fixable by the user in one
      // click, "not found" is not, and lumping them together as a generic
      // failure sends people hunting in the wrong place.
      const name = (err as { name?: string } | null)?.name ?? "";
      const message =
        name === "NotAllowedError" || name === "SecurityError"
          ? "camera blocked"
          : name === "NotFoundError" || name === "OverconstrainedError"
            ? "no camera found"
            : name === "NotReadableError"
              ? "camera in use"
              : "camera unavailable";
      setStatus("error", message);
      return;
    }

    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    try {
      await video.play();
    } catch {
      /* autoplay races are harmless here — the loop waits on readyState */
    }

    if (!running) {
      // stop() was called while we were awaiting
      releaseStream();
      return;
    }

    try {
      setStatus("loading", "loading hand model");
      landmarker = await loadLandmarker();
    } catch {
      running = false;
      releaseStream();
      setStatus("error", "hand model failed to load");
      return;
    }

    if (!running) {
      landmarker.close();
      landmarker = null;
      releaseStream();
      return;
    }

    setStatus("ready", "show your hands");
    rafId = requestAnimationFrame(loop);
  }

  function loop() {
    if (!running) return;
    rafId = requestAnimationFrame(loop);

    if (!landmarker || video.readyState < 2) return;
    if (video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;

    let result: HandLandmarkerResult;
    try {
      result = landmarker.detectForVideo(video, performance.now());
    } catch {
      return;
    }

    const hands = result.landmarks ?? [];
    const labels = (result.handedness ?? []).map(
      (h, i) => h?.[0]?.categoryName ?? `hand${i}`
    );

    process(hands, labels);
    drawPreview(hands);
  }

  // ── Gesture interpretation ───────────────────────────────────────────────
  function process(hands: NormalizedLandmark[][], labels: string[]) {
    const pinched: { label: string; grab: Pt }[] = [];
    const seen = new Set<string>();

    hands.forEach((hand, i) => {
      const label = labels[i] ?? `hand${i}`;
      seen.add(label);

      const span = dist2d(hand[WRIST], hand[MIDDLE_MCP]);
      if (span < 1e-6) return;
      const ratio = pinchRatio(hand);
      const raw = grabPoint(hand);

      let state = handStates.get(label);
      if (!state) {
        state = { pinching: false, grab: raw };
        handStates.set(label, state);
      }

      // Hysteresis, so a pinch held near the threshold doesn't flicker.
      if (state.pinching && ratio > PINCH_OFF) state.pinching = false;
      else if (!state.pinching && ratio < PINCH_ON) state.pinching = true;

      // Assigned a *new* object rather than mutated in place: the spin
      // reference point below holds onto last frame's object, and mutating
      // would silently make every delta zero.
      state.grab = {
        x: state.grab.x + (raw.x - state.grab.x) * SMOOTHING,
        y: state.grab.y + (raw.y - state.grab.y) * SMOOTHING,
      };

      if (state.pinching) pinched.push({ label, grab: state.grab });
    });

    // Forget hands that left the frame, so a returning hand starts fresh
    // instead of jumping from wherever it was last seen.
    for (const key of handStates.keys()) {
      if (!seen.has(key)) handStates.delete(key);
    }

    const mode: GestureMode =
      pinched.length >= 2 ? "zoom" : pinched.length === 1 ? "spin" : "idle";

    // Any mode change drops the reference points, so switching gestures never
    // emits one huge delta built from a stale anchor.
    if (mode !== prevMode) {
      prevSpinLabel = null;
      prevSpinGrab = null;
      prevZoomDist = null;
      prevMode = mode;
    }

    control.handCount = Math.min(hands.length, 2);
    control.mode = mode;

    if (mode === "spin") {
      const active = pinched[0];
      // Re-anchor if a *different* hand took over the spin, otherwise the
      // handover reads as a jump across the gap between the two hands.
      if (prevSpinGrab && prevSpinLabel === active.label) {
        const dx = active.grab.x - prevSpinGrab.x;
        const dy = active.grab.y - prevSpinGrab.y;
        if (Math.abs(dx) > SPIN_DEADZONE || Math.abs(dy) > SPIN_DEADZONE) {
          control.orbitDelta.theta += dx * ROTATE_SPEED;
          control.orbitDelta.phi += dy * ROTATE_SPEED;
        }
      }
      prevSpinLabel = active.label;
      prevSpinGrab = active.grab;
    } else if (mode === "zoom") {
      const d = Math.hypot(
        pinched[0].grab.x - pinched[1].grab.x,
        pinched[0].grab.y - pinched[1].grab.y
      );
      if (prevZoomDist !== null && prevZoomDist > 1e-4 && d > 1e-4) {
        // Hands apart -> d grows -> factor below 1 -> camera moves closer.
        const factor = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, prevZoomDist / d));
        control.zoomFactor *= factor;
      }
      prevZoomDist = d;
    }

    if (control.status === "ready") {
      setStatus(
        "ready",
        mode === "zoom"
          ? "spread to fly in"
          : mode === "spin"
            ? "orbiting"
            : hands.length > 0
              ? "pinch to orbit"
              : "show your hands"
      );
    }
  }

  // ── Skeleton preview ─────────────────────────────────────────────────────
  function drawPreview(hands: NormalizedLandmark[][]) {
    const canvas = opts.previewCanvas?.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1.5;

    const zooming = control.mode === "zoom";
    const grabs: Pt[] = [];

    for (const hand of hands.slice(0, 2)) {
      const isPinched = pinchRatio(hand) < PINCH_OFF;
      const g = grabPoint(hand);
      if (isPinched) grabs.push(g);

      const stroke = zooming
        ? "rgba(191,228,255,0.95)"
        : isPinched
          ? "rgba(0,255,136,0.95)"
          : "rgba(76,168,232,0.55)";
      ctx.strokeStyle = stroke;
      ctx.fillStyle = stroke;

      for (const [a, b] of BONES) {
        ctx.beginPath();
        ctx.moveTo((1 - hand[a].x) * w, hand[a].y * h);
        ctx.lineTo((1 - hand[b].x) * w, hand[b].y * h);
        ctx.stroke();
      }
      for (const l of hand) {
        ctx.beginPath();
        ctx.arc((1 - l.x) * w, l.y * h, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Highlight the grab point itself — it's what actually drives the camera.
      if (isPinched) {
        ctx.beginPath();
        ctx.arc(g.x * w, g.y * h, 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // The span the zoom gesture is measuring, drawn so it's obvious why the
    // camera is moving.
    if (grabs.length === 2) {
      ctx.strokeStyle = "rgba(191,228,255,0.7)";
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(grabs[0].x * w, grabs[0].y * h);
      ctx.lineTo(grabs[1].x * w, grabs[1].y * h);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function releaseStream() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    if (video.srcObject) video.srcObject = null;
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    landmarker?.close();
    landmarker = null;
    releaseStream();
    lastVideoTime = -1;
    handStates.clear();
    prevMode = "idle";
    prevSpinLabel = null;
    prevSpinGrab = null;
    prevZoomDist = null;
    control.handCount = 0;
    control.mode = "idle";
    // Leave the camera where the user parked it, but drop pending input so a
    // half-finished gesture doesn't fire on the next start.
    control.orbitDelta.theta = 0;
    control.orbitDelta.phi = 0;
    control.zoomFactor = 1;
    setStatus("off", "gesture off");
  }

  return { start, stop };
}
