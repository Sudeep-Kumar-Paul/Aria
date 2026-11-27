/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { eventBus } from "./event-bus";
import { getServerUrl } from "../credentials";
import { isAndroid } from "../platform";

export interface ActiveWindowInfo {
  app: string;
  title: string;
}

/**
 * Perception layer for screen diffs and environment awareness.
 */
export class PerceptionEngine {
  private lastScreenHash: string | null = null;
  private lastActiveWindow: ActiveWindowInfo | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  /**
   * Checks if the screen has changed.
   */
  public async checkScreenChanged(): Promise<boolean> {
    if (isAndroid()) return false;
    
    try {
      const url = `${getServerUrl()}/api/system/screen-diff`;
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (!response.ok) return false;
      const data = await response.json();
      
      const changed = data.hash !== this.lastScreenHash;
      if (changed && data.hash) {
        this.lastScreenHash = data.hash;
        eventBus.emit("SCREEN_CHANGED", { hash: data.hash }, "perception");
      }
      return changed;
    } catch {
      return false;
    }
  }

  /**
   * Gets the active window information.
   */
  public async getActiveWindow(): Promise<ActiveWindowInfo | null> {
    if (isAndroid()) return null;
    
    try {
      const url = `${getServerUrl()}/api/system/active-window`;
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (!response.ok) return null;
      const data = await response.json();
      
      const changed =
        !this.lastActiveWindow || 
        this.lastActiveWindow.app !== data.app || 
        this.lastActiveWindow.title !== data.title;
      
      if (changed && (data.app || data.title)) {
        this.lastActiveWindow = data;
        eventBus.emit("ACTIVE_WINDOW_CHANGED", data, "perception");
      }
      
      return data;
    } catch {
      return null;
    }
  }

  /**
   * Starts polling for screen changes and active window.
   */
  public startPeriodicCheck(intervalMs: number): void {
    if (isAndroid()) return;
    
    this.stopPeriodicCheck();
    this.intervalId = setInterval(async () => {
      await this.checkScreenChanged();
      await this.getActiveWindow();
    }, intervalMs);
  }

  /**
   * Stops polling.
   */
  public stopPeriodicCheck(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  public getLastScreenHash(): string | null {
    return this.lastScreenHash;
  }

  public getLastActiveWindow(): ActiveWindowInfo | null {
    return this.lastActiveWindow;
  }

  public destroy(): void {
    this.stopPeriodicCheck();
  }
}

export const perceptionEngine = new PerceptionEngine();
