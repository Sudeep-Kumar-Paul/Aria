/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { CurrentContext, AgentEvent } from "./types";
import { eventBus } from "./event-bus";
import { ActivityDetector, activityDetector as defaultActivityDetector } from "./activity-detector";
import { PerceptionEngine, perceptionEngine as defaultPerception } from "./perception";
import { MemoryManager, memoryManager as defaultMemory } from "./memory";
import { loadAgentConfig } from "./config";
import { getPlatform } from "../platform";

/**
 * Maintains structured CurrentContext.
 */
export class ContextEngine {
  private activityDetector: ActivityDetector;
  private perception: PerceptionEngine;
  private memory: MemoryManager;
  
  private currentGoal?: string;
  private currentTaskId?: string;
  private sessionConnected: boolean = false;
  private currentContext: CurrentContext;
  private unsubscribes: Array<() => void> = [];

  constructor(
    activityDetector: ActivityDetector = defaultActivityDetector,
    perception: PerceptionEngine = defaultPerception,
    memory: MemoryManager = defaultMemory
  ) {
    this.activityDetector = activityDetector;
    this.perception = perception;
    this.memory = memory;

    this.currentContext = {
      timestamp: Date.now(),
      platform: getPlatform(),
      userActivity: this.activityDetector.getActivity(),
      relevantMemories: [],
      recentEvents: [],
      sessionConnected: false,
      autonomyLevel: loadAgentConfig().autonomyLevel,
      confidence: 1.0,
    };

    // Listen to wildcard bus events
    const unsub = eventBus.on("*", (e: AgentEvent) => {
      this.currentContext.recentEvents.push(e);
      if (this.currentContext.recentEvents.length > 50) {
        this.currentContext.recentEvents.shift();
      }
    });
    this.unsubscribes.push(unsub);
  }

  public getContext(): CurrentContext {
    return this.currentContext;
  }

  public async update(): Promise<CurrentContext> {
    const activity = this.activityDetector.getActivity();
    const activeWin = this.perception.getLastActiveWindow();
    const config = loadAgentConfig();
    
    let relevantMemories: any[] = [];
    if (this.currentGoal) {
      relevantMemories = await this.memory.searchAll(this.currentGoal, 5);
    }
    
    this.currentContext = {
      timestamp: Date.now(),
      platform: getPlatform(),
      userActivity: activity,
      activeApp: activeWin?.app,
      activeWindow: activeWin?.title,
      currentGoal: this.currentGoal,
      currentTaskId: this.currentTaskId,
      relevantMemories,
      recentEvents: eventBus.getHistory(undefined, 20),
      sessionConnected: this.sessionConnected,
      autonomyLevel: config.autonomyLevel,
      confidence: 0.9,
    };

    return this.currentContext;
  }

  public setGoal(goal?: string): void {
    this.currentGoal = goal;
    if (goal) eventBus.emit("GOAL_SET", { goal }, "context-engine");
  }

  public clearGoal(): void {
    if (this.currentGoal) {
      eventBus.emit("GOAL_COMPLETED", { goal: this.currentGoal }, "context-engine");
    }
    this.currentGoal = undefined;
  }

  public setTaskId(id?: string): void {
    this.currentTaskId = id;
  }

  public clearTaskId(): void {
    this.currentTaskId = undefined;
  }

  public setSessionConnected(connected: boolean): void {
    this.sessionConnected = connected;
    if (connected) {
      eventBus.emit("SESSION_CONNECTED", {}, "context-engine");
    } else {
      eventBus.emit("SESSION_DISCONNECTED", {}, "context-engine");
    }
  }

  public destroy(): void {
    for (const unsub of this.unsubscribes) {
      unsub();
    }
    this.unsubscribes = [];
  }
}

export const contextEngine = new ContextEngine();
