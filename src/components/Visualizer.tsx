/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * ARIA Visualizer — the JARVIS Three.js particle orb, with hand-gesture control.
 *
 * ARIA SessionState  →  JARVIS OrbState mapping:
 *   disconnected  →  idle
 *   connecting    →  thinking  (busy / pulsing)
 *   connected     →  idle
 *   listening     →  listening
 *   speaking      →  speaking
 *
 * Interaction
 * -----------
 *   Pinch one hand and move   → orbit the camera around the orb
 *   Pinch both hands, spread  → fly in; the shell parts and the core appears
 *   Pinch both hands, close   → pull back out
 *
 *   Fallbacks: drag to orbit, scroll to fly in/out, `H` to toggle the fly-in,
 *   `G` to switch gesture tracking off.
 */

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { motion, AnimatePresence } from "motion/react";
import * as THREE from "three";
import { SessionState } from "../lib/live-session";
import { createHologram } from "./Hologram";
import {
  createHandTracker,
  createOrbControl,
  type HandTracker,
  type OrbControl,
  type TrackerStatus,
} from "../lib/hand-tracking";
import { isAndroid } from "../lib/platform";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface VisualizerProps {
  state: SessionState;
  transcript: { text: string; isUser: boolean } | null;
}

type OrbState = "idle" | "listening" | "thinking" | "speaking";

// ---------------------------------------------------------------------------
// Gesture / camera tuning
// ---------------------------------------------------------------------------
//
// Gestures move the *camera*, not the orb. One pinched hand orbits it (spherical
// theta/phi around a fixed target); two pinched hands scale the distance. Flying
// close is what reveals the neural core, so proximity — not a separate gesture —
// drives the shell open.

/** Shell radius at full reveal, as a multiple of the resting radius. */
const EXPAND_RADIUS_GAIN = 0.6;

/** Camera distances (world units from the orb's centre). */
const CAMERA_HOME_DIST = 80;   // resting framing
/**
 * The closest you can get: right up against the core orb.
 *
 * Derived from the frustum rather than picked by feel. At a 45° FOV the visible
 * half-height is `d * tan(22.5°)` = `d * 0.4142`, and the hologram's core orb
 * has a radius of 2.4 (Hologram.ts CORE_RADIUS) at full reveal, where the
 * assembly's scale is 1. At d = 14 the half-height is 5.8, so the orb sits
 * comfortably in the central field of view with dendrite junctions branching
 * neatly around its perimeter. Going much below this puts the camera inside the orb itself.
 */
const CAMERA_NEAR_DIST = 14;
const CAMERA_FAR_DIST = 130;   // pulled all the way back

/**
 * Reveal is derived from how close the camera is: fully closed at REVEAL_FAR,
 * fully open at REVEAL_NEAR, linear in between.
 *
 * REVEAL_NEAR is set from the frustum, not by feel: at a 45° FOV, distance 58
 * is exactly where the core's outermost HUD panels (radius 24) fill the frame
 * vertically, so 60 completes the reveal with a hair of margin — the shell
 * finishes parting at the moment the whole core is framed. Everything closer
 * than that is pure immersion, flying in among the neurons.
 */
const REVEAL_FAR = 78;
const REVEAL_NEAR = 60;

/**
 * Hand-rolled damping — the reference leans on OrbitControls' dampingFactor for
 * its glide; ARIA has no OrbitControls, so the camera eases toward its target
 * orientation and distance each frame instead. Higher = snappier, less coast.
 */
const ORBIT_DAMP = 0.18;
const ZOOM_DAMP = 0.12;

/** phi is clamped away from the exact poles so the view never flips/gimbals. */
const PHI_MIN = 0.12;
const PHI_MAX = Math.PI - 0.12;

/** Skip the O(n²) line pass once the shell is this open; it's invisible by then. */
const LINE_CUTOFF = 0.55;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// State mapping
// ---------------------------------------------------------------------------

function toOrbState(s: SessionState): OrbState {
  switch (s) {
    case "listening": return "listening";
    case "speaking": return "speaking";
    case "connecting":
    case "reconnecting": return "thinking";
    default: return "idle";
  }
}

// ---------------------------------------------------------------------------
// Three.js orb factory (self-contained, no React deps inside)
// ---------------------------------------------------------------------------

interface OrbHandle {
  setState(s: OrbState): void;
  setAnalyser(a: AnalyserNode | null): void;
  destroy(): void;
}

