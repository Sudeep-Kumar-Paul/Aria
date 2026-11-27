/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { worldModel, type WorldBelief, type CertaintyLevel, getCertaintyLevel } from "../world-model";

/**
 * Reliability ratings based on source provenance.
 */
export const SOURCE_RELIABILITY: Record<string, number> = {
  direct_sensor: 0.98,
  tool_verified: 0.95,
  system_api: 0.92,
  user_explicit: 0.90,
  deductive_inference: 0.85,
  inductive_inference: 0.70,
  user_casual: 0.65,
  assumption: 0.50,
  unverified_web: 0.40,
};

/**
 * Belief Engine managing explicit uncertainty, evidence-based belief updates,
 * and provenance tracking.
 */
export class BeliefEngine {
  /**
   * Evaluate a belief update using weighted source reliability.
   */
  updateBelief(
    subject: string,
    predicate: string,
    newObject: unknown,
    source: string,
    evidenceId?: string
  ): WorldBelief {
    const existingList = worldModel.beliefs.find(subject, predicate);
    const existing = existingList[0];
    const sourceReliability = SOURCE_RELIABILITY[source] ?? 0.6;

    if (!existing) {
      return worldModel.assertBelief(
        subject,
        predicate,
        newObject,
        sourceReliability >= 0.9 ? "FACT" : "INFERENCE",
        sourceReliability,
        source,
        evidenceId ? [evidenceId] : []
      );
    }

    // Check for conflict / contradiction
    const isConflict = JSON.stringify(existing.object) !== JSON.stringify(newObject);

    if (!isConflict) {
      // Corroborating evidence: increase confidence asymptotically towards 1.0
      const updatedConfidence = Math.min(0.99, existing.confidence + (1 - existing.confidence) * 0.2);
      existing.confidence = updatedConfidence;
      existing.lastVerifiedAt = Date.now();
      if (evidenceId && !existing.evidenceIds.includes(evidenceId)) {
        existing.evidenceIds.push(evidenceId);
      }
      worldModel.beliefs.set(existing);
      return existing;
    }

    // Conflicting evidence: compare source reliabilities
    const existingReliability = SOURCE_RELIABILITY[existing.source] ?? 0.6;

    if (sourceReliability > existingReliability) {
      // New source is more authoritative: revise belief, decay old belief to alternative
      const revised = worldModel.assertBelief(
        subject,
        predicate,
        newObject,
        sourceReliability >= 0.9 ? "FACT" : "INFERENCE",
        sourceReliability,
        source,
        evidenceId ? [evidenceId] : []
      );
      return revised;
    } else {
      // Old source is more or equally authoritative: reduce confidence and flag contradiction
      existing.confidence = Math.max(0.2, existing.confidence - 0.25);
      existing.status = "HYPOTHESIS";
      worldModel.beliefs.set(existing);
      return existing;
    }
  }

  /**
   * Categorize all current beliefs by certainty level: Known, Likely, Possible, Uncertain, Unknown.
   */
  getBeliefsSummary(): {
    known: WorldBelief[];
    likely: WorldBelief[];
    possible: WorldBelief[];
    uncertain: WorldBelief[];
    unknown: WorldBelief[];
  } {
    const all = worldModel.beliefs.getAll();
    return {
      known: all.filter((b) => getCertaintyLevel(b) === "KNOWN"),
      likely: all.filter((b) => getCertaintyLevel(b) === "LIKELY"),
      possible: all.filter((b) => getCertaintyLevel(b) === "POSSIBLE"),
      uncertain: all.filter((b) => getCertaintyLevel(b) === "UNCERTAIN"),
      unknown: all.filter((b) => getCertaintyLevel(b) === "UNKNOWN"),
    };
  }
}

export const beliefEngine = new BeliefEngine();
