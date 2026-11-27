/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface AmbiguityAssessment {
  goal: string;
  hasAmbiguity: boolean;
  missingParameters: string[];
  uncertainAssumptions: string[];
  recommendedStrategy: "ask_user" | "investigate" | "proceed_with_default";
  clarificationQuestion?: string;
}

/**
 * Unknown-Unknown & Ambiguity Detector.
 * Identifies missing critical parameters and ambiguous objectives before execution.
 */
export class UnknownsDetector {
  /**
   * Assess a goal for ambiguity or missing information.
   */
  assessGoal(goal: string): AmbiguityAssessment {
    const lower = goal.toLowerCase().trim();
    const missing: string[] = [];
    const assumptions: string[] = [];

    // Ambiguity pattern: File operations without explicit path or name
    if (
      (lower.includes("delete") || lower.includes("edit") || lower.includes("open")) &&
      !lower.includes(".") &&
      !lower.includes("http") &&
      !lower.includes("/") &&
      !lower.includes("\\") &&
      !lower.includes("notepad") &&
      !lower.includes("calculator") &&
      !lower.includes("browser") &&
      !lower.includes("chrome") &&
      !lower.includes("whatsapp")
    ) {
      missing.push("Target file or application name is unspecified");
    }

    // Ambiguity pattern: Communication without contact or message
    if (lower.includes("send message") && !lower.includes("to") && !lower.includes("on whatsapp")) {
      missing.push("Recipient contact or phone number is missing");
    }

    // Ambiguity pattern: Pronoun reference ("do it", "fix this", "open that")
    if (/\b(it|this|that|them)\b/.test(lower) && !lower.includes("file") && !lower.includes("window")) {
      assumptions.push("Subject refers to active window or most recent file context");
    }

    const hasAmbiguity = missing.length > 0;

    let strategy: AmbiguityAssessment["recommendedStrategy"] = "proceed_with_default";
    let clarificationQuestion: string | undefined;

    if (missing.length > 0) {
      strategy = "ask_user";
      clarificationQuestion = `To proceed with "${goal}", please clarify: ${missing.join(", ")}.`;
    } else if (assumptions.length > 0) {
      strategy = "investigate"; // Inspect active window or screen to resolve pronoun
    }

    return {
      goal,
      hasAmbiguity,
      missingParameters: missing,
      uncertainAssumptions: assumptions,
      recommendedStrategy: strategy,
      clarificationQuestion,
    };
  }
}

export const unknownsDetector = new UnknownsDetector();
