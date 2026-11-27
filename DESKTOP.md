# Building Vaishu as a Windows application

The desktop build is the same app. Not a rewrite, not a webview wrapper around a
hosted site — the identical React bundle and the identical Express server, with
an Electron window pointed at them. Nothing in the UI changed, and every
capability under `/api/system/*` (opening apps, finding files, screenshots,
YouTube, shell) works exactly as it does under `npm run dev`.

## Build it

```bash
npm install          # first time, or after pulling
npm run dist
```

That produces both artifacts in `release/`:

| File | What it is |
| --- | --- |
| `Vaishu-Setup-1.0.0.exe` | Installer. Start Menu entry, desktop shortcut, uninstaller. Per-user, so no admin prompt, and you can choose the install folder. |
| `Vaishu-1.0.0-portable.exe` | Single file. Copy it anywhere and double-click. Installs nothing. |

To try it without packaging — much faster while iterating:

```bash
npm run desktop
```

Other scripts: `npm run build:server` compiles `server.ts` to
`dist-electron/`, `npm run dist:dir` produces an unpacked folder instead of
installers, `npm run clean` removes `dist`, `dist-electron` and `release`.

## Things that are load-bearing

### The window loads `http://localhost`, not `file://`

Two independent reasons, both hard requirements. Firebase's authorised-domain
list includes `localhost` out of the box; a `file://` origin isn't on it and
can't be added, so Google sign-in would fail with `auth/unauthorized-domain`.
And Chromium only exposes `getUserMedia` in a secure context — `http://localhost`
counts as one, so the microphone and the hand-tracking camera keep working.

A side benefit: every relative `fetch("/api/…")` in the renderer is untouched.

### The port is fixed at 43117

Chromium keys localStorage, IndexedDB and cookies by **origin**, and the origin
includes the port. `http://localhost:41207` and `http://localhost:52001` are two
different storage buckets. Let the OS pick a free port and every launch lands on
a fresh origin with empty storage — Firebase keeps its auth persistence in
IndexedDB, so you would sign in again *every single time*, and the saved display
name (`vaishu.name.<uid>` in localStorage) would vanish with it.

So the port is fixed, with `43118–43120` as fallbacks for the case where
something else on the machine already holds the first one. Falling back does
reset storage, which is why they're tried in a fixed order rather than randomly,
and why the console says so when it happens. `ARIA_PORT=50000` overrides.

### `ARIA_DESKTOP=1` is not the same as `NODE_ENV=production`

`server.ts` used to decide two unrelated things off one flag: whether to serve
the prebuilt `dist` instead of the Vite dev server, *and* whether to register
`/api/system/*` at all. Those needed to come apart. A packaged Vaishu serves built
assets — but she is by definition running on the machine she controls, so system
control stays on. Packaging against the old flag would have shipped a Vaishu that
looked perfect and could not open an app, find a file, or see the screen.

The flags now are `SERVE_BUILT_ASSETS` (desktop **or** deployed web) and
`ENABLE_SYSTEM_CONTROL` (off **only** for deployed web).

### The user agent has to not look embedded

Google refuses OAuth in anything it identifies as an embedded browser, and
Electron's default UA ends `Vaishu/1.0.0 Chrome/… Electron/33.2.0`. Both the
`Electron/` and app-name tokens are stripped at startup, leaving an ordinary
Chrome string. Miss this and sign-in fails with `disallowed_useragent`, which
tells you nothing about the cause.

### Sign-in needs a real popup

`signInWithPopup` hands the flow to Google and waits for a `postMessage` back
through `window.opener`. Denying the popup breaks sign-in outright; opening it in
the system browser breaks it more subtly, because the opener relationship is lost
and the reply has nowhere to land. So Google and Firebase auth hosts are allowed
to open a window inside the app; everything else goes to the real browser via
`shell.openExternal`.

The allowlist matches on `hostname`, not substring. `url.includes("accounts.google.com")`
would cheerfully accept `https://accounts.google.com.evil.tld/`.

### The server binds `127.0.0.1`

It used to bind `0.0.0.0`. `/api/system/*` was already gated to loopback, but
`/api/vaishu/key` and `/api/vaishu/token` were not — so on any shared network,
anyone who could reach the port could mint tokens against the signed-in user's
Gemini quota. Set `ARIA_BIND_HOST` if you deliberately want otherwise.

## Tests

```bash
npm run test:desktop      # window/permission policy — no Electron needed
npm run check:isolation   # per-account memory isolation
npm run lint              # tsc --noEmit
```

`test:desktop` covers the popup allowlist against lookalike domains, `?next=`
smuggling, protocol downgrades and `file://`/`javascript:` URLs, plus the UA
rewrite including a regex-injection case. The functions live in
`electron/window-policy.cjs` specifically so they can be tested without a
display or a GPU.

## Still to do outside the build

`firestore.rules` has to be deployed or Firestore comes back
permission-denied — see README_LOCAL.md. And any Gemini key that was ever built
into `dist/` should be treated as burned and replaced.
