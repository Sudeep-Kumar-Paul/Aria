/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The neural core — what you see when the orb is pulled open.
 *
 * This is a working (if very loose) model of a firing neural network rather
 * than a decorative animation. A soma at the centre beats on a rhythm; each
 * beat releases signals that race outward along the dendrites, and every
 * junction they reach flashes as it receives, then re-fires to its own
 * children. Activity cascades outward and dies away, so the structure is
 * visibly *conducting* something rather than just glowing.
 *
 * Layers, from the middle out:
 *   1. the core orb — a faceted sphere at CORE_RADIUS, beating, with the soma
 *      buried at its centre and a glow bloom around it
 *   2. dendrite lattice that lights up along whichever strand is conducting,
 *      with nodes that swell and brighten as signals arrive
 *   3. wireframe containment shell, HUD rings, camera-facing readouts
 *
 * Everything is additively blended in the orb's own blue and driven by a single
 * `reveal` value (0 = sealed, 1 = fully open).
 */

import * as THREE from "three";

// ---------------------------------------------------------------------------
// Palette — deliberately the orb's own blues, so the core reads as the same
// organism as the shell around it rather than a separate object.
// ---------------------------------------------------------------------------

const BLUE = 0x4ca8e8;        // matches the orb's resting particle colour
const BLUE_BRIGHT = 0xbfe4ff; // node cores / hot signals
const BLUE_DEEP = 0x2b7fc0;   // containment wireframe

/**
 * Radius of the central core orb — the solid object at the heart of the core,
 * sized so the lattice's innermost joints sit neatly around its surface.
 */
const CORE_RADIUS = 2.4;

const LATTICE_RADIUS = 13;
const RING_RADII = [16.5, 19, 21.5];
const PANEL_RADIUS = 24;

// ── Neural behaviour ───────────────────────────────────────────────────────
/** Seconds between spontaneous beats of the central soma. */
const BEAT_PERIOD = 1.7;
/** Edge-fractions per second — how fast a signal crosses one dendrite. */
const SIGNAL_SPEED = 1.6;
/** Chance a receiving node re-fires along each of its outgoing dendrites. */
const PROPAGATE_P = 0.78;
/** Per-second decay rates for node flash and strand conduction. */
const GLOW_DECAY = 5.5;
const EDGE_DECAY = 6.0;
/** Chance per second that some random node fires on its own, for background chatter. */
const SPONTANEOUS_RATE = 2.2;

const MAX_SIGNALS = 520;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

