/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { WorkingMemoryState } from "../types";

interface Timestamped<T> {
  data: T;
  timestamp: number;
}

/**
 * Working memory for current session context.
 */
export class WorkingMemory {
  private conversation: Timestamped<{ role: "user" | "aria"; text: string; timestamp: number }>[] = [];
  private toolCalls: Timestamped<{ tool: string; args: Record<string, unknown>; result: unknown; timestamp: number }>[] = [];
  private screenState: Timestamped<string> | null = null;
  private currentTaskId?: string;
  private currentPlanId?: string;
  private ttlMs: number;

  constructor(ttlMs = 30 * 60 * 1000) {
    this.ttlMs = ttlMs;
  }

  addConversation(role: "user" | "aria", text: string): void {
    const timestamp = Date.now();
    this.conversation.push({
      data: { role, text, timestamp },
      timestamp,
    });
    if (this.conversation.length > 50) {
      this.conversation.shift();
    }
  }

  addToolCall(tool: string, args: Record<string, unknown>, result: unknown): void {
    const timestamp = Date.now();
    this.toolCalls.push({
      data: { tool, args, result, timestamp },
      timestamp,
    });
    if (this.toolCalls.length > 30) {
      this.toolCalls.shift();
    }
  }

  setScreenState(description: string): void {
    this.screenState = {
      data: description,
      timestamp: Date.now(),
    };
  }

  setCurrentTask(taskId?: string): void {
    this.currentTaskId = taskId;
  }

  setCurrentPlan(planId?: string): void {
    this.currentPlanId = planId;
  }

  getState(): WorkingMemoryState {
    this.prune();
    return {
      conversationContext: this.conversation.map((e) => e.data),
      recentToolCalls: this.toolCalls.map((e) => e.data),
      currentScreenState: this.screenState ? this.screenState.data : undefined,
      currentTaskId: this.currentTaskId,
      currentPlanId: this.currentPlanId,
    };
  }

  getRecentContext(limit = 10): Array<{ type: "conversation" | "tool"; data: unknown; timestamp: number }> {
    this.prune();
    const all = [
      ...this.conversation.map((e) => ({ type: "conversation" as const, data: e.data, timestamp: e.timestamp })),
      ...this.toolCalls.map((e) => ({ type: "tool" as const, data: e.data, timestamp: e.timestamp })),
    ].sort((a, b) => b.timestamp - a.timestamp);
    return all.slice(0, limit);
  }

  clear(): void {
    this.conversation = [];
    this.toolCalls = [];
    this.screenState = null;
    this.currentTaskId = undefined;
    this.currentPlanId = undefined;
  }

  prune(): void {
    const now = Date.now();
    const cutoff = now - this.ttlMs;

    this.conversation = this.conversation.filter((e) => e.timestamp >= cutoff);
    this.toolCalls = this.toolCalls.filter((e) => e.timestamp >= cutoff);
    if (this.screenState && this.screenState.timestamp < cutoff) {
      this.screenState = null;
    }
  }
}
