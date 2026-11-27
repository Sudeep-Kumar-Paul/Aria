/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { securityEngine } from "../agent/security";
import { credentialStore } from "./api-auth";

export interface UntrustedApiData<T = unknown> {
  readonly _isUntrustedExternalData: true;
  readonly data: T;
  readonly sourceApiId: string;
  readonly receivedAt: number;
  readonly sanitized: boolean;
  readonly injectionAttemptDetected: boolean;
}

/**
 * Strict Security Boundary for External API Ingestion.
 * Ensures external content is treated as DATA ONLY and NEVER as system instructions.
 */
export class ApiSecurityBoundary {
  /**
   * Ingest and wrap external response in an untrusted data container,
   * neutralizing any adversarial prompt injection attempts.
   */
  ingestExternalResponse<T>(apiId: string, rawResponse: T): UntrustedApiData<T> {
    const rawString = typeof rawResponse === "string" ? rawResponse : JSON.stringify(rawResponse);

    // 1. Sanitize against prompt injection
    const sanitizeResult = securityEngine.sanitizeExternalContent(rawString, "api_response");

    // 2. Scrub any credentials that might be in response
    const scrubbedString = credentialStore.redact(sanitizeResult.safeText);

    let finalData: T = rawResponse;
    if (typeof rawResponse === "string") {
      finalData = scrubbedString as unknown as T;
    } else {
      try {
        finalData = JSON.parse(scrubbedString) as T;
      } catch {
        finalData = rawResponse;
      }
    }

    return {
      _isUntrustedExternalData: true,
      data: finalData,
      sourceApiId: apiId,
      receivedAt: Date.now(),
      sanitized: true,
      injectionAttemptDetected: sanitizeResult.isSuspect,
    };
  }

  /**
   * Redacts credentials from all logs, events, and telemetry before emit.
   */
  sanitizeTelemetry(message: string): string {
    return credentialStore.redact(securityEngine.scrubSecrets(message));
  }
}

export const apiSecurityBoundary = new ApiSecurityBoundary();
