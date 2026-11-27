/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition, ApiProbeResult } from "./api-schema";
import { credentialStore } from "./api-auth";
import { securityEngine } from "../agent/security";

/**
 * Pre-Registration API Safe Prober.
 * Tests candidate endpoints in a sandboxed, read-only probe before allowing dynamic tool registration.
 */
export class ApiProber {
  /**
   * Safely probe an API endpoint to verify response format, latency, and absence of malicious payloads.
   */
  async probeApi(api: PublicApiDefinition): Promise<ApiProbeResult> {
    const startTime = Date.now();
    let url = api.url;

    // Substitute path parameters with safe example or default values
    if (api.parameters) {
      for (const param of api.parameters) {
        if (param.location === "path") {
          const val = String(param.example ?? param.defaultValue ?? "test");
          url = url.replace(`{${param.name}}`, encodeURIComponent(val));
        }
      }
    }
    // Clean any remaining unparsed placeholders
    url = url.replace(/\{[^}]+\}/g, "test");

    // Add query parameters
    const queryParams: Record<string, string> = {};
    if (api.parameters) {
      for (const param of api.parameters) {
        if (param.location === "query" && (param.required || param.defaultValue !== undefined)) {
          queryParams[param.name] = String(param.example ?? param.defaultValue ?? "test");
        }
      }
    }

    let headers: Record<string, string> = {
      Accept: "application/json, text/plain, */*",
      "User-Agent": "Aria-Capability-Engine/1.0",
    };

    // Apply credentials if registered
    const authResult = credentialStore.applyToRequest(api, headers, queryParams);
    headers = authResult.headers;
    const finalParams = authResult.queryParams;

    const urlObj = new URL(url);
    for (const [k, v] of Object.entries(finalParams)) {
      urlObj.searchParams.set(k, v);
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const res = await fetch(urlObj.toString(), {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const latencyMs = Date.now() - startTime;
      const contentType = res.headers.get("content-type") || "text/plain";
      const rawText = await res.text();

      // Check for prompt injection signatures in untrusted response data
      const injectionCheck = securityEngine.sanitizeExternalContent(rawText, "api_prober");
      const detectedPromptInjection = injectionCheck.isSuspect;

      const samplePreview = rawText.slice(0, 300).replace(/\s+/g, " ");

      return {
        apiId: api.id,
        success: res.ok,
        endpointTested: urlObj.origin + urlObj.pathname,
        statusCode: res.status,
        latencyMs,
        responseType: contentType.includes("json") ? "json" : "text",
        sampleDataPreview: credentialStore.redact(samplePreview),
        detectedPromptInjection,
        error: res.ok ? undefined : `HTTP ${res.status}`,
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - startTime;
      const errMsg = err instanceof Error ? err.message : String(err);
      return {
        apiId: api.id,
        success: false,
        endpointTested: url,
        statusCode: 0,
        latencyMs,
        responseType: "error",
        detectedPromptInjection: false,
        error: credentialStore.redact(errMsg),
      };
    }
  }
}

export const apiProber = new ApiProber();
