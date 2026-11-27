/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Hypothesis } from "../world-model/hypotheses";

/**
 * Uncertainty metrics across beliefs and candidate hypotheses.
 */
export class UncertaintyEstimator {
  /**
   * Calculate normalized Shannon entropy for a probability distribution.
   * Result is bounded in [0.0, 1.0].
   * 0.0 = completely deterministic / known.
   * 1.0 = maximum uncertainty (uniform distribution).
   */
  calculateEntropy(probabilities: number[]): number {
    if (probabilities.length <= 1) return 0;

    let sum = 0;
    for (const p of probabilities) {
      if (p > 0.0001) {
        sum += p * Math.log2(p);
      }
    }

    const entropy = -sum;
    const maxEntropy = Math.log2(probabilities.length);
    return maxEntropy > 0 ? Math.min(1, Math.max(0, entropy / maxEntropy)) : 0;
  }

  /**
   * Estimate uncertainty over a set of competing hypotheses.
   */
  estimateHypothesisUncertainty(hypotheses: Hypothesis[]): {
    entropy: number;
    highestConfidence: number;
    dominantHypothesis?: Hypothesis;
    isAmbiguous: boolean;
  } {
    if (hypotheses.length === 0) {
      return { entropy: 1.0, highestConfidence: 0, isAmbiguous: true };
    }

    const probs = hypotheses.map((h) => h.posteriorProbability);
    const entropy = this.calculateEntropy(probs);

    const sorted = [...hypotheses].sort((a, b) => b.posteriorProbability - a.posteriorProbability);
    const dominant = sorted[0];
    const highestConfidence = dominant?.posteriorProbability ?? 0;

    // Ambiguous if top two hypotheses have similar probabilities (< 0.20 difference)
    const secondHighest = sorted[1]?.posteriorProbability ?? 0;
    const isAmbiguous = highestConfidence - secondHighest < 0.20 && highestConfidence < 0.80;

    return {
      entropy,
      highestConfidence,
      dominantHypothesis: dominant,
      isAmbiguous,
    };
  }

  /**
   * Determine whether an autonomous action has acceptable epistemic certainty to proceed.
   */
  canProceedAutonomously(confidence: number, minThreshold = 0.70): boolean {
    return confidence >= minThreshold;
  }
}

export const uncertaintyEstimator = new UncertaintyEstimator();