/** Seeded PRNG, so the lattice grows the same shape on every load. */
function mulberry32(seed: number): () => number {
  let s = seed;
  return function () {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Soft radial falloff, used for the core glow and the travelling signals. */
function makeGlowTexture(): THREE.Texture {
  const s = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = s;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, "rgba(240,250,255,1)");
  g.addColorStop(0.12, "rgba(160,215,255,0.9)");
  g.addColorStop(0.38, "rgba(76,168,232,0.3)");
  g.addColorStop(1.0, "rgba(40,120,200,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** A small HUD readout rendered to a texture: label above, value below. */
function makeLabelTexture(label: string, value: string): THREE.Texture {
  const w = 256;
  const h = 64;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  ctx.font = "600 15px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(198,231,255,0.95)";
  ctx.fillText(label, 10, 18);

  ctx.font = "500 12px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillStyle = "rgba(120,190,240,0.82)";
  ctx.fillText(value, 10, 40);

  ctx.strokeStyle = "rgba(120,190,240,0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(4, 8);
  ctx.lineTo(4, h - 8);
  ctx.moveTo(4, 8);
  ctx.lineTo(14, 8);
  ctx.moveTo(4, h - 8);
  ctx.lineTo(14, h - 8);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Dendrite lattice generation
// ---------------------------------------------------------------------------

interface Lattice {
  nodes: Float32Array;
  nodeCount: number;
  /** Two node indices per edge, always [parent, child] — so edges point outward. */
  edges: Uint16Array;
  edgeCount: number;
  /** Outgoing edge indices per node, for propagating a signal onward. */
  childEdges: number[][];
  depth: Uint8Array;
}

function buildLattice(): Lattice {
  const rand = mulberry32(0x5a17);
  const ROOTS = 9;
  const MAX_DEPTH = 4;

  const pts: THREE.Vector3[] = [new THREE.Vector3(0, 0, 0)];
  const depthList: number[] = [0];
  const edgeList: number[] = [];

  function grow(fromIdx: number, dir: THREE.Vector3, len: number, depth: number) {
    const to = pts[fromIdx].clone().addScaledVector(dir, len);
    if (to.length() > LATTICE_RADIUS) {
      to.setLength(LATTICE_RADIUS * (0.88 + rand() * 0.12));
    }
    pts.push(to);
    depthList.push(depth);
    const idx = pts.length - 1;
    edgeList.push(fromIdx, idx);

    if (depth >= MAX_DEPTH) return;

    const branches = depth <= 1 ? 3 : rand() < 0.65 ? 2 : 1;
    for (let b = 0; b < branches; b++) {
      const nd = dir.clone();
      nd.x += (rand() - 0.5) * 0.95;
      nd.y += (rand() - 0.5) * 0.95;
      nd.z += (rand() - 0.5) * 0.95;
      if (nd.lengthSq() < 1e-6) nd.set(0, 1, 0);
      nd.normalize();
      grow(idx, nd, len * (0.66 + rand() * 0.14), depth + 1);
    }
  }

  // Fibonacci-sphere root directions, for even coverage
  for (let i = 0; i < ROOTS; i++) {
    const y = 1 - (i / (ROOTS - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * 2.399963229728653;
    const dir = new THREE.Vector3(
      Math.cos(theta) * r,
      y,
      Math.sin(theta) * r
    ).normalize();
    grow(0, dir, 4.2 + rand() * 0.9, 1);
  }

  const nodes = new Float32Array(pts.length * 3);
  pts.forEach((p, i) => {
    nodes[i * 3] = p.x;
    nodes[i * 3 + 1] = p.y;
    nodes[i * 3 + 2] = p.z;
  });

  const edgeCount = edgeList.length / 2;
  const childEdges: number[][] = Array.from({ length: pts.length }, () => []);
  for (let e = 0; e < edgeCount; e++) {
    childEdges[edgeList[e * 2]].push(e);
  }

  return {
    nodes,
    nodeCount: pts.length,
    edges: new Uint16Array(edgeList),
    edgeCount,
    childEdges,
    depth: Uint8Array.from(depthList),
  };
}

// ---------------------------------------------------------------------------
// HUD ring geometry: a dashed circle plus radial ticks, in one buffer
// ---------------------------------------------------------------------------

function makeRingGeometry(radius: number, ticks: number): THREE.BufferGeometry {
  const ARC_SEGMENTS = 96;
  const verts: number[] = [];

  for (let i = 0; i < ARC_SEGMENTS; i += 2) {
    const a0 = (i / ARC_SEGMENTS) * Math.PI * 2;
    const a1 = ((i + 1) / ARC_SEGMENTS) * Math.PI * 2;
    verts.push(
      Math.cos(a0) * radius, Math.sin(a0) * radius, 0,
      Math.cos(a1) * radius, Math.sin(a1) * radius, 0
    );
  }

  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * Math.PI * 2;
    const long = i % 4 === 0;
    const r0 = radius * (long ? 0.93 : 0.965);
    const r1 = radius * (long ? 1.07 : 1.035);
    verts.push(
      Math.cos(a) * r0, Math.sin(a) * r0, 0,
      Math.cos(a) * r1, Math.sin(a) * r1, 0
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// Neuron node shader — PointsMaterial can't vary size per vertex, and we need
// individual nodes to swell as they fire, so this is a small custom material.
// ---------------------------------------------------------------------------

const NODE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aGlow;
  varying float vGlow;
  uniform float uPixelRatio;
  void main() {
    vGlow = aGlow;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // Clamped because some GPUs cap point size anyway, and a node passing very
    // close to the camera would otherwise blow up into a full-screen quad.
    gl_PointSize = clamp(aSize * uPixelRatio * (300.0 / -mv.z), 1.0, 48.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const NODE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uOpacity;
  varying float vGlow;
  void main() {
    float r = length(gl_PointCoord - vec2(0.5));
    if (r > 0.5) discard;
    float falloff = pow(1.0 - r * 2.0, 1.6);
    // Firing nodes shift toward the hot colour as well as brightening.
    vec3 c = mix(uColor, uHot, clamp(vGlow, 0.0, 1.0));
    gl_FragColor = vec4(c * (0.55 + vGlow * 1.5), falloff * uOpacity * (0.32 + vGlow));
  }
`;

// ---------------------------------------------------------------------------
// Public handle
// ---------------------------------------------------------------------------

export interface HologramHandle {
  group: THREE.Group;
  /**
   * @param t       elapsed seconds
   * @param reveal  0 → 1, how far open the orb is
   * @param energy  0 → 1 audio energy; louder speech drives more firing
   */
  update(t: number, reveal: number, energy: number): void;
  dispose(): void;
}

export function createHologram(): HologramHandle {
  const group = new THREE.Group();
  group.visible = false;

  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  const glowTex = track(makeGlowTexture());

  // ── Core glow (the soma) ─────────────────────────────────────────────────
  const coreMat = track(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: BLUE_BRIGHT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
    })
  );
  const core = new THREE.Sprite(coreMat);
  core.scale.setScalar(7.2);
  group.add(core);

  const flareMat = track(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
    })
  );
  const flare = new THREE.Sprite(flareMat);
  flare.scale.setScalar(2.8);
  group.add(flare);

  // ── The core orb itself ──────────────────────────────────────────────────
  // A small solid sphere at CORE_RADIUS with a wireframe skin over it. This is
  // the object the dendrites plug into: their surface anchors sit exactly on
  // this radius, so at full zoom you see strands terminating on a real orb
  // instead of trailing off into the central haze.
  const coreOrbGroup = new THREE.Group();
  group.add(coreOrbGroup);

  const coreSphereGeo = track(new THREE.IcosahedronGeometry(CORE_RADIUS, 3));
  const coreSphereMat = track(
    new THREE.MeshBasicMaterial({
      color: BLUE_DEEP,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const coreSphere = new THREE.Mesh(coreSphereGeo, coreSphereMat);
  coreOrbGroup.add(coreSphere);

  // Faceted skin, so the orb has structure to catch the eye up close.
  const coreWireGeo = track(new THREE.IcosahedronGeometry(CORE_RADIUS * 1.02, 2));
  const coreWireframe = track(new THREE.WireframeGeometry(coreWireGeo));
  const coreWireMat = track(
    new THREE.LineBasicMaterial({
      color: BLUE_BRIGHT,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const coreWire = new THREE.LineSegments(coreWireframe, coreWireMat);
  coreOrbGroup.add(coreWire);

  // ── Dendrite lattice ─────────────────────────────────────────────────────
  const lattice = buildLattice();
  const latticeGroup = new THREE.Group();
  group.add(latticeGroup);

  // Strands. Vertex colours let each dendrite light up independently as a
  // signal conducts along it — one draw call for the whole tree.
  const strandPos = new Float32Array(lattice.edgeCount * 6);
  const strandCol = new Float32Array(lattice.edgeCount * 6);
  for (let e = 0; e < lattice.edgeCount; e++) {
    const a = lattice.edges[e * 2] * 3;
    const b = lattice.edges[e * 2 + 1] * 3;
    strandPos[e * 6] = lattice.nodes[a];
    strandPos[e * 6 + 1] = lattice.nodes[a + 1];
    strandPos[e * 6 + 2] = lattice.nodes[a + 2];
    strandPos[e * 6 + 3] = lattice.nodes[b];
    strandPos[e * 6 + 4] = lattice.nodes[b + 1];
    strandPos[e * 6 + 5] = lattice.nodes[b + 2];
  }
  const strandGeo = track(new THREE.BufferGeometry());
  strandGeo.setAttribute("position", new THREE.BufferAttribute(strandPos, 3));
  strandGeo.setAttribute("color", new THREE.BufferAttribute(strandCol, 3));
  const strandMat = track(
    new THREE.LineBasicMaterial({
      color: BLUE,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  latticeGroup.add(new THREE.LineSegments(strandGeo, strandMat));

  // Nodes, with per-node size and glow
  const nodeSize = new Float32Array(lattice.nodeCount);
  const nodeGlowAttr = new Float32Array(lattice.nodeCount);
  const nodeBaseSize = new Float32Array(lattice.nodeCount);
  for (let i = 0; i < lattice.nodeCount; i++) {
    const d = lattice.depth[i];
    nodeBaseSize[i] = d === 0 ? 2.0 : d === 1 ? 2.0 : d === 2 ? 1.5 : 1.05;
    nodeSize[i] = nodeBaseSize[i];
  }

  const nodeGeo = track(new THREE.BufferGeometry());
  nodeGeo.setAttribute("position", new THREE.BufferAttribute(lattice.nodes, 3));
  nodeGeo.setAttribute("aSize", new THREE.BufferAttribute(nodeSize, 1));
  nodeGeo.setAttribute("aGlow", new THREE.BufferAttribute(nodeGlowAttr, 1));

  const nodeMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(BLUE) },
        uHot: { value: new THREE.Color(BLUE_BRIGHT) },
        uOpacity: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: NODE_VERT,
      fragmentShader: NODE_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  latticeGroup.add(new THREE.Points(nodeGeo, nodeMat));

  // ── Travelling signals ───────────────────────────────────────────────────
  const sigEdge = new Int32Array(MAX_SIGNALS);
  const sigT = new Float32Array(MAX_SIGNALS);
  const sigSpeed = new Float32Array(MAX_SIGNALS);
  const sigAlive = new Uint8Array(MAX_SIGNALS);
  let allocCursor = 0;

  const sigPos = new Float32Array(MAX_SIGNALS * 3);
  const sigGeo = track(new THREE.BufferGeometry());
  sigGeo.setAttribute("position", new THREE.BufferAttribute(sigPos, 3));
  sigGeo.setDrawRange(0, 0);
  const sigMat = track(
    new THREE.PointsMaterial({
      map: glowTex,
      color: 0xeaf7ff,
      size: 1.7,
      transparent: true,
      opacity: 0,
      sizeAttenuation: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  latticeGroup.add(new THREE.Points(sigGeo, sigMat));

  /** Node flash levels and per-strand conduction levels, both 0 → 1. */
  const nodeGlow = new Float32Array(lattice.nodeCount);
  const edgeActive = new Float32Array(lattice.edgeCount);

  function spawnSignal(edge: number) {
    for (let k = 0; k < MAX_SIGNALS; k++) {
      const i = (allocCursor + k) % MAX_SIGNALS;
      if (!sigAlive[i]) {
        sigAlive[i] = 1;
        sigEdge[i] = edge;
        sigT[i] = 0;
        sigSpeed[i] = SIGNAL_SPEED * (0.78 + Math.random() * 0.55);
        allocCursor = (i + 1) % MAX_SIGNALS;
        return;
      }
    }
    // Pool exhausted — drop the signal rather than stalling the sim.
  }

  /** Flash a node and release signals down its dendrites. */
  function fireNode(n: number, probability: number) {
    nodeGlow[n] = 1;
    for (const e of lattice.childEdges[n]) {
      if (Math.random() < probability) spawnSignal(e);
    }
  }

  // ── Containment wireframe ────────────────────────────────────────────────
  const icoGeo = track(new THREE.IcosahedronGeometry(LATTICE_RADIUS * 1.12, 1));
  const wireGeo = track(new THREE.WireframeGeometry(icoGeo));
  const wireMat = track(
    new THREE.LineBasicMaterial({
      color: BLUE_DEEP,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const wire = new THREE.LineSegments(wireGeo, wireMat);
  group.add(wire);

  // ── HUD rings ────────────────────────────────────────────────────────────
  interface Ring {
    mesh: THREE.LineSegments;
    mat: THREE.LineBasicMaterial;
    spin: number;
  }
  const rings: Ring[] = [];
  const ringTilts: [number, number, number][] = [
    [Math.PI / 2, 0, 0],
    [Math.PI / 2 - 0.55, 0.42, 0],
    [0.34, 0, 0.62],
  ];
  const ringSpins = [0.16, -0.11, 0.075];

  RING_RADII.forEach((radius, i) => {
    const pivot = new THREE.Group();
    const [rx, ry, rz] = ringTilts[i];
    pivot.rotation.set(rx, ry, rz);

    const geo = track(makeRingGeometry(radius, 24 + i * 8));
    const mat = track(
      new THREE.LineBasicMaterial({
        color: i === 1 ? BLUE_BRIGHT : BLUE,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const mesh = new THREE.LineSegments(geo, mat);
    pivot.add(mesh);
    group.add(pivot);
    rings.push({ mesh, mat, spin: ringSpins[i] });
  });

  // ── Readout panels ───────────────────────────────────────────────────────
  const PANELS: [string, string][] = [
    ["A.R.I.A.", "CORE ONLINE"],
    ["NEURAL LATTICE", "COHERENCE 98.4%"],
    ["SYNAPTIC LOAD", "NOMINAL"],
    ["SIGNAL RELAY", "ACTIVE"],
  ];
  const panels: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; a: number }[] = [];

  PANELS.forEach(([label, value], i) => {
    const tex = track(makeLabelTexture(label, value));
    const mat = track(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0,
      })
    );
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(11, 2.75, 1);
    const a = (i / PANELS.length) * Math.PI * 2 + 0.4;
    sprite.position.set(
      Math.cos(a) * PANEL_RADIUS,
      (i % 2 === 0 ? 1 : -1) * (5 + (i % 3) * 3),
      Math.sin(a) * PANEL_RADIUS
    );
    group.add(sprite);
    panels.push({ sprite, mat, a });
  });

  // ── Animation ────────────────────────────────────────────────────────────
  let lastT = -1;
  let lastBeat = -1e9;
  const baseColor = new THREE.Color(BLUE);

  function update(t: number, reveal: number, energy: number) {
    // Real elapsed time, clamped so a backgrounded tab doesn't fast-forward
    // the whole simulation in one frame.
    const dt = lastT < 0 ? 1 / 60 : Math.min(0.05, Math.max(0.001, t - lastT));
    lastT = t;

    if (reveal <= 0.02) {
      if (group.visible) group.visible = false;
      return;
    }
    group.visible = true;

    const v = Math.min(1, Math.max(0, (reveal - 0.14) / 0.86));
    const vis = v * v * (3 - 2 * v); // smoothstep

    // ── Neural simulation ──
    // Decay first, so anything set this frame stays at full brightness.
    const glowFall = Math.max(0, 1 - GLOW_DECAY * dt);
    const edgeFall = Math.max(0, 1 - EDGE_DECAY * dt);
    for (let i = 0; i < nodeGlow.length; i++) nodeGlow[i] *= glowFall;
    for (let e = 0; e < edgeActive.length; e++) edgeActive[e] *= edgeFall;

    // The heartbeat: the central soma fires on a rhythm, a little faster and
    // harder when ARIA is actually speaking.
    const period = BEAT_PERIOD / (1 + energy * 0.5);
    if (t - lastBeat >= period) {
      lastBeat = t;
      fireNode(0, 1.0);
    }

    // Background chatter, so the net never looks frozen between beats.
    if (Math.random() < SPONTANEOUS_RATE * dt * (1 + energy * 2)) {
      fireNode(Math.floor(Math.random() * lattice.nodeCount), 0.5);
    }

    // Advance signals; on arrival the target node flashes and re-fires.
    let alive = 0;
    for (let i = 0; i < MAX_SIGNALS; i++) {
      if (!sigAlive[i]) continue;
      sigT[i] += sigSpeed[i] * dt;
      const e = sigEdge[i];
      edgeActive[e] = 1;

      if (sigT[i] >= 1) {
        sigAlive[i] = 0;
        fireNode(lattice.edges[e * 2 + 1], PROPAGATE_P);
        continue;
      }

      const a = lattice.edges[e * 2] * 3;
      const b = lattice.edges[e * 2 + 1] * 3;
      const k = sigT[i];
      sigPos[alive * 3] = lattice.nodes[a] + (lattice.nodes[b] - lattice.nodes[a]) * k;
      sigPos[alive * 3 + 1] = lattice.nodes[a + 1] + (lattice.nodes[b + 1] - lattice.nodes[a + 1]) * k;
      sigPos[alive * 3 + 2] = lattice.nodes[a + 2] + (lattice.nodes[b + 2] - lattice.nodes[a + 2]) * k;
      alive++;
    }
    sigGeo.setDrawRange(0, alive);
    (sigGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

    // Push node glow + swell into the geometry
    for (let i = 0; i < lattice.nodeCount; i++) {
      const g = nodeGlow[i];
      nodeGlowAttr[i] = g;
      nodeSize[i] = nodeBaseSize[i] * (1 + g * 0.85);
    }
    (nodeGeo.getAttribute("aGlow") as THREE.BufferAttribute).needsUpdate = true;
    (nodeGeo.getAttribute("aSize") as THREE.BufferAttribute).needsUpdate = true;

    // Light the conducting strands
    for (let e = 0; e < lattice.edgeCount; e++) {
      const b = 0.26 + edgeActive[e] * 1.5;
      const o = e * 6;
      strandCol[o] = strandCol[o + 3] = baseColor.r * b;
      strandCol[o + 1] = strandCol[o + 4] = baseColor.g * b;
      strandCol[o + 2] = strandCol[o + 5] = baseColor.b * b;
    }
    (strandGeo.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;

    // ── Presentation ──
    // A visible pulse right after each beat, easing off between them.
    const sinceBeat = t - lastBeat;
    const beatPulse = Math.exp(-sinceBeat * 3.2);

    group.scale.setScalar((0.62 + reveal * 0.38) * (1 + beatPulse * 0.022));

    core.scale.setScalar(7.2 * (1 + beatPulse * 0.11 + energy * 0.18));
    flare.scale.setScalar(2.8 * (1 + beatPulse * 0.5 + energy * 0.3));
    coreMat.opacity = vis * (0.6 + beatPulse * 0.4);
    flareMat.opacity = vis * (0.35 + beatPulse * 0.55 + energy * 0.2);

    // The core orb breathes with the heartbeat but stays anchored at
    // CORE_RADIUS on average, so the strands never visibly detach from it.
    const corePulse = 1 + beatPulse * 0.045 + energy * 0.05;
    coreOrbGroup.scale.setScalar(corePulse);
    coreOrbGroup.rotation.y = t * 0.13;
    coreOrbGroup.rotation.x = Math.sin(t * 0.08) * 0.24;
    coreSphereMat.opacity = vis * (0.5 + beatPulse * 0.5 + energy * 0.25);
    coreWireMat.opacity = vis * (0.3 + beatPulse * 0.45);

    latticeGroup.rotation.y = t * 0.055;
    latticeGroup.rotation.x = Math.sin(t * 0.11) * 0.16;
    wire.rotation.y = -t * 0.032;
    wire.rotation.z = Math.sin(t * 0.07) * 0.12;

    strandMat.opacity = vis * 0.85;
    nodeMat.uniforms.uOpacity.value = vis;
    sigMat.opacity = vis;
    wireMat.opacity = vis * 0.16;

    const ringVis = Math.min(1, Math.max(0, (reveal - 0.3) / 0.7));
    rings.forEach((r, i) => {
      r.mesh.rotation.z = t * r.spin * Math.PI;
      r.mat.opacity = ringVis * (i === 1 ? 0.5 : 0.34);
    });

    const panelVis = Math.min(1, Math.max(0, (reveal - 0.5) / 0.5));
    panels.forEach((p, i) => {
      p.mat.opacity = panelVis * 0.9;
      p.sprite.position.x = Math.cos(p.a + t * 0.04) * PANEL_RADIUS;
      p.sprite.position.y += Math.sin(t * 0.6 + i) * 0.012;
      p.sprite.position.z = Math.sin(p.a + t * 0.04) * PANEL_RADIUS;
    });
  }

  function dispose() {
    for (const d of disposables) d.dispose();
    group.clear();
  }

  return { group, update, dispose };
}
