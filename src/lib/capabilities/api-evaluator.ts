/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition, ApiEvaluationScore } from "./api-schema";
import { credentialStore } from "./api-auth";

/**
 * Multi-Factor API Evaluator & Provider Selection Intelligence.
 * Ranks and selects the optimal API provider among competing candidates.
 */
export class ApiEvaluator {
  /**
   * Evaluate an API provider for a given goal or target capability.
   */
  evaluateProvider(api: PublicApiDefinition, targetCapability?: string, goal?: string): ApiEvaluationScore {
    // 1. Relevance: match against capability tag or goal
    let relevance = 0.5;
    if (targetCapability && api.capabilities.includes(targetCapability)) {
      relevance = 1.0;
    } else if (goal) {
      const g = goal.toLowerCase();
      if (api.name.toLowerCase().includes(g) || api.description.toLowerCase().includes(g)) {
        relevance = 0.85;
      }
    }

    // 2. Reliability: empirical historical success rate
    const reliability = Math.max(0.1, Math.min(1.0, api.reliability ?? 0.85));

    // 3. Availability: based on status
    let availability = 0.5;
    if (api.status === "SUPPORTED" || api.status === "SUPPORTED_WITH_CREDENTIALS") {
      availability = 1.0;
    } else if (api.status === "AUTH_REQUIRED") {
      availability = credentialStore.has(api.id) ? 0.9 : 0.4;
    } else if (api.status === "UNAVAILABLE" || api.status === "BLOCKED") {
      availability = 0.0;
    }

    // 4. Security: HTTPS and CORS
    let security = 0.7;
    if (api.https) security += 0.2;
    if (api.cors === true) security += 0.1;

    // 5. Freshness: recency of check
    const now = Date.now();
    const ageMs = now - (api.lastChecked || (now - 3600000));
    const freshness = ageMs < 60000 ? 1.0 : ageMs < 86400000 ? 0.9 : 0.8;

    // 6. Latency Score: 1 / (1 + latencyMs / 1000)
    const lat = api.latencyMs || 250;
    const latencyScore = Math.max(0.1, Math.min(1.0, 1 / (1 + lat / 1000)));

    // 7. Cost Score: free = 1.0
    const costScore = 1.0; // Public APIs in catalog are free/freemium

    // 8. Auth Convenience
    let authConvenience = 1.0;
    if (api.auth.required && api.auth.type !== "none") {
      authConvenience = credentialStore.has(api.id) ? 0.85 : 0.35;
    }

    // Composite product
    const score =
      relevance *
      reliability *
      availability *
      security *
      freshness *
      latencyScore *
      costScore *
      authConvenience;

    const rationale = `Relevance ${(relevance * 100).toFixed(0)}%, Rel ${(reliability * 100).toFixed(0)}%, Lat ${lat}ms, Auth: ${api.auth.type}`;

    return {
      apiId: api.id,
      score: Number(score.toFixed(4)),
      relevance,
      reliability,
      availability,
      security,
      freshness,
      latencyScore: Number(latencyScore.toFixed(3)),
      costScore,
      authConvenience,
      rationale,
    };
  }

  /**
   * Evaluates a list of candidates and returns them sorted by highest score.
   */
  rankCandidates(
    candidates: PublicApiDefinition[],
    targetCapability?: string,
    goal?: string
  ): Array<{ api: PublicApiDefinition; evalScore: ApiEvaluationScore }> {
    const evaluated = candidates.map((api) => ({
      api,
      evalScore: this.evaluateProvider(api, targetCapability, goal),
    }));

    return evaluated.sort((a, b) => b.evalScore.score - a.evalScore.score);
  }

  /**
   * Selects the single best candidate provider.
   */
  selectBestProvider(
    candidates: PublicApiDefinition[],
    targetCapability?: string,
    goal?: string
  ): PublicApiDefinition | null {
    const ranked = this.rankCandidates(candidates, targetCapability, goal);
    return ranked[0]?.api ?? null;
  }
}

export const apiEvaluator = new ApiEvaluator();
