/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DetectedOpportunity, CurrentContext, AgentEvent } from "./types";
import { eventBus } from "./event-bus";
import { loadAgentConfig } from "./config";

function oppId(): string {
  return `opp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Proactive intelligence layer.
 * 
 * Observes context changes, event bus streams, and user state to identify
 * opportunities for helpful assistance without being explicitly prompted.
 * 
 * Scores opportunities based on importance, urgency, and confidence:
 * Score = Importance * Urgency * Confidence.
 * 
 * Decides whether to IGNORE, MONITOR, PREPARE, SUGGEST, NOTIFY, or ACT.
 */
export class ProactiveEngine {
  private recentOpportunities: DetectedOpportunity[] = [];
  private maxOpportunities = 50;
  private lastSuggestedTime = 0;
  private minSuggestionIntervalMs = 60_000; // Do not spam suggestions (at least 1 min between unsolicited suggestions)

  /**
   * Scan current context and recent events to detect actionable opportunities.
   */
  evaluate(context: CurrentContext): DetectedOpportunity[] {
    const config = loadAgentConfig();
    if (!config.proactiveEnabled) return [];

    const discovered: DetectedOpportunity[] = [];

    // 1. Error detection from recent events
    const recentErrors = context.recentEvents.filter(
      (e) => e.type === "ERROR_DETECTED" || (e.type === "TOOL_RESULT" && e.data?.success === false)
    );
    if (recentErrors.length > 0) {
      const latestError = recentErrors[recentErrors.length - 1];
      const errorMsg = String(latestError.data?.error || latestError.data?.reason || "Unknown error");
      
      discovered.push({
        id: oppId(),
        description: `Error detected: ${errorMsg.slice(0, 100)}`,
        type: "error",
        importance: 0.8,
        urgency: 0.7,
        confidence: 0.9,
        score: 0.8 * 0.7 * 0.9,
        recommendedAction: "suggest",
        suggestedGoal: `Investigate and resolve error: ${errorMsg.slice(0, 80)}`,
        detectedAt: Date.now(),
        actedUpon: false,
      });
    }

    // 2. High workload / repeated task opportunities
    const toolCalls = context.recentEvents.filter((e) => e.type === "TOOL_CALLED");
    if (toolCalls.length >= 5) {
      const toolNames = toolCalls.map((t) => String(t.data?.name || ""));
      const duplicates = toolNames.filter((item, index) => toolNames.indexOf(item) !== index);
      if (duplicates.length >= 3) {
        discovered.push({
          id: oppId(),
          description: `Repeated tool operations detected (${duplicates[0]}). Automation candidate.`,
          type: "automation",
          importance: 0.5,
          urgency: 0.3,
          confidence: 0.75,
          score: 0.5 * 0.3 * 0.75,
          recommendedAction: "prepare",
          suggestedGoal: `Automate repetitive ${duplicates[0]} workflow`,
          detectedAt: Date.now(),
          actedUpon: false,
        });
      }
    }

    // 3. Inactive or long task recovery
    if (context.currentTaskId && context.userActivity === "away") {
      discovered.push({
        id: oppId(),
        description: "User is away while task is active. Safe to progress background non-destructive steps.",
        type: "optimization",
        importance: 0.6,
        urgency: 0.4,
        confidence: 0.8,
        score: 0.6 * 0.4 * 0.8,
        recommendedAction: "prepare",
        detectedAt: Date.now(),
        actedUpon: false,
      });
    }

    // Store in history
    for (const opp of discovered) {
      this.recentOpportunities.unshift(opp);
    }
    if (this.recentOpportunities.length > this.maxOpportunities) {
      this.recentOpportunities.length = this.maxOpportunities;
    }

    return discovered;
  }

  /**
   * Decide if a suggestion should be presented to the user now.
   * Respects quiet periods, user activity state, and minimal intervals.
   */
  shouldPresentSuggestion(opp: DetectedOpportunity, context: CurrentContext): boolean {
    const now = Date.now();
    if (now - this.lastSuggestedTime < this.minSuggestionIntervalMs) {
      return false;
    }

    // Do not disturb if user is deeply focused on something else
    if (context.userActivity === "focused" && opp.importance < 0.85) {
      return false;
    }

    // High threshold for unsolicited interruptions
    if (opp.score < 0.4) {
      return false;
    }

    this.lastSuggestedTime = now;
    return true;
  }

  getRecentOpportunities(): DetectedOpportunity[] {
    return [...this.recentOpportunities];
  }

  markActed(id: string): void {
    const opp = this.recentOpportunities.find((o) => o.id === id);
    if (opp) opp.actedUpon = true;
  }
}

export const proactiveEngine = new ProactiveEngine();
