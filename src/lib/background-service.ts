/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Bridge between the Capacitor WebView and the native AriaBackgroundPlugin.
 *
 * On Android, the app must run a Foreground Service to keep the WebView,
 * microphone, and cloud connections alive when the user switches away.
 * This module wraps the native calls so the rest of the app can start/stop
 * background mode without touching platform specifics.
 */

import { isAndroid } from "./platform";
import { registerPlugin } from "@capacitor/core";

interface AriaBackgroundPlugin {
  startBackground(): Promise<{ success: boolean }>;
  stopBackground(): Promise<{ success: boolean }>;
  requestBatteryOptimization(): Promise<{ success: boolean }>;
}

const AriaBackground = registerPlugin<AriaBackgroundPlugin>("AriaBackground");

/**
 * Start the Android foreground service so Aria keeps running in the background.
 * No-op on non-Android platforms.
 */
export async function startBackgroundService(): Promise<boolean> {
  if (!isAndroid()) return false;
  try {
    const result = await AriaBackground.startBackground();
    console.log("[Aria] Background service started:", result);
    return result?.success ?? false;
  } catch (err) {
    console.warn("[Aria] Failed to start background service:", err);
    return false;
  }
}

/**
 * Stop the Android foreground service.
 * No-op on non-Android platforms.
 */
export async function stopBackgroundService(): Promise<boolean> {
  if (!isAndroid()) return false;
  try {
    const result = await AriaBackground.stopBackground();
    console.log("[Aria] Background service stopped:", result);
    return result?.success ?? false;
  } catch (err) {
    console.warn("[Aria] Failed to stop background service:", err);
    return false;
  }
}

/**
 * Request battery optimization exemption from the user.
 * Android throttles backgrounded apps aggressively unless whitelisted.
 * No-op on non-Android platforms.
 */
export async function requestBatteryOptimization(): Promise<boolean> {
  if (!isAndroid()) return false;
  try {
    const result = await AriaBackground.requestBatteryOptimization();
    console.log("[Aria] Battery optimization exemption requested:", result);
    return result?.success ?? false;
  } catch (err) {
    console.warn("[Aria] Failed to request battery optimization:", err);
    return false;
  }
}
