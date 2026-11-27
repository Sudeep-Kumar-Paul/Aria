/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition, ApiExecutionResult } from "./api-schema";
import { apiCatalog } from "./api-catalog";
import { apiCatalogSync } from "./api-catalog-sync";
import { apiDiscovery } from "./api-discovery";
import { apiEvaluator } from "./api-evaluator";
import { apiProber } from "./api-prober";
import { apiExecutor } from "./api-executor";
import { apiHealthMonitor } from "./api-health";
import { capabilityRegistry } from "./capability-registry";
import { eventBus } from "../agent/event-bus";

/**
 * Universal Public API Capability Engine Coordinator.
 * Manages discovery, autonomous capability acquisition, probing, registration, and health monitoring.
 */
export class CapabilityManager {
  private initialized = false;
  private autoSyncTimer: ReturnType<typeof setInterval> | null = null;

  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    // 1. Initialize persistent catalog
    await apiCatalog.initialize();

    // 2. Pre-register high-value seed APIs into tool registry
    for (const api of apiCatalog.getAll()) {
      if (api.status === "SUPPORTED") {
        capabilityRegistry.registerApiAsDynamicTool(api);
      }
    }

    console.log(
      `[CapabilityManager] Initialized with ${apiCatalog.getAll().length} public APIs across ${capabilityRegistry.getAllCapabilities().length} capabilities.`
    );
  }

  /**
   * Autonomous Capability Gap Resolver:
   * When an unfamiliar goal cannot be fulfilled by native tools, this method:
   * 1. Detects the missing capability.
   * 2. Searches the public-apis catalog.
   * 3. Evaluates and ranks candidate providers.
   * 4. Safely probes the best candidate in a sandbox.
   * 5. Synthesizes a runtime adapter and registers it as an active dynamic tool.
   */
  async resolveCapabilityForGoal(
    goal: string
  ): Promise<{ toolName: string; apiDef: PublicApiDefinition } | null> {
    // 1. Discovery
    const discovery = apiDiscovery.discoverForGoal(goal);
    if (!discovery.hasCapabilityGap || discovery.candidates.length === 0) {
      return null;
    }

    // 2. Evaluation & Ranking
    const ranked = apiEvaluator.rankCandidates(
      discovery.candidates.map((c) => c.api),
      discovery.inferredCapability,
      goal
    );

    // 3. Probing candidates until one succeeds
    for (const item of ranked) {
      const candidate = item.api;
      if (candidate.status === "UNAVAILABLE" || candidate.status === "BLOCKED") {
        continue;
      }

      eventBus.emit("API_SELECTED", { apiId: candidate.id, goal }, "capability-manager");

      // Safe probe in sandbox
      const probeResult = await apiProber.probeApi(candidate);
      if (probeResult.success && !probeResult.detectedPromptInjection) {
        // 4. Register adapter & tool
        const toolName = capabilityRegistry.registerApiAsDynamicTool(candidate);
        candidate.status = "SUPPORTED";
        void apiCatalog.updateApi(candidate);

        eventBus.emit(
          "CAPABILITY_VERIFIED",
          { apiId: candidate.id, toolName, latencyMs: probeResult.latencyMs },
          "capability-manager"
        );

        return { toolName, apiDef: candidate };
      } else {
        eventBus.emit(
          "CAPABILITY_REJECTED",
          { apiId: candidate.id, reason: probeResult.error || "Probe validation failed" },
          "capability-manager"
        );
      }
    }

    return null;
  }

  /**
   * Execute a dynamically registered public API tool by tool name.
   */
  async executeDynamicTool(
    toolName: string,
    args: Record<string, unknown>
  ): Promise<ApiExecutionResult> {
    const rawId = toolName.replace(/^api_/, "");
    // Find API by matching id or prefix
    const api =
      apiCatalog.getById(`api_${rawId}`) ||
      apiCatalog.getById(rawId) ||
      apiCatalog.getAll().find((a) => a.id.toLowerCase().includes(rawId.toLowerCase()));

    if (!api) {
      return {
        success: false,
        apiId: toolName,
        error: `Dynamic API tool ${toolName} not found in catalog.`,
        statusCode: 404,
        latencyMs: 0,
        fromCache: false,
        freshness: "unknown",
        timestamp: Date.now(),
      };
    }

    return apiExecutor.execute(api, args);
  }

  /**
   * Triggers a live catalog refresh and re-evaluates changed APIs.
   */
  async refreshCatalog(): Promise<void> {
    await apiCatalogSync.syncCatalog();
  }

  /**
   * Run health checks on active APIs.
   */
  async runHealthCheck(): Promise<void> {
    await apiHealthMonitor.checkAll();
  }
}

export const capabilityManager = new CapabilityManager();
