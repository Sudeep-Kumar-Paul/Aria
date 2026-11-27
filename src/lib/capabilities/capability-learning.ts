/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { eventBus } from "../agent/event-bus";
import { worldModel } from "../world-model";
import { selfModel } from "../agent/self-model";
import { apiReliabilityTracker } from "./api-reliability";
import { apiCatalog } from "./api-catalog";

/**
 * Capability Learning & Metacognitive Integration Engine.
 * Subscribes to API execution and health events, updating the World Model and ARIA's Self-Model.
 */
export class CapabilityLearningEngine {
  private listening = false;

  startListening(): void {
    if (this.listening) return;
    this.listening = true;

    eventBus.on("API_EXECUTION_COMPLETED", (event) => {
      const { apiId, latencyMs } = event.data as { apiId: string; latencyMs: number };
      this.recordLearnedObservation(apiId, true, latencyMs);
    });

    eventBus.on("API_EXECUTION_FAILED", (event) => {
      const { apiId, error } = event.data as { apiId: string; error?: string };
      this.recordLearnedObservation(apiId, false, 0, error);
    });

    eventBus.on("CAPABILITY_ACQUIRED", (event) => {
      const { apiId, capability } = event.data as { apiId: string; capability?: string };
      selfModel.recordAction(true);
      if (capability) {
        worldModel.assertBelief(
          `aria_agent`,
          "possesses_capability",
          capability,
          "FACT",
          0.95,
          `capability_learning:${apiId}`,
          []
        );
      }
    });
  }

  private recordLearnedObservation(
    apiId: string,
    success: boolean,
    latencyMs: number,
    error?: string
  ): void {
    const metrics = apiReliabilityTracker.getMetrics(apiId);
    const api = apiCatalog.getById(apiId);

    // Update World Model with empirical belief about the API
    worldModel.assertBelief(
      `entity_${apiId}`,
      "operational_status",
      {
        available: success,
        successRate: metrics?.successRate ?? (success ? 1.0 : 0.0),
        latencyMs: metrics?.averageLatencyMs ?? latencyMs,
        lastError: error,
      },
      "FACT",
      0.9,
      `api_telemetry:${apiId}`,
      []
    );

    // Update self model calibration
    selfModel.recordAction(success);
  }
}

export const capabilityLearningEngine = new CapabilityLearningEngine();
