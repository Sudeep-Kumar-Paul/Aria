/**
 * Electron main process for Aria.
 *
 * The job here is deliberately narrow: start the existing Express server, point
 * a window at it, and get out of the way. The renderer is the same app that
 * runs in the browser, loaded over http://localhost, so nothing about the UI or
 * the way it talks to the backend changes.
 *
 * CommonJS on purpose. package.json declares "type": "module", so this file
 * needs the .cjs extension to be treated as CommonJS — which is the least
 * surprising thing for an Electron entry point. The server is ESM and gets
 * pulled in with a dynamic import, which CommonJS is allowed to do.
 */

const { app, BrowserWindow, Menu, shell, session, dialog, ipcMain, desktopCapturer } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");
const { isAuthPopup, isAppUrl, browserLikeUserAgent } = require("./window-policy.cjs");

// Native screen capture via Electron's desktopCapturer (hardware accelerated, no AMSI/antivirus blocking)
const captureScreenNative = async () => {
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 1280, height: 720 },
  });
  if (!sources || sources.length === 0) {
    throw new Error("No display screen found.");
  }
  const thumbnail = sources[0].thumbnail;
  const jpegBuffer = thumbnail.toJPEG(75);
  return {
    success: true,
    data: jpegBuffer.toString("base64"),
    mimeType: "image/jpeg",
  };
};

ipcMain.handle("capture-screen", async () => {
  try {
    return await captureScreenNative();
  } catch (err) {
    console.error("Desktop capture error:", err);
    return { success: false, error: err && err.message ? err.message : "Failed to capture screen." };
  }
});

// Hook into global scope so Express server in the same process can use it too
globalThis.__ariaDesktopCapture = captureScreenNative;

/**
 * Why the window loads http://localhost and not file://.
 *
 * Two independent reasons, and both are hard requirements:
 *
 * 1. Google sign-in. Firebase's authorised-domain list includes `localhost` out
 *    of the box; a `file://` origin is not on it and cannot be added, so
 *    signInWithPopup would fail with auth/unauthorized-domain.
 * 2. The microphone. Chromium only exposes getUserMedia in a secure context.
 *    http://localhost counts as one; other http origins do not.
 *
 * It also means every relative `fetch("/api/…")` in the renderer keeps working
 * untouched, whichever port the OS hands us.
 */
const HOST = "localhost";

/** Kept at module scope so the quit handler can close it. */
let httpServer = null;
let mainWindow = null;

// Windows groups taskbar buttons and toast notifications by this id. Without it
// the app shows up as generic "electron.app.Electron".
app.setName("Aria");
if (process.platform === "win32") app.setAppUserModelId("com.aria.desktop");

/**
 * Make the browser look like a browser.
 *
 * Google blocks OAuth in anything it recognises as an embedded user agent. The
 * rewrite itself lives in window-policy.cjs, where it is unit-tested — getting
 * it wrong makes sign-in fail with `disallowed_useragent`, which is not obvious
 * from the symptom.
 */
function useBrowserLikeUserAgent() {
  app.userAgentFallback = browserLikeUserAgent(app.userAgentFallback, app.getName());
}

/**
 * The port has to be stable, and that is not a preference.
 *
 * Chromium keys localStorage, IndexedDB and cookies by *origin*, and the origin
 * includes the port. `http://localhost:41207` and `http://localhost:52001` are
 * two different storage buckets. So if the app took whatever free port the OS
 * offered, every launch would land on a new origin and arrive with empty
 * storage: Firebase's auth persistence lives in IndexedDB, so the user would
 * have to sign in again *every single time*, and the saved display name — keyed
 * `aria.name.<uid>` in localStorage — would be gone with it.
 *
 * Hence a fixed port. The alternates exist only for the case where something
 * else on the machine already holds the first one; a second Aria can't be the
 * culprit, because of the single-instance lock above. Falling back does reset
 * storage, which is why the list is tried in a fixed order rather than randomly.
 */
const PREFERRED_PORTS = [43117, 43118, 43119, 43120];

/**
 * Boot the Express server.
 *
 * ARIA_DESKTOP=1 is the flag that tells server.ts this is the packaged app:
 * serve the prebuilt assets, but keep /api/system/* registered, because a
 * desktop Aria is by definition running on the machine she is controlling. It
 * also stops the module from starting itself on import, so the port and the app
 * root can be chosen here.
 */
