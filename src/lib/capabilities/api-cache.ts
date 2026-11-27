/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface CachedApiResponse {
  key: string;
  apiId: string;
  data: unknown;
  rawText: string;
  statusCode: number;
  timestamp: number;
  ttlMs: number;
  freshness: "fresh" | "stale" | "expired" | "unknown";
}

/**
 * Intelligent Caching Engine for Read-Only API Invocations.
 */
export class ApiCache {
  private cache = new Map<string, CachedApiResponse>();
  private defaultTtlMs = 300_000; // 5 minutes

  /**
   * Generates a deterministic key from API ID and input parameters.
   */
  generateKey(apiId: string, params: Record<string, unknown> = {}): string {
    const sortedKeys = Object.keys(params).sort();
    const normalized: Record<string, unknown> = {};
    for (const k of sortedKeys) {
      normalized[k] = params[k];
    }
    return `${apiId}::${JSON.stringify(normalized)}`;
  }

  /**
   * Retrieve response from cache if available.
   * Returns with freshness status ("fresh" or "stale").
   */
  get(apiId: string, params: Record<string, unknown> = {}, allowStale = false): CachedApiResponse | null {
    const key = this.generateKey(apiId, params);
    const item = this.cache.get(key);
    if (!item) return null;

    const age = Date.now() - item.timestamp;
    if (age <= item.ttlMs) {
      return { ...item, freshness: "fresh" };
    }

    // If within stale window (up to 3x TTL) and allowed, return as stale
    if (allowStale && age <= item.ttlMs * 3) {
      return { ...item, freshness: "stale" };
    }

    // Expired
    this.cache.delete(key);
    return null;
  }

  /**
   * Store response in cache.
   */
  set(
    apiId: string,
    params: Record<string, unknown>,
    data: unknown,
    rawText: string,
    statusCode: number,
    ttlMs?: number
  ): void {
    const key = this.generateKey(apiId, params);
    const ttl = ttlMs || this.defaultTtlMs;

    this.cache.set(key, {
      key,
      apiId,
      data,
      rawText,
      statusCode,
      timestamp: Date.now(),
      ttlMs: ttl,
      freshness: "fresh",
    });

    // Prune cache if over 500 items
    if (this.cache.size > 500) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
  }

  invalidate(apiId: string): void {
    for (const [key, item] of this.cache.entries()) {
      if (item.apiId === apiId) {
        this.cache.delete(key);
      }
    }
  }

  clearAll(): void {
    this.cache.clear();
  }

  getStats(): { count: number } {
    return { count: this.cache.size };
  }
}

export const apiCache = new ApiCache();
