/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ApiVerificationResult } from "./api-schema";
import { apiSecurityBoundary } from "./api-security";
import { worldModel } from "../world-model";
import { contradictionEngine } from "../reasoning/contradiction";

/**
 * Output Verification & Sanity Checking Engine.
 * Validates untrusted external data, checks physical/logical sanity,
 * flags cross-source contradictions, and safely updates the World Model.
 */
export class ApiValidator {
  /**
   * Validates and sanitizes the output of an external API execution.
   */
  validateOutput(apiId: string, rawData: unknown, capability?: string): ApiVerificationResult {
    const securityWrapper = apiSecurityBoundary.ingestExternalResponse(apiId, rawData);
    const violations: string[] = [];

    if (securityWrapper.injectionAttemptDetected) {
      violations.push("Prompt injection signature neutralized in response data");
    }

    // Sanity checks based on capability
    let isSanityValid = true;
    if (capability === "weather.lookup" || capability === "temperature.current") {
      isSanityValid = this.sanityCheckWeather(securityWrapper.data);
      if (!isSanityValid) violations.push("Weather values fell outside physically possible bounds");
    } else if (capability === "currency.convert" || capability === "forex.rates") {
      isSanityValid = this.sanityCheckCurrency(securityWrapper.data);
      if (!isSanityValid) violations.push("Currency exchange rates must be positive non-zero numbers");
    }

    return {
      isValid: isSanityValid && violations.length === 0,
      sanitizedData: securityWrapper.data,
      isContradictionDetected: false,
      securityViolations: violations,
      freshness: "fresh",
    };
  }

  /**
   * Cross-source verification: checks if a newly obtained claim contradicts an existing belief.
   */
  crossVerifyBelief(
    subject: string,
    predicate: string,
    newValue: unknown,
    sourceApiId: string,
    confidence = 0.85
  ): { contradiction: boolean; details?: string } {
    const existingBeliefs = worldModel.beliefs.find(subject);
    const conflicting = existingBeliefs.find(
      (b) => b.predicate === predicate && JSON.stringify(b.object) !== JSON.stringify(newValue)
    );

    if (conflicting) {
      // Form temporary belief for contradiction detection
      const newBelief = {
        id: `b_temp_${Date.now()}`,
        subject,
        predicate,
        object: newValue,
        status: "INFERENCE" as const,
        confidence,
        source: `api:${sourceApiId}`,
        evidenceIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      const report = contradictionEngine.detectContradiction(conflicting, newBelief);
      if (report) {
        return {
          contradiction: true,
          details: `Contradiction detected: ${conflicting.source} asserted ${JSON.stringify(conflicting.object)}, but ${sourceApiId} returned ${JSON.stringify(newValue)}. Resolution strategy: ${report.resolutionStrategy}`,
        };
      }
    }

    // No contradiction: assert new belief in World Model
    worldModel.assertBelief(
      subject,
      predicate,
      newValue,
      "INFERENCE",
      confidence,
      `api:${sourceApiId}`,
      []
    );

    return { contradiction: false };
  }

  private sanityCheckWeather(data: unknown): boolean {
    if (!data || typeof data !== "object") return true;
    const str = JSON.stringify(data);
    // Extract any temperature numbers
    const tempMatches = str.match(/"(?:temp|temperature|current_weather)":\s*(-?\d+(?:\.\d+)?)/i);
    if (tempMatches && tempMatches[1]) {
      const val = parseFloat(tempMatches[1]);
      // Earth bounds: -90°C to +65°C (or in F: -130°F to +150°F)
      if (val < -130 || val > 150) return false;
    }
    return true;
  }

  private sanityCheckCurrency(data: unknown): boolean {
    if (!data || typeof data !== "object") return true;
    const str = JSON.stringify(data);
    // Currency rates should always be > 0
    const rateMatches = str.match(/"(?:rate|rates|amount|price)":\s*(-?\d+(?:\.\d+)?)/i);
    if (rateMatches && rateMatches[1]) {
      const val = parseFloat(rateMatches[1]);
      if (val <= 0) return false;
    }
    return true;
  }
}

export const apiValidator = new ApiValidator();
