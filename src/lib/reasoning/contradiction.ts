/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { WorldBelief } from "../world-model/beliefs";
import { SOURCE_RELIABILITY } from "./belief-engine";

export interface ContradictionReport {
  id: string;
  subject: string;
  predicate: string;
  beliefA: WorldBelief;
  beliefB: WorldBelief;
  resolved: boolean;
  resolutionStrategy?: "favor_a" | "favor_b" | "demote_both" | "investigate";
  explanation: string;
  detectedAt: number;
}

/**
 * Contradiction detector and resolution analyzer.
 */
export class ContradictionEngine {
  private activeContradictions: ContradictionReport[] = [];

  /**
   * Scan beliefs for conflicting assertions on the same subject & predicate.
   */
  detectContradiction(b1: WorldBelief, b2: WorldBelief): ContradictionReport | null {
    if (b1.subject !== b2.subject || b1.predicate !== b2.predicate || b1.id === b2.id) {
      return null;
    }

    const val1 = JSON.stringify(b1.object);
    const val2 = JSON.stringify(b2.object);
    if (val1 === val2) return null; // No conflict

    const relA = (SOURCE_RELIABILITY[b1.source] ?? 0.5) * b1.confidence;
    const relB = (SOURCE_RELIABILITY[b2.source] ?? 0.5) * b2.confidence;

    let strategy: ContradictionReport["resolutionStrategy"] = "investigate";
    let explanation = "";
    let resolved = false;

    if (relA > relB + 0.3) {
      strategy = "favor_a";
      explanation = `Belief A (${b1.source}, conf ${b1.confidence.toFixed(2)}) is significantly more reliable than Belief B (${b2.source}, conf ${b2.confidence.toFixed(2)}).`;
      resolved = true;
    } else if (relB > relA + 0.3) {
      strategy = "favor_b";
      explanation = `Belief B (${b2.source}, conf ${b2.confidence.toFixed(2)}) is significantly more reliable than Belief A (${b1.source}, conf ${b1.confidence.toFixed(2)}).`;
      resolved = true;
    } else {
      strategy = "demote_both";
      explanation = `Both conflicting beliefs have comparable reliability (${relA.toFixed(2)} vs ${relB.toFixed(2)}). Both demoted to HYPOTHESIS pending verification.`;
      resolved = false;
    }

    const report: ContradictionReport = {
      id: `contra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      subject: b1.subject,
      predicate: b1.predicate,
      beliefA: b1,
      beliefB: b2,
      resolved,
      resolutionStrategy: strategy,
      explanation,
      detectedAt: Date.now(),
    };

    this.activeContradictions.push(report);
    return report;
  }

  getActiveContradictions(): ContradictionReport[] {
    return [...this.activeContradictions];
  }
}

export const contradictionEngine = new ContradictionEngine();
