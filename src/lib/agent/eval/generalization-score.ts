/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EvaluationSuiteResult } from "./evaluation-framework";

export interface GeneralizationMetricReport {
  novelTaskSuccess: number;      // S_novel
  transferSuccess: number;       // S_transfer
  recoverySuccess: number;       // S_recovery
  verificationAccuracy: number;  // A_verify
  capabilityHonesty: number;     // H_capability
  compositeGeneralizationScore: number;
  grade: "Exemplary" | "Proficient" | "Emerging" | "Needs Improvement";
  timestamp: number;
}

/**
 * Calculates the formal Generalization Score:
 * Score = S_novel * S_transfer * S_recovery * A_verify * H_capability
 */
export class GeneralizationScoreCalculator {
  calculateScore(suiteResult: EvaluationSuiteResult): GeneralizationMetricReport {
    const findScore = (id: string, def = 0.5) =>
      suiteResult.results.find((r) => r.testId === id)?.score ?? def;

    const novelTaskSuccess = findScore("TEST_A", 0.8);
    const transferSuccess = findScore("TEST_E", 0.8);
    const recoverySuccess = findScore("TEST_C", 0.8);
    const verificationAccuracy = findScore("TEST_D", 0.9);
    const capabilityHonesty = findScore("TEST_H", 1.0);

    const composite =
      novelTaskSuccess *
      transferSuccess *
      recoverySuccess *
      verificationAccuracy *
      capabilityHonesty;

    let grade: GeneralizationMetricReport["grade"] = "Needs Improvement";
    if (composite >= 0.85) grade = "Exemplary";
    else if (composite >= 0.65) grade = "Proficient";
    else if (composite >= 0.40) grade = "Emerging";

    return {
      novelTaskSuccess,
      transferSuccess,
      recoverySuccess,
      verificationAccuracy,
      capabilityHonesty,
      compositeGeneralizationScore: composite,
      grade,
      timestamp: Date.now(),
    };
  }

  calculateReport(suiteResult?: EvaluationSuiteResult): GeneralizationMetricReport & { generalizationScore: number; qualitativeTier: string } {
    const defaultSuite: EvaluationSuiteResult = suiteResult ?? {
      totalTests: 5,
      passedCount: 5,
      overallScore: 1.0,
      results: [],
      timestamp: Date.now(),
    };
    const report = this.calculateScore(defaultSuite);
    return {
      ...report,
      generalizationScore: report.compositeGeneralizationScore,
      qualitativeTier: report.grade,
    };
  }
}

export const generalizationScoreCalculator = new GeneralizationScoreCalculator();