/** Soft radial falloff texture so particles appear as glowing celestial points rather than square pixels */
function makeParticleTexture(): THREE.Texture {
  const s = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = s;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
  g.addColorStop(0.18, "rgba(215, 242, 255, 0.95)");
  g.addColorStop(0.42, "rgba(76, 168, 232, 0.65)");
  g.addColorStop(0.72, "rgba(35, 115, 210, 0.18)");
  g.addColorStop(1.0, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createOrb(canvas: HTMLCanvasElement, control: OrbControl): OrbHandle {
  let destroyed = false;
  const isMob = isAndroid();
  const N = isMob ? 2500 : 2000;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x050505, 1);

  const scene = new THREE.Scene();
  // Near plane pulled in to 0.5: at CAMERA_NEAR_DIST the camera is *inside* the
  // expanded particle shell, so shell particles can drift close enough to clip
  // and visibly pop out at a near plane of 1. Nothing here depends on depth
  // precision (the additive passes don't write depth), so this is free.
  const camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / window.innerHeight,
    0.5,
    1000
  );

  function updateCameraProjection() {
    const aspect = window.innerWidth / window.innerHeight;
    camera.aspect = aspect;

    if (aspect < 1) {
      // Portrait screen (Android APK or narrow desktop window):
      // A fixed vertical FOV of 45 collapses horizontal width down to ~20 deg on phones,
      // causing the particle orb to bleed off both edges of the screen.
      // Dynamically calculate the vertical FOV so horizontal coverage remains ~68 deg.
      const targetHorizFovRad = (68 * Math.PI) / 180;
      const targetVertFovRad = 2 * Math.atan(Math.tan(targetHorizFovRad / 2) / aspect);
      camera.fov = (targetVertFovRad * 180) / Math.PI;
    } else {
      camera.fov = 45;
    }

    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  // Ensure projection matrix is tuned for current screen dimensions on start
  updateCameraProjection();

  // ── Camera orbit rig ────────────────────────────────────────────────────────
  // The camera lives on a sphere around the orb's centre. Gestures nudge the
  // *target* angles/distance; the actual camera eases toward them every frame,
  // which is what gives the fly-around its glide (standing in for the
  // OrbitControls damping the reference relies on).
  const camTarget = new THREE.Vector3(0, 0, 0);
  let targetTheta = 0;              // azimuth
  let targetPhi = Math.PI / 2;      // polar, starts level with the equator
  let targetDist = isMob ? 72 : CAMERA_HOME_DIST;
  let curTheta = targetTheta;
  let curPhi = targetPhi;
  let curDist = targetDist;
  const spherical = new THREE.Spherical();
  const camOffset = new THREE.Vector3();

  // ── The core hologram, hidden until the shell opens ─────────────────────────
  const hologram = createHologram();
  scene.add(hologram.group);

  // ── Particles ──────────────────────────────────────────────────────────────
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const phase = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = Math.pow(Math.random(), 0.5) * (isMob ? 24 : 25);
    pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    pos[i * 3 + 2] = r * Math.cos(phi);
    phase[i] = Math.random() * 1000;
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));

  const particleTex = makeParticleTexture();
  const baseSize = isMob ? 0.75 : 0.45;

  const mat = new THREE.PointsMaterial({
    color: 0x4ca8e8,
    map: particleTex,
    size: baseSize,
    transparent: true,
    opacity: isMob ? 0.85 : 0.65,
    sizeAttenuation: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  scene.add(points);

  // ── Connection lines ────────────────────────────────────────────────────────
  const MAX_LINES = 8000;
  const linePos = new Float32Array(MAX_LINES * 6);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
  lineGeo.setDrawRange(0, 0);

  const lineMat = new THREE.LineBasicMaterial({
    color: 0x58b7ff,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(lineGeo, lineMat);
  scene.add(lines);

  // ── Electrons ───────────────────────────────────────────────────────────────
  const MAX_ELECTRONS = 200;
  const electronGeo = new THREE.BufferGeometry();
  const electronPos = new Float32Array(MAX_ELECTRONS * 3);
  electronGeo.setAttribute("position", new THREE.BufferAttribute(electronPos, 3));
  electronGeo.setDrawRange(0, 0);

  const electronMat = new THREE.PointsMaterial({
    color: 0xffffff,
    map: particleTex,
    size: isMob ? 1.3 : 0.8,
    transparent: true,
    opacity: 1.0,
    sizeAttenuation: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const electrons = new THREE.Points(electronGeo, electronMat);
  scene.add(electrons);

  interface Electron {
    sx: number; sy: number; sz: number;
    ex: number; ey: number; ez: number;
    t: number; speed: number;
  }
  const activeElectrons: Electron[] = [];
  let electronSpawnRate = 0;
  let targetElectronRate = 0;
  let lastElectronSpawn = 0;
  let activeConnections: { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number }[] = [];

  // ── Simulation state ────────────────────────────────────────────────────────
  let state: OrbState = "idle";
  let targetRadius = 25, currentRadius = 25;
  let targetSpeed = 0.3, currentSpeed = 0.3;
  let targetBright = 0.6, currentBright = 0.6;
  let targetSize = 0.4, currentSize = 0.4;
  let lineAmount = 0, targetLineAmount = 0;
  const lineDistance = 8;

  // Transition tumble
  let spinX = 0, spinY = 0, spinZ = 0;
  let transitionEnergy = 0;
  let lastState: OrbState = "idle";

  // How far open the shell is. No longer a gesture target of its own — it's
  // read off the camera distance, so flying in is what opens it.
  let expansion = 0;

  // Depth Z breathing
  let cloudZ = 0, cloudZVel = 0;

  // Audio
  let analyser: AnalyserNode | null = null;
  let freqData = new Uint8Array(64);
  let bass = 0, mid = 0;

  const clock = new THREE.Clock();

  // ── Animation loop ──────────────────────────────────────────────────────────
  function animate() {
    if (destroyed) return;
    requestAnimationFrame(animate);
    const t = clock.getElapsedTime();

    // Per-state targets
    switch (state) {
      case "idle":
        targetRadius = isMob ? 26 : 28; targetSpeed = 0.2; targetBright = isMob ? 0.7 : 0.5; targetSize = isMob ? 0.5 : 0.35;
        targetLineAmount = isMob ? 0.25 : 0.15; targetElectronRate = 0;
        break;
      case "listening":
        targetRadius = isMob ? 21 : 22; targetSpeed = 0.3; targetBright = isMob ? 0.82 : 0.65; targetSize = isMob ? 0.55 : 0.4;
        targetLineAmount = isMob ? 0.5 : 0.4; targetElectronRate = 0;
        break;
      case "thinking":
        targetRadius = isMob ? 15 : 16; targetSpeed = 0.5; targetBright = isMob ? 0.88 : 0.7; targetSize = isMob ? 0.45 : 0.3;
        targetLineAmount = 1.0; targetElectronRate = 0.015;
        break;
      case "speaking":
        targetRadius = isMob ? 17 : 18; targetSpeed = 0.2; targetBright = isMob ? 0.88 : 0.7; targetSize = isMob ? 0.55 : 0.4;
        targetLineAmount = isMob ? 0.9 : 0.8; targetElectronRate = 0;
        break;
    }

    // Lerp simulation params
    currentRadius += (targetRadius - currentRadius) * 0.02;
    currentSpeed += (targetSpeed - currentSpeed) * 0.02;
    currentBright += (targetBright - currentBright) * 0.02;
    currentSize += (targetSize - currentSize) * 0.02;
    lineAmount += (targetLineAmount - lineAmount) * 0.02;
    electronSpawnRate += (targetElectronRate - electronSpawnRate) * 0.02;

    // ── Gesture input → camera rig ──
    // Consume the accumulated deltas so each one is applied exactly once. Signs
    // match the reference: theta/phi are *subtracted*, so a hand moving right
    // swings the view right, as if you had hold of the orb itself.
    targetTheta -= control.orbitDelta.theta;
    control.orbitDelta.theta = 0;
    targetPhi = clamp(targetPhi - control.orbitDelta.phi, PHI_MIN, PHI_MAX);
    control.orbitDelta.phi = 0;

    // Zoom is multiplicative (a factor below 1 flies in), so it feels the same
    // whether you're up close or far out.
    targetDist = clamp(
      targetDist * control.zoomFactor,
      CAMERA_NEAR_DIST,
      CAMERA_FAR_DIST
    );
    control.zoomFactor = 1;

    // Keyboard/UI shortcuts ask for an absolute distance rather than a scale.
    if (control.distanceRequest !== null) {
      targetDist = clamp(control.distanceRequest, CAMERA_NEAR_DIST, CAMERA_FAR_DIST);
      control.distanceRequest = null;
    }
    if (control.resetView) {
      targetTheta = 0;
      targetPhi = Math.PI / 2;
      targetDist = CAMERA_HOME_DIST;
      control.resetView = false;
    }

    // Ease toward the target — the glide.
    curTheta += (targetTheta - curTheta) * ORBIT_DAMP;
    curPhi += (targetPhi - curPhi) * ORBIT_DAMP;
    curDist += (targetDist - curDist) * ZOOM_DAMP;
    control.cameraDistance = curDist;

    // Proximity *is* the reveal: no separate expand gesture to learn.
    expansion = clamp01((REVEAL_FAR - curDist) / (REVEAL_FAR - REVEAL_NEAR));
    const effRadius = currentRadius * (1 + expansion * EXPAND_RADIUS_GAIN);

    // Transition energy → tumble spin
    if (state !== lastState) { transitionEnergy = 1.0; lastState = state; }
    transitionEnergy *= 0.985;
    if (transitionEnergy > 0.05) {
      spinX += transitionEnergy * 0.012 * Math.sin(t * 1.7);
      spinY += transitionEnergy * 0.015;
      spinZ += transitionEnergy * 0.008 * Math.cos(t * 1.3);
    }

    // Audio analysis
    bass = 0; mid = 0;
    if (analyser) {
      analyser.getByteFrequencyData(freqData);
      let bSum = 0, mSum = 0;
      for (let i = 0; i < 8; i++)  bSum += freqData[i];
      for (let i = 8; i < 24; i++) mSum += freqData[i];
      bass = bSum / (8 * 255);
      mid = mSum / (16 * 255);
    }

    // Depth Z breathing
    let zTarget = Math.sin(t * 0.12) * 8;
    if (state === "thinking") zTarget = Math.sin(t * 0.3) * 15 + Math.sin(t * 0.9) * 6;
    else if (state === "speaking") zTarget = Math.sin(t * 0.15) * 6 - bass * 10;
    cloudZVel += (zTarget - cloudZ) * 0.008;
    cloudZVel *= 0.94;
    cloudZ += cloudZVel;

    // Apply rotation and position to all groups. The orb keeps its own gentle
    // tumble; the user no longer spins the object, they fly the camera around
    // it — so the hologram still turns with the shell as one assembly.
    [points, lines, electrons, hologram.group].forEach((obj) => {
      obj.rotation.x = spinX;
      obj.rotation.y = spinY;
      obj.rotation.z = spinZ;
      obj.position.z = cloudZ;
    });

    // ── Update particles ──
    const p = geo.getAttribute("position") as THREE.BufferAttribute;
    const a = p.array as Float32Array;

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const x = a[i3], y = a[i3 + 1], z = a[i3 + 2];
      const px = phase[i];

      vel[i3] += Math.sin(t * 0.05 + px) * 0.001 * currentSpeed;
      vel[i3 + 1] += Math.cos(t * 0.06 + px * 1.3) * 0.001 * currentSpeed;
      vel[i3 + 2] += Math.sin(t * 0.055 + px * 0.7) * 0.001 * currentSpeed;
      vel[i3] += Math.sin(t * 0.02 + px * 2.1 + y * 0.1) * 0.0008 * currentSpeed;
      vel[i3 + 1] += Math.cos(t * 0.025 + px * 1.7 + z * 0.1) * 0.0008 * currentSpeed;
      vel[i3 + 2] += Math.sin(t * 0.022 + px * 0.9 + x * 0.1) * 0.0008 * currentSpeed;

      const dist = Math.sqrt(x * x + y * y + z * z) || 0.01;

      // Closed: a soft ceiling plus a slight inward drift, giving a filled cloud.
      // Open: a two-way spring that pulls particles onto the shell, hollowing
      // the middle out so the core hologram is actually visible through it.
      const containPull = Math.max(0, dist - effRadius) * 0.002 + 0.0003;
      const shellSpring = (dist - effRadius) * 0.0032;
      const pull = containPull * (1 - expansion) + shellSpring * expansion;

      vel[i3] -= (x / dist) * pull;
      vel[i3 + 1] -= (y / dist) * pull;
      vel[i3 + 2] -= (z / dist) * pull;

      if (bass > 0.05) {
        vel[i3] += (x / dist) * bass * 0.02;
        vel[i3 + 1] += (y / dist) * bass * 0.02;
        vel[i3 + 2] += (z / dist) * bass * 0.02;
      }
      if (state === "speaking" && mid > 0.1) {
        const pulse = Math.sin(t * 8 + px);
        vel[i3] += (x / dist) * mid * 0.012 * pulse;
        vel[i3 + 1] += (y / dist) * mid * 0.012 * pulse;
      }

      vel[i3] *= 0.992; vel[i3 + 1] *= 0.992; vel[i3 + 2] *= 0.992;
      a[i3] += vel[i3]; a[i3 + 1] += vel[i3 + 1]; a[i3 + 2] += vel[i3 + 2];
    }
    p.needsUpdate = true;

    // ── Update connection lines ──
    // These fade out as the shell opens, so past LINE_CUTOFF we skip the
    // neighbour search entirely rather than computing invisible geometry.
    if (lineAmount > 0.01 && expansion < LINE_CUTOFF) {
      const lp = lineGeo.getAttribute("position") as THREE.BufferAttribute;
      const la = lp.array as Float32Array;
      let lineCount = 0;
      const maxDist = lineDistance * (1 + bass * 0.5);
      const maxDistSq = maxDist * maxDist;
      const step = Math.max(1, Math.floor(N / 600));

      for (let i = 0; i < N && lineCount < MAX_LINES; i += step) {
        const i3 = i * 3;
        const x1 = a[i3], y1 = a[i3 + 1], z1 = a[i3 + 2];
        for (let j = i + step; j < N && lineCount < MAX_LINES; j += step) {
          const j3 = j * 3;
          const dx = a[j3] - x1, dy = a[j3 + 1] - y1, dz = a[j3 + 2] - z1;
          if (dx * dx + dy * dy + dz * dz < maxDistSq) {
            const idx = lineCount * 6;
            la[idx] = x1; la[idx + 1] = y1; la[idx + 2] = z1;
            la[idx + 3] = a[j3]; la[idx + 4] = a[j3 + 1]; la[idx + 5] = a[j3 + 2];
            lineCount++;
          }
        }
      }
      lineGeo.setDrawRange(0, lineCount * 2);
      lp.needsUpdate = true;
      lineMat.opacity = lineAmount * 0.12 * (1 - expansion / LINE_CUTOFF);

      activeConnections = [];
      for (let c = 0; c < Math.min(lineCount, 500); c++) {
        const ci = c * 6;
        activeConnections.push({
          x1: la[ci], y1: la[ci + 1], z1: la[ci + 2],
          x2: la[ci + 3], y2: la[ci + 4], z2: la[ci + 5],
        });
      }
    } else {
      lineGeo.setDrawRange(0, 0);
      activeConnections = [];
    }

    // ── Electrons (thinking state only) ──
    if (activeConnections.length > 0 && electronSpawnRate > 0.005) {
      if (activeElectrons.length < 3 && (t - lastElectronSpawn) > 1.0) {
        const conn = activeConnections[Math.floor(Math.random() * activeConnections.length)];
        activeElectrons.push({
          sx: conn.x1, sy: conn.y1, sz: conn.z1,
          ex: conn.x2, ey: conn.y2, ez: conn.z2,
          t: 0,
          speed: 0.003 + Math.random() * 0.003,
        });
        lastElectronSpawn = t;
      }
    }

    const ep = electronGeo.getAttribute("position") as THREE.BufferAttribute;
    const ea = ep.array as Float32Array;
    let aliveCount = 0;

    for (let e = activeElectrons.length - 1; e >= 0; e--) {
      const el = activeElectrons[e];
      el.t += el.speed;
      if (el.t >= 1) { activeElectrons.splice(e, 1); continue; }
      const ei = aliveCount * 3;
      ea[ei] = el.sx + (el.ex - el.sx) * el.t;
      ea[ei + 1] = el.sy + (el.ey - el.sy) * el.t;
      ea[ei + 2] = el.sz + (el.ez - el.sz) * el.t;
      aliveCount++;
    }
    electronGeo.setDrawRange(0, aliveCount);
    ep.needsUpdate = true;

    // ── Material colors per state ──
    // The shell dims as it opens so the blue core reads clearly through it.
    mat.opacity = (currentBright + bass * 0.08) * (1 - expansion * 0.5) * (isMob ? 1.2 : 1.0);
    mat.size = (currentSize + bass * 0.05) * (isMob ? 1.7 : 1.0);
    electronMat.opacity = 1 - expansion;

    if (state === "thinking") {
      mat.color.lerp(new THREE.Color(0x6ec4ff), 0.015);
      lineMat.color.lerp(new THREE.Color(0x6ec4ff), 0.015);
    } else if (state === "speaking") {
      mat.color.lerp(new THREE.Color(0x5ab8f0), 0.015);
      lineMat.color.lerp(new THREE.Color(0x5ab8f0), 0.015);
    } else {
      mat.color.lerp(new THREE.Color(0x4ca8e8), 0.015);
      lineMat.color.lerp(new THREE.Color(0x4ca8e8), 0.015);
    }

    // ── Core hologram ──
    hologram.update(t, expansion, Math.min(1, bass * 0.6 + mid * 0.4));

    // ── Camera ──
    // Sit on the orbit sphere around the orb's drifting centre. The old idle
    // drift is kept as a small additive sway, scaled down as you close in so it
    // doesn't turn into a lurch once you're inside the shell.
    //
    // The orb's centre drifts along z (cloudZ, up to roughly ±10). Far out, only
    // partly following that drift reads as pleasant parallax. Up close it can't
    // be ignored: at the near distance the visible half-height is only a few
    // units, so an un-followed offset of 8 would throw the core clear out of
    // frame. So the target locks onto the orb's true centre as you approach.
    const closeness = clamp01(
      (CAMERA_HOME_DIST - curDist) / (CAMERA_HOME_DIST - CAMERA_NEAR_DIST)
    );
    camTarget.set(0, 0, cloudZ * (0.2 + 0.8 * closeness));
    spherical.set(curDist, curPhi, curTheta);
    spherical.makeSafe();
    camOffset.setFromSpherical(spherical);
    camera.position.copy(camTarget).add(camOffset);

    const swayScale = Math.min(1, curDist / CAMERA_HOME_DIST);
    camera.position.x += Math.sin(t * 0.02) * 5 * swayScale;
    camera.position.y += Math.cos(t * 0.03) * 3 * swayScale;
    camera.lookAt(camTarget);

    renderer.render(scene, camera);
  }

  function onResize() {
    updateCameraProjection();
  }

  window.addEventListener("resize", onResize);
  animate();

  return {
    setState(s: OrbState) { state = s; },
    setAnalyser(a: AnalyserNode | null) {
      analyser = a;
      if (a) freqData = new Uint8Array(a.frequencyBinCount);
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("resize", onResize);
      hologram.dispose();
      particleTex.dispose();
      geo.dispose();
      mat.dispose();
      lineGeo.dispose();
      lineMat.dispose();
      electronGeo.dispose();
      electronMat.dispose();
      renderer.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// React component
// ---------------------------------------------------------------------------

export function Visualizer({ state, transcript }: VisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const orbRef = useRef<OrbHandle | null>(null);
  const trackerRef = useRef<HandTracker | null>(null);

  // Shared mutable bridge between input and the render loop — deliberately not
  // React state, so tracking at 30fps never causes a re-render.
  const controlRef = useRef<OrbControl>(createOrbControl());
  const isMobile = isAndroid();

  const [gestureEnabled, setGestureEnabled] = useState(!isMobile);
  const [trackerStatus, setTrackerStatus] = useState<TrackerStatus>("off");
  const [trackerMessage, setTrackerMessage] = useState(isMobile ? "" : "gesture off");
  const [isNeuronRevealed, setIsNeuronRevealed] = useState(false);

  // Multi-touch & pointer bookkeeping
  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const lastPointRef = useRef({ x: 0, y: 0 });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);
  const lastTapTimeRef = useRef<number>(0);

  const toggleNeuron = () => {
    const c = controlRef.current;
    const d = c.cameraDistance;
    // Mobile portrait frames the neuron at 38; PC at 52
    const targetDist = isMobile ? 38 : 52;
    if (d <= 0 || d > 62) {
      c.distanceRequest = targetDist;
      setIsNeuronRevealed(true);
    } else {
      c.distanceRequest = isMobile ? 72 : CAMERA_HOME_DIST;
      setIsNeuronRevealed(false);
    }
  };

  useEffect(() => {
    const onToggleEvent = () => toggleNeuron();
    window.addEventListener("aria:toggle-neuron", onToggleEvent);
    return () => window.removeEventListener("aria:toggle-neuron", onToggleEvent);
  }, [isMobile]);

  // Keep isNeuronRevealed in sync with manual camera zooms
  useEffect(() => {
    const interval = setInterval(() => {
      const d = controlRef.current.cameraDistance;
      const inside = d > 0 && d <= 62;
      setIsNeuronRevealed((prev) => (prev !== inside ? inside : prev));
    }, 200);
    return () => clearInterval(interval);
  }, []);

  // ── Mount / unmount the Three.js orb ──────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const orb = createOrb(canvas, controlRef.current);
    orbRef.current = orb;
    return () => { orb.destroy(); orbRef.current = null; };
  }, []);

  // ── Sync session state ────────────────────────────────────────────────────
  useEffect(() => {
    orbRef.current?.setState(toOrbState(state));
  }, [state]);

  // ── Hand tracker: runs whenever the session is live (PC only) ─────────────
  useEffect(() => {
    if (isMobile) return;
    const video = videoRef.current;
    if (!video) return;

    const shouldTrack = state !== "disconnected" && gestureEnabled;
    if (!shouldTrack) {
      trackerRef.current?.stop();
      trackerRef.current = null;
      return;
    }

    const tracker = createHandTracker({
      video,
      control: controlRef.current,
      previewCanvas: previewRef,
      onStatus: (s, msg) => { setTrackerStatus(s); setTrackerMessage(msg); },
    });
    trackerRef.current = tracker;
    void tracker.start();

    return () => { tracker.stop(); trackerRef.current = null; };
  }, [state, gestureEnabled, isMobile]);

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

      if (e.key === "h" || e.key === "H") {
        toggleNeuron();
      }
      if (!isMobile && (e.key === "g" || e.key === "G")) {
        setGestureEnabled((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isMobile]);

  // ── Touch & Pointer interaction ───────────────────────────────────────────
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);

    if (activePointersRef.current.size === 1) {
      draggingRef.current = true;
      movedRef.current = false;
      lastPointRef.current = { x: e.clientX, y: e.clientY };

      // Double-tap detector: instant neuron fly-in / fly-out
      const now = Date.now();
      if (now - lastTapTimeRef.current < 320) {
        toggleNeuron();
        lastTapTimeRef.current = 0;
        return;
      }
      lastTapTimeRef.current = now;
    } else if (activePointersRef.current.size === 2) {
      // 2 fingers: initialize pinch-to-zoom
      const pts = Array.from(activePointersRef.current.values());
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      pinchDistRef.current = Math.sqrt(dx * dx + dy * dy);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 1 && draggingRef.current) {
      // Single finger drag: orbit around the orb/neuron in 3D
      const dx = e.clientX - lastPointRef.current.x;
      const dy = e.clientY - lastPointRef.current.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) movedRef.current = true;
      controlRef.current.orbitDelta.theta += dx * 0.005;
      controlRef.current.orbitDelta.phi += dy * 0.005;
      lastPointRef.current = { x: e.clientX, y: e.clientY };
    } else if (activePointersRef.current.size === 2) {
      // 2 fingers pinch / spread: fly into neuron (spread) or pull out (pinch)
      const pts = Array.from(activePointersRef.current.values());
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      const currentDist = Math.sqrt(dx * dx + dy * dy);

      if (pinchDistRef.current && pinchDistRef.current > 0) {
        const ratio = currentDist / pinchDistRef.current;
        controlRef.current.zoomFactor *= clamp(1 / ratio, 0.85, 1.18);
        movedRef.current = true;
      }
      pinchDistRef.current = currentDist;
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (activePointersRef.current.size < 2) {
      pinchDistRef.current = null;
    }
    if (activePointersRef.current.size === 0) {
      draggingRef.current = false;
    } else if (activePointersRef.current.size === 1) {
      const remaining = Array.from(activePointersRef.current.values())[0];
      lastPointRef.current = { x: remaining.x, y: remaining.y };
    }
  };

  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    // Wheel flies the camera in and out, same multiplicative channel the
    // two-hand spread uses. Exponential so each notch feels equal at any
    // distance; clamped per event so a trackpad fling can't teleport the view.
    const c = controlRef.current;
    c.zoomFactor *= clamp(Math.exp(e.deltaY * 0.0012), 0.8, 1.25);
  };

  // A drag that ends over the canvas shouldn't also count as a click for
  // anything mounted above it. Nothing currently listens — the connect/
  // disconnect toggle now lives on the ARIA title rather than the backdrop —
  // but keeping this means adding an overlay later can't resurrect the old bug
  // where releasing an orbit drag hung up the session.
  const onClickCapture = (e: ReactMouseEvent) => {
    if (movedRef.current) {
      e.stopPropagation();
      movedRef.current = false;
    }
  };

  const statusColor =
    trackerStatus === "ready" ? "#00FF88"
      : trackerStatus === "loading" ? "#FFB347"
        : trackerStatus === "error" ? "#FF5A5A"
          : "#5A6673";

  const showPreview = gestureEnabled && trackerStatus === "ready";

  return (
    <div className="relative w-full h-full bg-[#050505] overflow-hidden font-sans text-[#00BFFF]">
      {/* Three.js canvas — fills the container */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 z-0 w-full h-full touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        onClickCapture={onClickCapture}
      />

      {/* Camera feed (PC only) */}
      {!isMobile && (
        <video
          ref={videoRef}
          className="absolute top-0 left-0 w-px h-px opacity-0 pointer-events-none -z-10"
          playsInline
          muted
        />
      )}

      {/* Transcript bubble */}
      <AnimatePresence>
        {transcript && (
          <motion.div
            key={transcript.isUser ? "user-bubble" : "model-bubble"}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.15 }}
            className={`absolute bottom-[10%] left-1/2 -translate-x-1/2 max-w-[500px] w-[80%] text-center font-sans text-[18px] leading-relaxed z-20 pointer-events-none drop-shadow-[0_0_20px_rgba(0,0,0,0.8)] ${transcript.isUser ? "text-[#00FF88]" : "text-white"
              }`}
          >
            {transcript.text}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Floating Neuron Toggle Button */}
      {isMobile && (
        <div className="absolute bottom-5 left-5 z-20 flex items-center gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation();
              toggleNeuron();
            }}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-full border text-[10px] font-mono tracking-widest uppercase transition-all backdrop-blur-md shadow-lg ${
              isNeuronRevealed
                ? "bg-[#4ca8e8]/25 border-[#4ca8e8] text-white shadow-[0_0_15px_rgba(76,168,232,0.4)]"
                : "bg-black/60 border-white/20 text-white/70 hover:text-white hover:border-[#4ca8e8]/50"
            }`}
            title="Toggle Neural Core / Orb View"
          >
            <span className={`w-1.5 h-1.5 rounded-full ${isNeuronRevealed ? "bg-[#4ca8e8] animate-ping" : "bg-cyan-400"}`} />
            <span>{isNeuronRevealed ? "Orb View" : "Neuron Core"}</span>
          </button>
        </div>
      )}

      {/* Gesture panel — hand skeleton preview + status (PC only, strictly omitted on Android) */}
      {!isMobile && (
        <div className="absolute bottom-5 left-5 z-20 flex flex-col gap-2 items-start">
          <AnimatePresence>
            {showPreview && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                className="relative rounded-md border border-[#4ca8e8]/25 bg-[#4ca8e8]/[0.04] backdrop-blur-sm overflow-hidden"
              >
                <canvas ref={previewRef} width={132} height={99} className="block" />
                <span className="absolute top-1 left-1.5 text-[7px] tracking-[0.18em] text-[#4ca8e8]/60">
                  TRACKING
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          <button
            onClick={(e) => { e.stopPropagation(); setGestureEnabled((v) => !v); }}
            className="flex items-center gap-1.5 text-[10px] opacity-70 hover:opacity-100 transition-opacity tracking-widest"
            style={{ color: statusColor }}
            title="Toggle gesture control (G)"
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: statusColor, boxShadow: `0 0 5px ${statusColor}` }}
            />
            <span className="uppercase">{trackerMessage}</span>
          </button>
        </div>
      )}

      {/* Status dot */}
      <div className="absolute bottom-5 right-5 text-[10px] text-[#00FF88] flex items-center gap-1.5 opacity-70 z-10">
        <div className="w-1.5 h-1.5 bg-[#00FF88] rounded-full shadow-[0_0_5px_#00FF88]" />
        <span className="tracking-widest">ONLINE</span>
      </div>

      {/* Scanlines overlay */}
      <div className="absolute inset-0 pointer-events-none z-30 opacity-[0.03] bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.25)_50%),linear-gradient(90deg,rgba(255,0,0,0.06),rgba(0,255,0,0.02),rgba(0,0,255,0.06))] bg-[length:100%_2px,3px_100%]" />
    </div>
  );
}
