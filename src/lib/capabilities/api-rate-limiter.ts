/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { eventBus } from "../agent/event-bus";

/**
 * Intelligent Rate Limiter with Sliding Window & Retry-After support.
 * Prevents API hammering and triggers provider rotation upon rate-limit events.
 */
export class ApiRateLimiter {
  private rateLimitedUntil = new Map<string, number>(); // apiId -> timestamp ms
  private requestTimestamps = new Map<string, number[]>(); // apiId -> recent timestamps
  private backoffFactors = new Map<string, number>(); // apiId -> consecutive rate limit count

  /** Default requests allowed per 60 second window if not specified by API */
  private defaultMaxPerMinute = 60;

  /**
   * Check if a request to the API is currently allowed.
   */
  canExecute(apiId: string, maxPerMinute?: number): boolean {
    const now = Date.now();

    // Check if under an active rate-limit lockout
    const lockout = this.rateLimitedUntil.get(apiId) || 0;
    if (now < lockout) {
      return false;
    }

    // Sliding window check
    const limit = maxPerMinute || this.defaultMaxPerMinute;
    const timestamps = this.requestTimestamps.get(apiId) || [];
    const recent = timestamps.filter((t) => now - t < 60000);
    this.requestTimestamps.set(apiId, recent);

    return recent.length < limit;
  }

  /**
   * Get how many milliseconds to wait before this API can be called again.
   */
  getWaitTimeMs(apiId: string): number {
    const now = Date.now();
    const lockout = this.rateLimitedUntil.get(apiId) || 0;
    if (now < lockout) {
      return lockout - now;
    }
    return 0;
  }

  isRateLimited(apiId: string): boolean {
    return Date.now() < (this.rateLimitedUntil.get(apiId) || 0);
  }

  /**
   * Records a request dispatch.
   */
  recordRequest(apiId: string): void {
    const timestamps = this.requestTimestamps.get(apiId) || [];
    timestamps.push(Date.now());
    this.requestTimestamps.set(apiId, timestamps);
  }

  /**
   * Called when an API returns HTTP 429 or rate-limit response.
   */
  recordRateLimit(apiId: string, retryAfterSec?: number): void {
    const now = Date.now();
    const consecutive = (this.backoffFactors.get(apiId) || 0) + 1;
    this.backoffFactors.set(apiId, consecutive);

    // If header specified retry-after, use it; otherwise exponential backoff: 10s, 30s, 60s, 120s...
    const backoffSec = retryAfterSec && retryAfterSec > 0
      ? retryAfterSec
      : Math.min(300, 10 * Math.pow(2, consecutive - 1));

    const lockoutUntil = now + backoffSec * 1000;
    this.rateLimitedUntil.set(apiId, lockoutUntil);

    eventBus.emit(
      "API_RATE_LIMITED",
      {
        apiId,
        consecutiveLimits: consecutive,
        lockoutDurationSec: backoffSec,
        retryAt: lockoutUntil,
      },
      "api-rate-limiter"
    );
  }

  /**
   * Reset rate-limit status upon successful call.
   */
  recordSuccess(apiId: string): void {
    this.backoffFactors.set(apiId, 0);
  }

  resetAll(): void {
    this.rateLimitedUntil.clear();
    this.requestTimestamps.clear();
    this.backoffFactors.clear();
  }
}

export const apiRateLimiter = new ApiRateLimiter();
