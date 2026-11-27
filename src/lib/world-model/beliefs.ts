/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EpistemicStatus } from "./entities";

/**
 * Epistemic Belief statement in the World Model.
 * Represents statements of truth with explicit provenance, confidence, and evidence trails.
 */
export interface WorldBelief {
  id: string;
  subject: string;       // Entity ID or name
  predicate: string;     // Property or relation (e.g. "prefersLanguage", "fileExists", "processRunning")
  object: unknown;       // Target value or state
  status: EpistemicStatus;
  confidence: number;    // 0.0 to 1.0
  source: string;        // "direct_observation", "tool_result", "user_statement", "inference"
  evidenceIds: string[]; // Supporting evidence IDs
  contradictionIds?: string[]; // IDs of conflicting beliefs if any
  createdAt: number;
  updatedAt: number;
  lastVerifiedAt?: number;
}

/**
 * Categorical certainty bucket derived from confidence and status.
 */
export type CertaintyLevel = "KNOWN" | "LIKELY" | "POSSIBLE" | "UNCERTAIN" | "UNKNOWN";

export function getCertaintyLevel(belief: WorldBelief): CertaintyLevel {
  if (belief.status === "UNKNOWN") return "UNKNOWN";
  if (belief.status === "FACT" && belief.confidence >= 0.9) return "KNOWN";
  if (belief.confidence >= 0.75) return "LIKELY";
  if (belief.confidence >= 0.45) return "POSSIBLE";
  return "UNCERTAIN";
}

/**
 * Belief Store maintaining active beliefs with search and categorization.
 */
export class BeliefStore {
  private beliefs = new Map<string, WorldBelief>();

  set(belief: WorldBelief): void {
    this.beliefs.set(belief.id, belief);
  }

  get(id: string): WorldBelief | undefined {
    return this.beliefs.get(id);
  }

  delete(id: string): boolean {
    return this.beliefs.delete(id);
  }

  find(subject: string, predicate?: string): WorldBelief[] {
    const results: WorldBelief[] = [];
    for (const b of this.beliefs.values()) {
      if (b.subject === subject && (!predicate || b.predicate === predicate)) {
        results.push(b);
      }
    }
    return results;
  }

  getByStatus(status: EpistemicStatus): WorldBelief[] {
    return Array.from(this.beliefs.values()).filter((b) => b.status === status);
  }

  getByCertainty(level: CertaintyLevel): WorldBelief[] {
    return Array.from(this.beliefs.values()).filter((b) => getCertaintyLevel(b) === level);
  }

  getAll(): WorldBelief[] {
    return Array.from(this.beliefs.values());
  }

  clear(): void {
    this.beliefs.clear();
  }
}
