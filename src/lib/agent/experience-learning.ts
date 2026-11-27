/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { memoryManager } from "./memory";

export interface GeneralizedStrategy {
  strategyPattern: string; // e.g. "Find -> Read -> Verify"
  abstractSteps: string[];
  successCount: number;
  applicableDomains: string[];
  sampleGoals: string[];
}

/**
 * Experience-Based Learning Engine.
 * Generalizes episodic records into abstract, transferable execution strategies.
 */
export class ExperienceLearningEngine {
  private learnedStrategies: GeneralizedStrategy[] = [];

  constructor() {
    this.seedBaselineStrategies();
  }

  /**
   * Generalize a successful task execution into an abstract strategy template.
   */
  learnFromTask(goal: string, toolsUsed: string[]): void {
    if (toolsUsed.length === 0) return;

    const pattern = toolsUsed.join(" -> ");
    const existing = this.learnedStrategies.find((s) => s.strategyPattern === pattern);

    if (existing) {
      existing.successCount += 1;
      if (!existing.sampleGoals.includes(goal)) {
        existing.sampleGoals.push(goal);
      }
    } else {
      this.learnedStrategies.push({
        strategyPattern: pattern,
        abstractSteps: toolsUsed.map((t) => `Step: ${t}`),
        successCount: 1,
        applicableDomains: [this.inferDomain(goal)],
        sampleGoals: [goal],
      });
    }

    // Store in semantic memory for long-term discovery
    void memoryManager.semantic.addFact(
      `Learned execution pattern "${pattern}" for ${goal}`,
      ["strategy", "pattern", toolsUsed[0]]
    );
  }

  /**
   * Retrieve generalized strategies matching a new goal.
   */
  findStrategiesForGoal(goal: string): GeneralizedStrategy[] {
    const domain = this.inferDomain(goal);
    const domainMatches = this.learnedStrategies
      .filter((s) => s.applicableDomains.includes(domain) || s.applicableDomains.includes("general"))
      .sort((a, b) => b.successCount - a.successCount);

    if (domainMatches.length > 0) {
      return domainMatches;
    }

    // Cross-Domain Generalization fallback: transfer most successful strategies across domains
    return [...this.learnedStrategies].sort((a, b) => b.successCount - a.successCount);
  }

  getLearnedStrategies(): GeneralizedStrategy[] {
    return [...this.learnedStrategies];
  }

  private inferDomain(goal: string): string {
    const lower = goal.toLowerCase();
    if (
      lower.includes("file") ||
      lower.includes("folder") ||
      lower.includes("directory") ||
      lower.includes("document") ||
      lower.includes("doc") ||
      lower.includes("archive") ||
      lower.includes("backup") ||
      lower.includes("log") ||
      lower.includes("report")
    ) {
      return "filesystem";
    }
    if (lower.includes("app") || lower.includes("window") || lower.includes("chrome") || lower.includes("program")) return "application";
    if (lower.includes("audio") || lower.includes("volume") || lower.includes("music") || lower.includes("sound")) return "media";
    if (lower.includes("call") || lower.includes("phone")) return "telephony";
    return "general";
  }

  private seedBaselineStrategies(): void {
    this.learnedStrategies.push(
      {
        strategyPattern: "findFiles -> readLocalFile -> verify",
        abstractSteps: ["Locate target item", "Extract contents", "Confirm content sanity"],
        successCount: 5,
        applicableDomains: ["filesystem"],
        sampleGoals: ["Search for config and read values"],
      },
      {
        strategyPattern: "openSystemApp -> captureScreen",
        abstractSteps: ["Launch target app", "Verify window focus visually"],
        successCount: 8,
        applicableDomains: ["application"],
        sampleGoals: ["Open application and verify it started"],
      }
    );
  }
}

export const experienceLearningEngine = new ExperienceLearningEngine();
