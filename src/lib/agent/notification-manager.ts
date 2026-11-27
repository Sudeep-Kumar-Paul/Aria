/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { NotificationPriority, type AgentNotification } from "./types";
import { sendNotification } from "../notifications";
import { loadAgentConfig } from "./config";
import { contextEngine } from "./context-engine";
import { eventBus } from "./event-bus";

function notifId(): string {
  return `notif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Intelligent notification manager.
 * 
 * Manages notification delivery, debouncing identical alerts, and respecting
 * the user's current activity state (focus/busy/away).
 */
export class NotificationManager {
  private history: AgentNotification[] = [];
  private maxHistory = 50;
  private recentHashes = new Set<string>();

  /**
   * Post an intelligent notification.
   */
  async notify(options: {
    title: string;
    body: string;
    priority?: NotificationPriority;
    source?: string;
  }): Promise<boolean> {
    const priority = options.priority ?? NotificationPriority.NORMAL;
    const source = options.source ?? "agent";

    // Deduplication hash (title + body)
    const hash = `${options.title}::${options.body}`;
    if (this.recentHashes.has(hash)) {
      console.log(`[NotificationManager] Suppressed duplicate notification: "${options.title}"`);
      return false;
    }

    // Rate-limit hash for 30 seconds
    this.recentHashes.add(hash);
    setTimeout(() => this.recentHashes.delete(hash), 30_000);

    const config = loadAgentConfig();
    const context = contextEngine.getContext();

    // Check policy filtering
    if (config.notificationPolicy === "silent") {
      this.recordNotification(options.title, options.body, priority, source, false, true, "Policy is silent");
      return false;
    }
    if (config.notificationPolicy === "urgent_only" && priority < NotificationPriority.URGENT) {
      this.recordNotification(options.title, options.body, priority, source, false, true, "Policy is urgent_only");
      return false;
    }
    if (config.notificationPolicy === "important_only" && priority < NotificationPriority.IMPORTANT) {
      this.recordNotification(options.title, options.body, priority, source, false, true, "Policy is important_only");
      return false;
    }

    // Context / Activity based suppression
    if (context.userActivity === "focused" && priority < NotificationPriority.IMPORTANT) {
      console.log(`[NotificationManager] Suppressed notification during user focused work: "${options.title}"`);
      this.recordNotification(options.title, options.body, priority, source, false, true, "User is focused");
      return false;
    }

    // Deliver via existing notification infrastructure
    const success = await sendNotification({
      title: options.title,
      body: options.body,
    });

    this.recordNotification(options.title, options.body, priority, source, success, false);

    eventBus.emit("NOTIFICATION_SENT", {
      title: options.title,
      body: options.body,
      priority,
      source,
    }, "notification-manager");

    return success;
  }

  private recordNotification(
    title: string,
    body: string,
    priority: NotificationPriority,
    source: string,
    delivered: boolean,
    suppressed: boolean,
    suppressReason?: string
  ) {
    const item: AgentNotification = {
      id: notifId(),
      title,
      body,
      priority,
      source,
      delivered,
      suppressed,
      suppressReason,
      createdAt: Date.now(),
      deliveredAt: delivered ? Date.now() : undefined,
    };

    this.history.unshift(item);
    if (this.history.length > this.maxHistory) {
      this.history.length = this.maxHistory;
    }
  }

  getHistory(): AgentNotification[] {
    return [...this.history];
  }
}

export const notificationManager = new NotificationManager();
