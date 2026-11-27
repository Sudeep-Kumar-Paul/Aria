/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface HypothesisTest {
  testTool: string;
  testArgs: Record<string, unknown>;
  expectedIfTrue: string;
  expectedIfFalse: string;
  informationGainScore: number;
}

/**
 * Probabilistic hypothesis representing a candidate explanation for an observation or failure.
 */
export interface Hypothesis {
  id: string;
  description: string;
  context: string;
  priorProbability: number;
  posteriorProbability: number;
  supportingEvidenceIds: string[];
  refutingEvidenceIds: string[];
  candidateTests: HypothesisTest[];
  status: "active" | "confirmed" | "refuted" | "abandoned";
  createdAt: number;
  updatedAt: number;
}

/**
 * Bayesian update across a mutually exclusive set of hypotheses.
 */
export function bayesianUpdate(
  hypotheses: Hypothesis[],
  likelihoods: Map<string, number> // hypothesisId -> P(Evidence | Hypothesis)
): Hypothesis[] {
  let totalMarginal = 0;

  // Calculate numerators: P(E|H_i) * P(H_i)
  const numerators = new Map<string, number>();
  for (const h of hypotheses) {
    if (h.status !== "active") continue;
    const likelihood = likelihoods.get(h.id) ?? 0.5;
    const numerator = likelihood * h.posteriorProbability;
    numerators.set(h.id, numerator);
    totalMarginal += numerator;
  }

  // Prevent division by zero
  if (totalMarginal === 0) return hypotheses;

  // Normalize to get posterior probabilities
  return hypotheses.map((h) => {
    if (h.status !== "active") return h;
    const num = numerators.get(h.id) ?? 0;
    const newPosterior = Math.max(0.01, Math.min(0.99, num / totalMarginal));

    let newStatus: Hypothesis["status"] = h.status;
    if (newPosterior >= 0.90) newStatus = "confirmed";
    else if (newPosterior <= 0.05) newStatus = "refuted";

    return {
      ...h,
      posteriorProbability: newPosterior,
      status: newStatus,
      updatedAt: Date.now(),
    };
  });
}
