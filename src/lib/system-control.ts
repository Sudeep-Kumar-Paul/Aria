import { registerPlugin } from "@capacitor/core";
import { isAndroid } from "./platform";
import { getServerUrl } from "./credentials";

export interface AriaSystemControlPluginInterface {
  setVolume(options: { stream?: string; levelPercent?: number; showUI?: boolean }): Promise<any>;
  adjustVolume(options: { stream?: string; direction?: string; showUI?: boolean }): Promise<any>;
  setMute(options: { mute?: boolean; stream?: string }): Promise<any>;
  getVolume(options?: { stream?: string }): Promise<any>;
  checkCallStatus(): Promise<any>;
  answerCall(): Promise<any>;
  endCall(): Promise<any>;
  requestCallPermissions(): Promise<any>;
  setSpeakerphone(options: { enabled: boolean }): Promise<any>;
  setRingerMode(options: { mode: string }): Promise<any>;
  setFlashlight(options: { enabled: boolean }): Promise<any>;
  getDeviceInfo(): Promise<any>;
}

export const AriaSystemControl = registerPlugin<AriaSystemControlPluginInterface>("AriaSystemControl");

export async function requestPhonePermissions(): Promise<any> {
  if (isAndroid()) {
    try {
      return await AriaSystemControl.requestCallPermissions();
    } catch {
      /* ignore */
    }
  }
}

export async function setSpeakerphone(enabled: boolean): Promise<any> {
  if (isAndroid()) {
    try {
      return await AriaSystemControl.setSpeakerphone({ enabled });
    } catch {
      /* ignore */
    }
  }
}

export async function adjustSystemVolume(options: {
  action: "set" | "up" | "down" | "mute" | "unmute";
  levelPercent?: number;
  stream?: string;
  step?: number;
}): Promise<any> {
  if (isAndroid()) {
    try {
      if (options.action === "set") {
        return await AriaSystemControl.setVolume({
          stream: options.stream || "media",
          levelPercent: options.levelPercent ?? 50,
          showUI: true,
        });
      }
      if (options.action === "up" || options.action === "down") {
        return await AriaSystemControl.adjustVolume({
          stream: options.stream || "media",
          direction: options.action,
          showUI: true,
        });
      }
      if (options.action === "mute" || options.action === "unmute") {
        return await AriaSystemControl.setMute({
          mute: options.action === "mute",
          stream: options.stream || "media",
        });
      }
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  // Windows Desktop PC
  const base = getServerUrl();
  const url = `${base || ""}/api/system/control`;
  let backendAction = "volume_set";
  if (options.action === "up") backendAction = "volume_up";
  else if (options.action === "down") backendAction = "volume_down";
  else if (options.action === "mute") backendAction = "mute";
  else if (options.action === "unmute") backendAction = "unmute";

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: backendAction,
      value: options.levelPercent,
      step: options.step || 10,
    }),
  });
  return await res.json();
}

export async function controlSystemMedia(options: {
  action: "play_pause" | "next" | "prev" | "stop";
}): Promise<any> {
  const base = getServerUrl();
  const url = `${base || ""}/api/system/control`;
  const actionMap: Record<string, string> = {
    play_pause: "media_play_pause",
    next: "media_next",
    prev: "media_prev",
    stop: "media_stop",
  };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: actionMap[options.action] || "media_play_pause" }),
  });
  return await res.json();
}

export async function managePhoneCall(options: {
  action: "check" | "answer" | "reject" | "screen";
}): Promise<any> {
  if (!isAndroid()) {
    return {
      success: false,
      error: "Phone call management is only available on your Android device.",
    };
  }

  try {
    if (options.action === "check" || options.action === "screen") {
      return await AriaSystemControl.checkCallStatus();
    }
    if (options.action === "answer") {
      return await AriaSystemControl.answerCall();
    }
    if (options.action === "reject") {
      return await AriaSystemControl.endCall();
    }
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function controlDeviceState(options: {
  action:
    | "flashlight_on"
    | "flashlight_off"
    | "lock_pc"
    | "sleep_pc"
    | "set_brightness"
    | "get_battery_status"
    | "set_ringer_mode";
  value?: any;
}): Promise<any> {
  if (options.action === "flashlight_on" || options.action === "flashlight_off") {
    if (isAndroid()) {
      try {
        return await AriaSystemControl.setFlashlight({
          enabled: options.action === "flashlight_on",
        });
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }
    return { success: false, error: "Flashlight is only available on mobile." };
  }

  if (options.action === "set_ringer_mode") {
    if (isAndroid()) {
      try {
        return await AriaSystemControl.setRingerMode({
          mode: String(options.value || "normal"),
        });
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }
    return { success: false, error: "Ringer mode is only available on Android." };
  }

  if (options.action === "get_battery_status") {
    if (isAndroid()) {
      try {
        return await AriaSystemControl.getDeviceInfo();
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }
  }

  // Windows actions: lock_pc, sleep_pc, set_brightness, battery_status
  const base = getServerUrl();
  const url = `${base || ""}/api/system/control`;
  let backendAction: string = options.action;
  if (options.action === "lock_pc") backendAction = "lock_screen";
  if (options.action === "sleep_pc") backendAction = "sleep";
  if (options.action === "get_battery_status") backendAction = "battery_status";

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: backendAction, value: options.value }),
  });
  return await res.json();
}
