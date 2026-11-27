# ARIA — Artificial Realistic Intelligent Assistant

**ARIA** is an autonomous, voice-first personal AI agent powered by the **Gemini Live API**, built to run across **Windows Desktop (Electron)**, **Android (Capacitor)**, and **Web**.

---

## Key Features

- **Real-Time Voice Interaction**: Bidirectional low-latency audio streaming via Gemini Live with barge-in interruption support and persistent conversation context.
- **Autonomous Agent Core**: Continuous observe → reason → plan → act → verify → learn loop with hierarchical planning, failure recovery, self-critique, and durable IndexedDB task state.
- **Multi-Layer Memory & World Model**: Working, episodic, semantic, and preference memory synced per account in Cloud Firestore, plus entity/belief tracking.
- **Universal Public API Capability Engine**: Dynamic discovery, evaluation, caching, rate limiting, and runtime adapter synthesis for public APIs.
- **Cross-Device Control (Android ↔ Windows)**:
  - **Windows Desktop**: App launching, file operations, shell execution, media/volume control, WhatsApp automation, and hardware-accelerated screen capture via Electron `desktopCapturer`.
  - **Android Mobile**: Foreground service keep-alive, native system/call/media/battery/flashlight controls, and remote desktop control/screen viewing over the encrypted Firestore command bridge.
- **Interactive 3D Visualization**: Three.js particle orb and Neural Core (neuron firing network) with optional MediaPipe hand-tracking camera gestures on desktop.
- **Account & Security Architecture**: Google Sign-In, per-UID Firestore isolation (`firestore.rules`), prompt-injection sanitization, secret scrubbing, and in-header editable profile settings (username, Hindi address gender mode, and Gemini API key).

---

## Project Structure

```text
aria/
├── src/                    # React + TypeScript frontend
│   ├── components/         # UI components (Orb, ControlCenter, etc.)
│   └── lib/                # Live session, audio, agent, memory, world-model, skills, capabilities
├── electron/               # Electron main process, preload bridge, and window security policy
├── android/                # Capacitor Android native project & plugins
├── cloud/                  # Cloud deployment server & Dockerfile
├── scripts/                # Build, isolation check, desktop policy test, and benchmark scripts
├── server.ts               # Local Express API & static server
├── firestore.rules         # Owner-scoped Cloud Firestore security rules
└── .env.example            # Environment variable template
```

---

## Prerequisites

- **Node.js** (v20+ recommended)
- **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/apikey)
- **Android Studio / JDK 17+** (only required for building the Android APK)

---

## Getting Started

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Copy `.env.example` to `.env` and set your values (never commit `.env`):
   ```bash
   cp .env.example .env
   ```

3. **Run in development mode**:
   ```bash
   npm run dev
   ```
   The app and local API server start on `http://localhost:3000` (or the configured `PORT`).

---

## Building for Desktop & Android

### Windows Desktop (Electron)
- **Run desktop app directly**:
  ```bash
  npm run desktop
  ```
- **Build Windows NSIS installer & portable `.exe`** (outputs to `release/`):
  ```bash
  npm run dist
  ```

### Android (Capacitor)
- **Build and package debug APK** (outputs to `release/Aria.apk`):
  ```bash
  npm run build:apk
  ```
- **Open in Android Studio**:
  ```bash
  npm run open:android
  ```

---

## Verification & Tests

- **TypeScript type check**:
  ```bash
  npm run lint
  ```
- **Firestore account-isolation & sign-out checks**:
  ```bash
  npm run check:isolation
  ```
- **Electron window & OAuth policy checks**:
  ```bash
  npm run test:desktop
  ```

---

## Security

- **Per-Account Isolation**: `firestore.rules` restricts all `/users/{userId}` documents and subcollections (`history`, `memories`, `files`, `devices`, `commands`) strictly to the authenticated owner (`request.auth.uid == userId`).
- **Localhost System Control**: `/api/system/*` endpoints in `server.ts` are restricted to loopback and local private-subnet requests by default.
- **Secret Protection**: API keys are stored locally per user or in `.env` (gitignored) and scrubbed from agent logs, memory, and deliberation ledgers.
