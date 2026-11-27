/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { UserActivity } from "./types";
import { eventBus } from "./event-bus";

export interface ActivityDetectorOptions {
  activeThresholdMs?: number;
  focusedThresholdMs?: number;
  busyThresholdMs?: number;
  idleThresholdMs?: number;
}

/**
 * Detects and estimates the user's activity level based on input events.
 */
export class ActivityDetector {
  private lastInputMs: number = Date.now();
  private currentState: UserActivity = UserActivity.ACTIVE;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private listeners: Set<(state: UserActivity) => void> = new Set();

  private activeThresholdMs: number;
  private focusedThresholdMs: number;
  private busyThresholdMs: number;
  private idleThresholdMs: number;

  constructor(options: ActivityDetectorOptions = {}) {
    this.activeThresholdMs = options.activeThresholdMs || 10_000;
    this.focusedThresholdMs = options.focusedThresholdMs || 60_000;
    this.busyThresholdMs = options.busyThresholdMs || 300_000;
    this.idleThresholdMs = options.idleThresholdMs || 900_000;

    this.startChecking();
  }

  public reportInput(): void {
    this.lastInputMs = Date.now();
    this.evaluateState();
  }

  public reportSpeech(): void {
    this.reportInput();
  }

  public getActivity(): UserActivity {
    return this.currentState;
  }

  public getIdleDurationMs(): number {
    return Date.now() - this.lastInputMs;
  }

  public onActivityChange(callback: (state: UserActivity) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  public destroy(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.listeners.clear();
  }

  private startChecking(): void {
    this.intervalId = setInterval(() => {
      this.evaluateState();
    }, 5000);
  }

  private evaluateState(): void {
    const idleMs = this.getIdleDurationMs();
    let newState: UserActivity;

    if (idleMs < this.activeThresholdMs) {
      newState = UserActivity.ACTIVE;
    } else if (idleMs < this.focusedThresholdMs) {
      newState = UserActivity.FOCUSED;
    } else if (idleMs < this.busyThresholdMs) {
      newState = UserActivity.BUSY;
    } else if (idleMs < this.idleThresholdMs) {
      newState = UserActivity.IDLE;
    } else {
      newState = UserActivity.AWAY;
    }

    if (newState !== this.currentState) {
      this.currentState = newState;
      for (const cb of this.listeners) {
        try {
          cb(newState);
        } catch (e) {
          console.error("[ActivityDetector] Listener error:", e);
        }
      }

      if (newState === UserActivity.ACTIVE) {
        eventBus.emit("USER_ACTIVE", { state: newState }, "activity-detector");
      } else if (newState === UserActivity.IDLE) {
        eventBus.emit("USER_IDLE", { state: newState }, "activity-detector");
      } else if (newState === UserActivity.AWAY) {
        eventBus.emit("USER_AWAY", { state: newState }, "activity-detector");
      }
    }
  }
}

export const activityDetector = new ActivityDetector();
