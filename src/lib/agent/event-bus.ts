/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AgentEvent, AgentEventType, AgentEventListener } from "./types";
import { loadAgentConfig } from "./config";

// ─── Event Bus ──────────────────────────────────────────────────────────────

/**
 * Central publish/subscribe event bus for the ARIA agent system.
 *
 * All agent subsystems communicate through this bus. Events are typed and
 * carry arbitrary payloads. The bus maintains a bounded history buffer for
 * retrospective queries.
 *
 * This is a singleton — import and use directly.
 */
class AgentEventBus {
  private listeners = new Map<string, Set<AgentEventListener>>();
  private history: AgentEvent[] = [];
  private maxHistory: number;
  private paused = false;

  constructor() {
    this.maxHistory = loadAgentConfig().eventHistorySize;
  }

  // ── Subscribe ───────────────────────────────────────────────────────────

  /**
   * Subscribe to events of a specific type.
   *
   * @param type    The event type to listen for, or `"*"` for all events.
   * @param listener Callback invoked with the event.
   * @returns An unsubscribe function.
   */
  on(type: AgentEventType | "*", listener: AgentEventListener): () => void {
    const key = type as string;
    if (!this.listeners.has(key)) {
      this.listeners.set(key, new Set());
    }
    this.listeners.get(key)!.add(listener);

    return () => {
      this.listeners.get(key)?.delete(listener);
      if (this.listeners.get(key)?.size === 0) {
        this.listeners.delete(key);
      }
    };
  }

  /**
   * Subscribe to an event type, auto-unsubscribing after the first match.
   */
  once(type: AgentEventType, listener: AgentEventListener): () => void {
    const unsub = this.on(type, (event) => {
      unsub();
      listener(event);
    });
    return unsub;
  }

  // ── Publish ─────────────────────────────────────────────────────────────

  /**
   * Emit an event to all listeners.
   *
   * Events are delivered synchronously to typed listeners first, then to
   * wildcard (`*`) listeners. If the bus is paused, events are still
   * recorded in history but listeners are not invoked.
   */
  emit(type: AgentEventType, data: Record<string, unknown> = {}, source = "agent"): AgentEvent {
    const event: AgentEvent = {
      type,
      timestamp: Date.now(),
      data,
      source,
    };

    // Always record in history
    this.history.push(event);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    if (this.paused) return event;

    // Deliver to typed listeners
    const typed = this.listeners.get(type as string);
    if (typed) {
      for (const fn of typed) {
        try {
          fn(event);
        } catch (err) {
          console.error(`[EventBus] Listener error for ${type}:`, err);
        }
      }
    }

    // Deliver to wildcard listeners
    const wild = this.listeners.get("*");
    if (wild) {
      for (const fn of wild) {
        try {
          fn(event);
        } catch (err) {
          console.error(`[EventBus] Wildcard listener error:`, err);
        }
      }
    }

    return event;
  }

  // ── History ─────────────────────────────────────────────────────────────

  /**
   * Get recent events, optionally filtered by type.
   *
   * @param type    Optional event type filter.
   * @param limit   Maximum events to return (default 50).
   */
  getHistory(type?: AgentEventType, limit = 50): AgentEvent[] {
    let result = type
      ? this.history.filter((e) => e.type === type)
      : [...this.history];
    return result.slice(-limit);
  }

  /**
   * Get the most recent event of a given type, or undefined.
   */
  getLastEvent(type: AgentEventType): AgentEvent | undefined {
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].type === type) return this.history[i];
    }
    return undefined;
  }

  /**
   * Get events since a specific timestamp.
   */
  getEventsSince(since: number, type?: AgentEventType): AgentEvent[] {
    return this.history.filter(
      (e) => e.timestamp >= since && (!type || e.type === type)
    );
  }

  /**
   * Clear the event history.
   */
  clearHistory(): void {
    this.history = [];
  }

  // ── Control ─────────────────────────────────────────────────────────────

  /**
   * Pause event delivery. Events are still recorded in history.
   */
  pause(): void {
    this.paused = true;
  }

  /**
   * Resume event delivery.
   */
  resume(): void {
    this.paused = false;
  }

  /**
   * Whether the bus is currently paused.
   */
  get isPaused(): boolean {
    return this.paused;
  }

  /**
   * Remove all listeners and clear history.
   */
  destroy(): void {
    this.listeners.clear();
    this.history = [];
    this.paused = false;
  }

  /**
   * Update the max history size (e.g. after config change).
   */
  setMaxHistory(size: number): void {
    this.maxHistory = size;
    while (this.history.length > this.maxHistory) {
      this.history.shift();
    }
  }

  /**
   * Get the count of registered listeners.
   */
  get listenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) {
      count += set.size;
    }
    return count;
  }
}

// ─── Singleton ──────────────────────────────────────────────────────────────

/** The global agent event bus. Import this wherever events are needed. */
export const eventBus = new AgentEventBus();

export { AgentEventBus };
