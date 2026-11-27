/**
 * Preload script.
 *
 * Intentionally almost empty. Aria's renderer is the same code that runs in a
 * browser tab: it reaches the filesystem, the shell and the screen by calling
 * the local HTTP API, not through Electron. So there is no bridge to build, and
 * every function exposed here would be a new way for renderer code to reach the
 * main process.
 *
 * The one thing worth surfacing is a marker the app can use to tell it is
 * running as the desktop build — handy for error messages that would otherwise
 * tell a desktop user to go and restart a terminal.
 */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aria", {
  isDesktop: true,
  version: process.env.ARIA_VERSION || null,
  captureScreen: () => ipcRenderer.invoke("capture-screen"),
});
