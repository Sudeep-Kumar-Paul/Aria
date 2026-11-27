/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { LocalNotifications } from "@capacitor/local-notifications";
import { isAndroid } from "./platform";

export interface AriaNotificationOptions {
  id?: number;
  title: string;
  body: string;
  scheduleAt?: Date;
}

let notificationPermissionGranted = false;

/**
 * Request notification permissions from the OS.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (isAndroid()) {
    try {
      const status = await LocalNotifications.requestPermissions();
      notificationPermissionGranted = status.display === "granted";
      return notificationPermissionGranted;
    } catch (e) {
      console.warn("Failed to request Android notification permissions:", e);
      return false;
    }
  }

  if (typeof window !== "undefined" && "Notification" in window) {
    try {
      const permission = await Notification.requestPermission();
      notificationPermissionGranted = permission === "granted";
      return notificationPermissionGranted;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Send an immediate or scheduled notification.
 */
export async function sendNotification(options: AriaNotificationOptions): Promise<boolean> {
  const { id = Math.floor(Math.random() * 100000), title, body, scheduleAt } = options;

  if (isAndroid()) {
    try {
      if (!notificationPermissionGranted) {
        await requestNotificationPermission();
      }

      await LocalNotifications.schedule({
        notifications: [
          {
            id,
            title,
            body,
            schedule: scheduleAt ? { at: scheduleAt } : undefined,
            sound: undefined,
            smallIcon: "res://drawable/ic_stat_name",
            actionTypeId: "",
            extra: null,
          },
        ],
      });
      return true;
    } catch (e) {
      console.error("Android notification error:", e);
      return false;
    }
  }

  // Desktop / Web notification fallback
  if (typeof window !== "undefined" && "Notification" in window) {
    try {
      if (Notification.permission === "granted") {
        new Notification(title, { body });
        return true;
      } else if (Notification.permission !== "denied") {
        const perm = await Notification.requestPermission();
        if (perm === "granted") {
          new Notification(title, { body });
          return true;
        }
      }
    } catch (e) {
      console.error("Desktop notification error:", e);
    }
  }

  return false;
}
