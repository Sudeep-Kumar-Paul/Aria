/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition, ApiExecutionOptions, ApiExecutionResult } from "./api-schema";
import { apiAdapterFactory } from "./api-adapter-factory";
import { apiRateLimiter } from "./api-rate-limiter";
import { apiCache } from "./api-cache";
import { apiPermissionGovernance } from "./api-permissions";
import { apiValidator } from "./api-validator";
import { apiReliabilityTracker } from "./api-reliability";
import { eventBus } from "../agent/event-bus";

/**
 * Public API Safe Execution Engine.
 * Coordinates permissions, rate limits, response caching, network dispatch,
 * output sanitization, and empirical performance tracking.
 */
export class ApiExecutor {
  /**
   * Execute an API call through the safety pipeline.
   */
  async execute(
    api: PublicApiDefinition,
    params: Record<string, unknown> = {},
    options?: ApiExecutionOptions
  ): Promise<ApiExecutionResult> {
    const startTime = Date.now();
    const method = options?.method || "GET";

    eventBus.emit(
      "API_EXECUTION_STARTED",
      { apiId: api.id, method, capability: api.capabilities[0] },
      "api-executor"
    );

    // 1. Permission & side-effect check
    const permCheck = apiPermissionGovernance.canExecute(api, method);
    if (!permCheck.allowed) {
      const errRes: ApiExecutionResult = {
        success: false,
        apiId: api.id,
        capability: api.capabilities[0],
        error: `Permission blocked: ${permCheck.reason}`,
        statusCode: 403,
        latencyMs: 0,
        fromCache: false,
        freshness: "unknown",
        timestamp: Date.now(),
      };
      eventBus.emit("API_EXECUTION_FAILED", { apiId: api.id, error: errRes.error }, "api-executor");
      return errRes;
    }

    // 2. Rate limiter check
    if (!apiRateLimiter.canExecute(api.id, api.rateLimit?.requestsPerMinute)) {
      const waitMs = apiRateLimiter.getWaitTimeMs(api.id);
      const errRes: ApiExecutionResult = {
        success: false,
        apiId: api.id,
        capability: api.capabilities[0],
        error: `API rate limit reached for ${api.name}. Please wait ${Math.ceil(waitMs / 1000)}s or rotate provider.`,
        statusCode: 429,
        latencyMs: 0,
        fromCache: false,
        freshness: "unknown",
        timestamp: Date.now(),
      };
      eventBus.emit("API_EXECUTION_FAILED", { apiId: api.id, error: errRes.error }, "api-executor");
      return errRes;
    }

    // 3. Response cache check for safe GET requests
    if (method === "GET" && options?.allowCache !== false && !options?.forceRefresh) {
      const cached = apiCache.get(api.id, params, false);
      if (cached) {
        return {
          success: true,
          apiId: api.id,
          capability: api.capabilities[0],
          data: cached.data,
          rawText: cached.rawText,
          statusCode: cached.statusCode,
          latencyMs: 1,
          fromCache: true,
          freshness: cached.freshness,
          timestamp: Date.now(),
        };
      }
    }

    // 4. Get runtime adapter
    const adapter = apiAdapterFactory.createAdapter(api);
    if (!adapter) {
      const errRes: ApiExecutionResult = {
        success: false,
        apiId: api.id,
        capability: api.capabilities[0],
        error: `Cannot create runtime adapter for ${api.name} (Status: ${api.status})`,
        statusCode: 400,
        latencyMs: 0,
        fromCache: false,
        freshness: "unknown",
        timestamp: Date.now(),
      };
      eventBus.emit("API_EXECUTION_FAILED", { apiId: api.id, error: errRes.error }, "api-executor");
      return errRes;
    }

    // 5. Execute via adapter
    apiRateLimiter.recordRequest(api.id);
    const rawResult = await adapter.execute(params, options);

    // 6. Handle rate limits and errors
    if (rawResult.statusCode === 429) {
      apiRateLimiter.recordRateLimit(api.id);
      apiReliabilityTracker.recordCall(api.id, false, rawResult.latencyMs, true);
    } else {
      apiReliabilityTracker.recordCall(api.id, rawResult.success, rawResult.latencyMs);
    }

    if (!rawResult.success) {
      eventBus.emit(
        "API_EXECUTION_FAILED",
        { apiId: api.id, error: rawResult.error, statusCode: rawResult.statusCode },
        "api-executor"
      );
      return rawResult;
    }

    // 7. Validate output & sanitize
    const validation = apiValidator.validateOutput(
      api.id,
      rawResult.data,
      api.capabilities[0]
    );

    // 8. Cache response if GET
    if (method === "GET" && rawResult.success) {
      apiCache.set(
        api.id,
        params,
        validation.sanitizedData,
        rawResult.rawText || "",
        rawResult.statusCode || 200
      );
    }

    const finalResult: ApiExecutionResult = {
      success: true,
      apiId: api.id,
      capability: api.capabilities[0],
      data: validation.sanitizedData,
      rawText: rawResult.rawText,
      statusCode: rawResult.statusCode,
      latencyMs: rawResult.latencyMs,
      fromCache: false,
      freshness: validation.freshness,
      timestamp: Date.now(),
    };

    eventBus.emit(
      "API_EXECUTION_COMPLETED",
      { apiId: api.id, latencyMs: finalResult.latencyMs },
      "api-executor"
    );

    return finalResult;
  }
}

export const apiExecutor = new ApiExecutor();
