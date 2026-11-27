/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition, ApiHealthReport, ApiStatus } from "./api-schema";
import { apiCatalog } from "./api-catalog";
import { eventBus } from "../agent/event-bus";

/**
 * Non-destructive API Health Probing & Uptime Monitor.
 */
export class ApiHealthMonitor {
  private failureCounters = new Map<string, number>();
  private healthReports = new Map<string, ApiHealthReport>();

  /**
   * Check health of a single API using safe, read-only probing (HEAD or lightweight GET).
   */
  async checkHealth(api: PublicApiDefinition): Promise<ApiHealthReport> {
    const startTime = Date.now();
    let isHealthy = false;
    let httpStatus = 0;
    let errorMsg: string | undefined;

    try {
      // Prefer HEAD request or lightweight query
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      // Construct probe target: try HEAD on root URL or safe endpoint
      let probeUrl = api.url;
      let probeMethod = "HEAD";

      // If URL has path placeholders, replace them with safe defaults
      if (probeUrl.includes("{")) {
        probeUrl = probeUrl.replace(/\{[^}]+\}/g, "test");
      }

      let res: Response | null = null;
      try {
        res = await fetch(probeUrl, {
          method: probeMethod,
          signal: controller.signal,
          headers: { Accept: "application/json, text/plain, */*" },
        });
      } catch (headErr) {
        // Many public servers reject HEAD with 405 Method Not Allowed; fall back to GET
        probeMethod = "GET";
        res = await fetch(probeUrl, {
          method: "GET",
          signal: controller.signal,
          headers: { Accept: "application/json, text/plain, */*" },
        });
      } finally {
        clearTimeout(timeoutId);
      }

      httpStatus = res.status;
      const latencyMs = Date.now() - startTime;

      if (res.ok || (res.status >= 200 && res.status < 400) || res.status === 405) {
        isHealthy = true;
        this.failureCounters.set(api.id, 0);

        // Update latency and timestamp
        api.latencyMs = Math.round((api.latencyMs ? (api.latencyMs + latencyMs) / 2 : latencyMs));
        api.lastChecked = Date.now();
        api.lastSuccessfulCall = Date.now();
        if (api.status === "UNAVAILABLE") {
          api.status = "SUPPORTED";
          this.emitStatusChange(api, "SUPPORTED");
        }
      } else if (res.status === 401 || res.status === 403) {
        isHealthy = false;
        api.status = "AUTH_REQUIRED";
        this.emitStatusChange(api, "AUTH_REQUIRED");
        errorMsg = `Auth required (HTTP ${res.status})`;
      } else if (res.status === 429) {
        isHealthy = false;
        eventBus.emit("API_RATE_LIMITED", { apiId: api.id, latencyMs }, "api-health");
        errorMsg = "Rate limit reached (HTTP 429)";
      } else {
        isHealthy = false;
        this.recordFailure(api, `HTTP ${res.status}`);
        errorMsg = `HTTP ${res.status}`;
      }

      const report: ApiHealthReport = {
        apiId: api.id,
        status: api.status,
        isHealthy,
        lastChecked: Date.now(),
        latencyMs,
        httpStatus,
        consecutiveFailures: this.failureCounters.get(api.id) || 0,
        error: errorMsg,
      };

      this.healthReports.set(api.id, report);
      void apiCatalog.updateApi(api);
      return report;
    } catch (err: unknown) {
      const latencyMs = Date.now() - startTime;
      const errMsg = err instanceof Error ? err.message : String(err);
      this.recordFailure(api, errMsg);

      const report: ApiHealthReport = {
        apiId: api.id,
        status: api.status,
        isHealthy: false,
        lastChecked: Date.now(),
        latencyMs,
        httpStatus: 0,
        consecutiveFailures: this.failureCounters.get(api.id) || 1,
        error: errMsg,
      };

      this.healthReports.set(api.id, report);
      void apiCatalog.updateApi(api);
      return report;
    }
  }

  private recordFailure(api: PublicApiDefinition, error: string): void {
    const current = (this.failureCounters.get(api.id) || 0) + 1;
    this.failureCounters.set(api.id, current);

    // Progressive status degradation
    if (current >= 3 && api.status !== "UNAVAILABLE" && api.status !== "BLOCKED") {
      api.status = "UNAVAILABLE";
      this.emitStatusChange(api, "UNAVAILABLE", error);
    } else if (current === 2 && api.status === "SUPPORTED") {
      api.status = "UNAVAILABLE"; // Degrade
      this.emitStatusChange(api, "UNAVAILABLE", error);
    }
  }

  private emitStatusChange(api: PublicApiDefinition, newStatus: ApiStatus, error?: string): void {
    eventBus.emit(
      "API_HEALTH_CHANGED",
      {
        apiId: api.id,
        status: newStatus,
        error,
        timestamp: Date.now(),
      },
      "api-health"
    );
  }

  /**
   * Run health checks over all APIs currently registered in catalog.
   */
  async checkAll(): Promise<ApiHealthReport[]> {
    const apis = apiCatalog.getAll();
    const reports: ApiHealthReport[] = [];
    // Process in batches of 5 to avoid network saturation
    for (let i = 0; i < apis.length; i += 5) {
      const chunk = apis.slice(i, i + 5);
      const chunkReports = await Promise.all(chunk.map((api) => this.checkHealth(api)));
      reports.push(...chunkReports);
    }
    return reports;
  }

  getReport(apiId: string): ApiHealthReport | undefined {
    return this.healthReports.get(apiId);
  }

  getAllReports(): ApiHealthReport[] {
    return Array.from(this.healthReports.values());
  }
}

export const apiHealthMonitor = new ApiHealthMonitor();
