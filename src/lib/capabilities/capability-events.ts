/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { eventBus } from "../agent/event-bus";
import { credentialStore } from "./api-auth";
import type { ApiStatus } from "./api-schema";

export type ApiEventType =
  | "API_CATALOG_SYNC_STARTED"
  | "API_CATALOG_SYNC_COMPLETED"
  | "API_DISCOVERED"
  | "API_EVALUATED"
  | "API_HEALTH_CHANGED"
  | "API_SELECTED"
  | "API_EXECUTION_STARTED"
  | "API_EXECUTION_COMPLETED"
  | "API_EXECUTION_FAILED"
  | "API_RATE_LIMITED"
  | "API_DISABLED"
  | "CAPABILITY_DISCOVERED"
  | "CAPABILITY_ACQUIRED"
  | "CAPABILITY_REGISTERED"
  | "CAPABILITY_VERIFIED"
  | "CAPABILITY_REJECTED"
  | "CAPABILITY_LEARNED";

export interface ApiEventPayloads {
  API_CATALOG_SYNC_STARTED: { timestamp: number };
  API_CATALOG_SYNC_COMPLETED: { totalParsed: number; addedCount: number; updatedCount: number; error?: string };
  API_DISCOVERED: { goal: string; topApiId: string; candidateCount: number; capability?: string };
  API_EVALUATED: { apiId: string; score: number; rationale: string };
  API_HEALTH_CHANGED: { apiId: string; status: ApiStatus; error?: string; timestamp: number };
  API_SELECTED: { apiId: string; goal: string };
  API_EXECUTION_STARTED: { apiId: string; method: string; capability?: string };
  API_EXECUTION_COMPLETED: { apiId: string; latencyMs: number };
  API_EXECUTION_FAILED: { apiId: string; error?: string; statusCode?: number };
  API_RATE_LIMITED: { apiId: string; latencyMs?: number; lockoutDurationSec?: number };
  API_DISABLED: { apiId: string; reason: string };
  CAPABILITY_DISCOVERED: { capability: string; source: string };
  CAPABILITY_ACQUIRED: { apiId: string; toolName: string; capability?: string };
  CAPABILITY_REGISTERED: { capabilityId: string };
  CAPABILITY_VERIFIED: { apiId: string; toolName: string; latencyMs: number };
  CAPABILITY_REJECTED: { apiId: string; reason: string };
  CAPABILITY_LEARNED: { apiId: string; successRate: number; latency: number; totalCalls: number };
}

/**
 * Safe API Event Dispatcher ensuring zero credentials ever escape into event bus payloads.
 */
export class CapabilityEventsManager {
  emit<K extends ApiEventType>(type: K, payload: ApiEventPayloads[K], source = "capability-engine"): void {
    // Redact any credentials from string fields in payload
    const sanitizedPayload = this.sanitizePayload(payload);
    eventBus.emit(type, sanitizedPayload, source);
  }

  private sanitizePayload<T>(payload: T): T {
    if (!payload || typeof payload !== "object") {
      return typeof payload === "string" ? (credentialStore.redact(payload) as unknown as T) : payload;
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      if (typeof v === "string") {
        out[k] = credentialStore.redact(v);
      } else if (typeof v === "object" && v !== null) {
        out[k] = this.sanitizePayload(v);
      } else {
        out[k] = v;
      }
    }
    return out as T;
  }
}

export const capabilityEvents = new CapabilityEventsManager();
