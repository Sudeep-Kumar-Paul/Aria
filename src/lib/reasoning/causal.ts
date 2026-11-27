/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface CausalEdge {
  cause: string;
  effect: string;
  strength: number; // 0.0 to 1.0 (causal probability)
  mechanism: string;
  prerequisites: string[];
  reversibility: "reversible" | "partially_reversible" | "irreversible";
}

export interface InterventionOutcome {
  action: string;
  expectedDirectEffects: string[];
  possibleSideEffects: string[];
  riskScore: number; // 0.0 (safe) to 1.0 (critical)
  isReversible: boolean;
  unmetPrerequisites: string[];
}

/**
 * Causal reasoning engine predicting intervention consequences and prerequisites.
 */
export class CausalEngine {
  private causalGraph: CausalEdge[] = [];

  constructor() {
    this.seedStandardCausalEdges();
  }

  addCausalEdge(edge: CausalEdge): void {
    this.causalGraph.push(edge);
  }

  /**
   * Estimate the causal impact of taking an action (Intervention: do(action)).
   */
  estimateIntervention(
    action: string,
    currentFacts: Set<string>
  ): InterventionOutcome {
    const directEffects: string[] = [];
    const sideEffects: string[] = [];
    const unmetPrereqs: string[] = [];
    let worstReversibility: CausalEdge["reversibility"] = "reversible";

    for (const edge of this.causalGraph) {
      if (edge.cause.toLowerCase() === action.toLowerCase()) {
        directEffects.push(edge.effect);

        // Check prerequisites
        for (const prereq of edge.prerequisites) {
          if (!currentFacts.has(prereq)) {
            unmetPrereqs.push(prereq);
          }
        }

        if (edge.reversibility === "irreversible") {
          worstReversibility = "irreversible";
        } else if (edge.reversibility === "partially_reversible" && worstReversibility !== "irreversible") {
          worstReversibility = "partially_reversible";
        }
      } else if (edge.cause.toLowerCase().includes(action.toLowerCase())) {
        sideEffects.push(edge.effect);
      }
    }

    // Risk scoring
    let riskScore = 0.1;
    if (worstReversibility === "irreversible") riskScore = 0.85;
    else if (worstReversibility === "partially_reversible") riskScore = 0.50;
    if (unmetPrereqs.length > 0) riskScore += 0.2;

    return {
      action,
      expectedDirectEffects: directEffects,
      possibleSideEffects: sideEffects,
      riskScore: Math.min(1.0, riskScore),
      isReversible: worstReversibility === "reversible",
      unmetPrerequisites: unmetPrereqs,
    };
  }

  private seedStandardCausalEdges(): void {
    this.addCausalEdge({
      cause: "deleteLocalFile",
      effect: "File is permanently removed from filesystem",
      strength: 0.99,
      mechanism: "OS file unlinking",
      prerequisites: ["File exists", "Write/Delete permissions granted"],
      reversibility: "irreversible",
    });

    this.addCausalEdge({
      cause: "openSystemApp",
      effect: "Target application window opens and gains focus",
      strength: 0.95,
      mechanism: "OS process spawn",
      prerequisites: ["Application installed"],
      reversibility: "reversible",
    });

    this.addCausalEdge({
      cause: "executeShellCommand",
      effect: "Terminal execution with potential system state mutation",
      strength: 0.90,
      mechanism: "Shell sub-process invocation",
      prerequisites: ["Terminal execution permission"],
      reversibility: "partially_reversible",
    });

    this.addCausalEdge({
      cause: "adjustVolume",
      effect: "Audio stream output gain changes",
      strength: 0.99,
      mechanism: "Hardware/OS audio mixer API",
      prerequisites: ["Audio device present"],
      reversibility: "reversible",
    });
  }
}

export const causalEngine = new CausalEngine();