async function startBackend() {
  const appRoot = app.getAppPath();
  process.env.ARIA_DESKTOP = "1";

  const entry = path.join(appRoot, "dist-electron", "server.js");
  const { startServer } = await import(pathToFileURL(entry).href);

  const override = Number(process.env.ARIA_PORT) || null;
  const candidates = override ? [override] : PREFERRED_PORTS;

  let lastError = null;
  for (const candidate of candidates) {
    try {
      const { server, port } = await startServer({ port: candidate, appRoot });
      httpServer = server;
      if (port !== candidates[0]) {
        console.warn(
          `Port ${candidates[0]} was busy, so Aria is on ${port}. ` +
            "Because browser storage is per-origin, you may need to sign in again.",
        );
      }
      return port;
    } catch (err) {
      // Anything other than a busy port is a real failure and should surface.
      if (err && err.code !== "EADDRINUSE") throw err;
      lastError = err;
    }
  }

  throw new Error(
    `Could not bind any of ports ${candidates.join(", ")} — they are all in use. ` +
      `Set ARIA_PORT to choose another. (${lastError && lastError.message})`,
  );
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    title: "Aria",
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    // The orb sits on black. Painting the frame black before the first frame
    // arrives avoids a white flash on launch.
    backgroundColor: "#000000",
    show: false,
    autoHideMenuBar: true,
    icon: path.join(app.getAppPath(), "build", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      // The renderer is ordinary web code and gets no Node access. It already
      // reaches the filesystem and shell the same way it does in the browser —
      // by calling the local HTTP API — so handing it `require` would widen the
      // attack surface for no gain.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: false,
    },
  });

  // No application menu. The default one adds a File/Edit/View bar that the web
  // app doesn't have, and the brief was to leave the UI alone.
  Menu.setApplicationMenu(null);

  // Keep the devtools shortcuts, which the menu would normally provide.
  mainWindow.webContents.on("before-input-event", (_event, input) => {
    const combo = input.control || input.meta;
    if (input.key === "F12" || (combo && input.shift && input.key.toLowerCase() === "i")) {
      mainWindow.webContents.toggleDevTools();
    }
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank" || isAuthPopup(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          // The Google page needs no privileges of ours whatsoever.
          webPreferences: { nodeIntegration: false, contextIsolation: true },
        },
      };
    }
    if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  // Aria is a single-page app; nothing should ever navigate the main window off
  // localhost. If something tries, send it to the real browser instead of
  // letting the app frame become a web browser.
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url, HOST)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.on("page-title-updated", (event) => {
    event.preventDefault();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.loadURL(`http://${HOST}:${port}/`);
}

/**
 * Grant the microphone and camera, refuse everything else.
 *
 * Aria needs the mic to hear you and the camera for hand tracking. Chromium
 * would otherwise deny both silently in a packaged app, because there is no
 * permission prompt UI wired up by default. Notifications, geolocation, MIDI and
 * the rest are not things this app asks for, so a request for one means
 * something unexpected is happening and the answer is no.
 */
function applyPermissionPolicy() {
  const allowed = new Set(["media", "audioCapture", "videoCapture"]);

  session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) => {
    done(allowed.has(permission) && isAppUrl(details.requestingUrl || wc.getURL(), HOST));
  });

  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) =>
    allowed.has(permission) && isAppUrl(origin, HOST),
  );
}

// One Aria at a time. A second launch would start a second server and a second
// Live API session against the same account, so the existing window is raised
// instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    useBrowserLikeUserAgent();
    applyPermissionPolicy();

    try {
      const port = await startBackend();
      createWindow(port);
    } catch (err) {
      // A blank window with no explanation is the worst possible outcome here,
      // so say what happened. This is the only place a startup failure can
      // surface — there is no terminal attached to an installed app.
      dialog.showErrorBox(
        "Aria could not start",
        `The local server failed to start.\n\n${err && err.stack ? err.stack : String(err)}`,
      );
      app.quit();
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && httpServer) {
      const addr = httpServer.address();
      createWindow(typeof addr === "object" && addr ? addr.port : 3000);
    }
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  app.on("before-quit", () => {
    // Let go of the port. Without this a relaunch can race against the old
    // listener still holding it.
    if (httpServer) {
      httpServer.close();
      httpServer = null;
    }
  });
}
