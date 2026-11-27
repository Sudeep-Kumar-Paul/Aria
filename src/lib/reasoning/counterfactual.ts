/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { causalEngine, type InterventionOutcome } from "./causal";

export interface CounterfactualSimulation {
  hypotheticalAction: string;
  predictedOutcome: InterventionOutcome;
  alternativeActions: string[];
  safestAction: string;
  safetyRationale: string;
}

/**
 * Counterfactual Simulator enabling mental dry-runs of candidate choices.
 */
export class CounterfactualEngine {
  /**
   * Simulate a hypothetical action against current world knowledge.
   */
  simulate(
    hypotheticalAction: string,
    currentFacts: Set<string>,
    alternatives: string[] = []
  ): CounterfactualSimulation {
    const predicted = causalEngine.estimateIntervention(hypotheticalAction, currentFacts);

    const alternativeOutcomes = alternatives.map((alt) => ({
      action: alt,
      outcome: causalEngine.estimateIntervention(alt, currentFacts),
    }));

    // Find the alternative with lowest risk and full reversibility
    let safest = hypotheticalAction;
    let lowestRisk = predicted.riskScore;
    let rationale = `Hypothetical action risk score is ${predicted.riskScore.toFixed(2)}.`;

    for (const alt of alternativeOutcomes) {
      if (alt.outcome.riskScore < lowestRisk) {
        lowestRisk = alt.outcome.riskScore;
        safest = alt.action;
        rationale = `Alternative "${alt.action}" has lower risk (${alt.outcome.riskScore.toFixed(2)}) than proposed action.`;
      }
    }

    return {
      hypotheticalAction,
      predictedOutcome: predicted,
      alternativeActions: alternatives,
      safestAction: safest,
      safetyRationale: rationale,
    };
  }

  /**
   * Analyze what probably caused an observed outcome (retrospective counterfactual).
   */
  diagnoseCause(
    observedEffect: string,
    recentActions: string[]
  ): { likelyCause?: string; confidence: number; explanation: string } {
    if (recentActions.length === 0) {
      return {
        confidence: 0.2,
        explanation: "No recent actions recorded to establish causal attribution.",
      };
    }

    const lastAction = recentActions[recentActions.length - 1];
    return {
      likelyCause: lastAction,
      confidence: 0.75,
      explanation: `Outcome "${observedEffect}" followed immediately after action "${lastAction}".`,
    };
  }
}

export const counterfactualEngine = new CounterfactualEngine();
