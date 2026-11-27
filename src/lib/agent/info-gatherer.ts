/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Hypothesis, HypothesisTest } from "../world-model/hypotheses";
import { uncertaintyEstimator } from "../reasoning/uncertainty";

export interface SelectedObservation {
  tool: string;
  args: Record<string, unknown>;
  expectedInformationGain: number;
  targetedHypotheses: string[];
  rationale: string;
}

/**
 * Active Information Gathering engine selecting actions that maximize uncertainty reduction.
 */
export class InfoGatherer {
  /**
   * Choose the optimal diagnostic test to distinguish active competing hypotheses.
   */
  selectOptimalObservation(hypotheses: Hypothesis[]): SelectedObservation | null {
    if (hypotheses.length < 2) return null;

    const active = hypotheses.filter((h) => h.status === "active");
    if (active.length < 2) return null;

    const initialEntropy = uncertaintyEstimator.calculateEntropy(
      active.map((h) => h.posteriorProbability)
    );

    let bestTest: HypothesisTest | null = null;
    let highestGain = -1;
    const targetedHypotheses: string[] = [];

    for (const h of active) {
      for (const test of h.candidateTests) {
        // Information gain heuristic: higher test score reduces entropy more
        const gain = test.informationGainScore * initialEntropy;
        if (gain > highestGain) {
          highestGain = gain;
          bestTest = test;
          targetedHypotheses.length = 0;
          targetedHypotheses.push(h.description);
        }
      }
    }

    if (!bestTest) {
      // Fallback: screen check to observe current truth
      return {
        tool: "captureScreen",
        args: { reason: "Active information gathering for disambiguation" },
        expectedInformationGain: 0.5,
        targetedHypotheses: active.map((h) => h.description),
        rationale: "Default visual ground truth observation to differentiate hypotheses",
      };
    }

    return {
      tool: bestTest.testTool,
      args: bestTest.testArgs,
      expectedInformationGain: highestGain,
      targetedHypotheses,
      rationale: `Running ${bestTest.testTool} distinguishes: "${targetedHypotheses[0]}"`,
    };
  }
}

export const infoGatherer = new InfoGatherer();
