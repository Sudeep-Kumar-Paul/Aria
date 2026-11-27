/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Capacitor } from "@capacitor/core";

export type AriaPlatform = "windows" | "android" | "web";

/**
 * Returns true if the application is running inside Android (via Capacitor native container).
 */
export function isAndroid(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Capacitor.getPlatform() === "android" || /android/i.test(navigator.userAgent);
  } catch {
    return /android/i.test(navigator.userAgent);
  }
}

/**
 * Returns true if running as Windows desktop application via Electron.
 */
export function isWindowsDesktop(): boolean {
  if (typeof window !== "undefined") {
    return Boolean((window as any).aria?.isDesktop);
  }
  // Safe environment check for Node / Electron processes on Windows
  if (typeof process !== "undefined" && process.platform === "win32") {
    return true;
  }
  return false;
}

/**
 * Returns the current platform environment.
 */
export function getPlatform(): AriaPlatform {
  if (isAndroid()) return "android";
  if (isWindowsDesktop()) return "windows";
  return "web";
}

/**
 * Returns true if gesture controls (hand tracking camera) are supported on this platform.
 * Strictly disabled on Android per system policy.
 */
export function isGestureSupported(): boolean {
  return !isAndroid();
}
