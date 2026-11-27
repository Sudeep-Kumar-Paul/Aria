/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiCatalog } from "./api-catalog";
import { eventBus } from "../agent/event-bus";

export interface ApiExecutionMetrics {
  apiId: string;
  totalCalls: number;
  successCalls: number;
  errorCalls: number;
  rateLimitCalls: number;
  averageLatencyMs: number;
  lastLatencyMs: number;
  lastExecutedAt: number;
  consecutiveSuccesses: number;
  consecutiveFailures: number;
  successRate: number; // 0.0 to 1.0
}

/**
 * Empirical API Reliability & Performance Tracker.
 * Dynamically updates measured reliability metrics over time with moving average smoothing.
 */
export class ApiReliabilityTracker {
  private metrics = new Map<string, ApiExecutionMetrics>();

  /**
   * Record outcome of an API call.
   */
  recordCall(apiId: string, success: boolean, latencyMs: number, isRateLimit = false): void {
    const existing = this.metrics.get(apiId) || {
      apiId,
      totalCalls: 0,
      successCalls: 0,
      errorCalls: 0,
      rateLimitCalls: 0,
      averageLatencyMs: latencyMs,
      lastLatencyMs: latencyMs,
      lastExecutedAt: Date.now(),
      consecutiveSuccesses: 0,
      consecutiveFailures: 0,
      successRate: 1.0,
    };

    existing.totalCalls += 1;
    existing.lastLatencyMs = latencyMs;
    existing.lastExecutedAt = Date.now();

    // Exponential moving average for latency
    existing.averageLatencyMs = Math.round(
      existing.averageLatencyMs * 0.7 + latencyMs * 0.3
    );

    if (success) {
      existing.successCalls += 1;
      existing.consecutiveSuccesses += 1;
      existing.consecutiveFailures = 0;
    } else {
      existing.errorCalls += 1;
      existing.consecutiveFailures += 1;
      existing.consecutiveSuccesses = 0;
      if (isRateLimit) existing.rateLimitCalls += 1;
    }

    existing.successRate = Number(
      (existing.successCalls / existing.totalCalls).toFixed(3)
    );

    this.metrics.set(apiId, existing);

    // Sync back to catalog definition
    const api = apiCatalog.getById(apiId);
    if (api) {
      api.reliability = existing.successRate;
      api.latencyMs = existing.averageLatencyMs;
      api.lastChecked = Date.now();
      if (success) api.lastSuccessfulCall = Date.now();
      void apiCatalog.updateApi(api);
    }

    eventBus.emit(
      "CAPABILITY_LEARNED",
      {
        apiId,
        successRate: existing.successRate,
        latency: existing.averageLatencyMs,
        totalCalls: existing.totalCalls,
      },
      "api-reliability"
    );
  }

  getMetrics(apiId: string): ApiExecutionMetrics | undefined {
    return this.metrics.get(apiId);
  }

  getAllMetrics(): ApiExecutionMetrics[] {
    return Array.from(this.metrics.values());
  }

  resetMetrics(apiId?: string): void {
    if (apiId) {
      this.metrics.delete(apiId);
    } else {
      this.metrics.clear();
    }
  }
}

export const apiReliabilityTracker = new ApiReliabilityTracker();
