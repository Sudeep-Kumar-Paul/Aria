/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { MonitorRule } from "./types";
import { eventBus } from "./event-bus";
import { saveRecord, getAllRecords, deleteRecord, getRecord } from "./state";
import { getServerUrl } from "../credentials";
import { isAndroid } from "../platform";

function monitorId(): string {
  return `mon_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Monitoring Engine for ARIA.
 * 
 * Manages persistent monitoring rules (processes, files, screens, URLs, shell checks).
 * Evaluates conditions and triggers notifications or autonomous tasks when conditions change.
 */
export class MonitorEngine {
  private timer: ReturnType<typeof setInterval> | null = null;
  private isChecking = false;
  private checkIntervalMs = 15_000;

  constructor() {
    this.start();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.evaluateAll(), this.checkIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Create a new persistent monitoring rule.
   */
  async addRule(rule: Omit<MonitorRule, "id" | "createdAt" | "active">): Promise<MonitorRule> {
    const newRule: MonitorRule = {
      ...rule,
      id: monitorId(),
      createdAt: Date.now(),
      active: true,
    };

    await saveRecord("monitors", newRule);
    return newRule;
  }

  async getRules(): Promise<MonitorRule[]> {
    const list = await getAllRecords<MonitorRule>("monitors");
    return list;
  }

  async getActiveRules(): Promise<MonitorRule[]> {
    const list = await this.getRules();
    return list.filter((r) => r.active && (!r.expiresAt || r.expiresAt > Date.now()));
  }

  async removeRule(id: string): Promise<void> {
    await deleteRecord("monitors", id);
  }

  async toggleRule(id: string, active: boolean): Promise<void> {
    const rule = await getRecord<MonitorRule>("monitors", id);
    if (rule) {
      rule.active = active;
      await saveRecord("monitors", rule);
    }
  }

  /**
   * Evaluate all active monitoring rules against system status.
   */
  async evaluateAll(): Promise<void> {
    if (this.isChecking) return;
    this.isChecking = true;

    try {
      const activeRules = await this.getActiveRules();
      for (const rule of activeRules) {
        await this.checkRule(rule);
      }
    } catch (err) {
      console.warn("[MonitorEngine] Error checking monitoring rules:", err);
    } finally {
      this.isChecking = false;
    }
  }

  private async checkRule(rule: MonitorRule): Promise<void> {
    try {
      let conditionMet = false;
      let currentState = "";

      if (rule.target === "process" && !isAndroid()) {
        const base = getServerUrl();
        const cmd = `tasklist /FI "IMAGENAME eq ${rule.targetValue}" /NH`;
        const res = await fetch(`${base}/api/system/shell`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ command: cmd }),
          signal: AbortSignal.timeout(4000),
        });
        const data = await res.json().catch(() => ({}));
        const exists = Boolean(data?.stdout && data.stdout.toLowerCase().includes(rule.targetValue.toLowerCase()));
        currentState = exists ? "running" : "stopped";

        if (rule.condition === "exists") conditionMet = exists;
        else if (rule.condition === "not_exists") conditionMet = !exists;
        else if (rule.condition === "changed") conditionMet = rule.lastState !== undefined && rule.lastState !== currentState;

      } else if (rule.target === "file" && !isAndroid()) {
        const base = getServerUrl();
        const res = await fetch(`${base}/api/system/files/read`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: rule.targetValue }),
          signal: AbortSignal.timeout(4000),
        });
        const data = await res.json().catch(() => ({}));
        const exists = Boolean(data?.success);
        currentState = exists ? "present" : "missing";

        if (rule.condition === "exists") conditionMet = exists;
        else if (rule.condition === "not_exists") conditionMet = !exists;
      }

      // Record check
      rule.lastCheckAt = Date.now();
      const stateChanged = rule.lastState !== currentState;
      rule.lastState = currentState;
      await saveRecord("monitors", rule);

      if (conditionMet) {
        eventBus.emit("MONITOR_TRIGGERED", {
          ruleId: rule.id,
          name: rule.name,
          target: rule.target,
          action: rule.action,
          payload: rule.actionPayload,
          state: currentState,
        }, "monitor");
      }
    } catch (err) {
      // Swallowed to prevent loop crashes
    }
  }
}

export const monitorEngine = new MonitorEngine();
