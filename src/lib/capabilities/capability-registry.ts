/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Capability, PublicApiDefinition } from "./api-schema";
import { apiCatalog } from "./api-catalog";
import { toolRegistry } from "../agent/tool-registry";
import { eventBus } from "../agent/event-bus";

/**
 * Capability Ontology & Provider Registry.
 * Organizes functional capabilities (e.g. weather.lookup, currency.convert)
 * and bridges them directly into ARIA's ToolRegistry.
 */
export class CapabilityRegistry {
  private capabilities = new Map<string, Capability>();

  constructor() {
    this.buildInitialOntology();
  }

  /**
   * Initializes standard capability ontology based on known catalog providers.
   */
  private buildInitialOntology(): void {
    const apis = apiCatalog.getAll();

    for (const api of apis) {
      for (const capTag of api.capabilities) {
        if (!this.capabilities.has(capTag)) {
          const cap: Capability = {
            id: capTag,
            name: capTag.replace(".", " ").replace(/\b\w/g, (c) => c.toUpperCase()),
            description: `Automated capability for ${capTag} provided by public APIs.`,
            inputs: [
              { name: "query", type: "string", required: false, description: "Search query or target entity" },
            ],
            outputs: [
              { name: "result", type: "object", description: "Structured result payload" },
            ],
            prerequisites: [],
            riskLevel: "read",
            autonomyLevelRequired: "L0",
            providers: [api.id],
            reliability: api.reliability || 0.85,
            averageLatencyMs: api.latencyMs || 250,
          };
          this.capabilities.set(capTag, cap);
        } else {
          const existing = this.capabilities.get(capTag)!;
          if (!existing.providers.includes(api.id)) {
            existing.providers.push(api.id);
          }
        }
      }
    }
  }

  /**
   * Register or update a capability definition in the ontology.
   */
  registerCapability(capability: Capability): void {
    this.capabilities.set(capability.id, capability);
    eventBus.emit("CAPABILITY_REGISTERED", { capabilityId: capability.id }, "capability-registry");
  }

  getCapability(id: string): Capability | undefined {
    return this.capabilities.get(id);
  }

  getAllCapabilities(): Capability[] {
    return Array.from(this.capabilities.values());
  }

  /**
   * Finds capabilities matching natural language goal keywords.
   */
  findCapabilities(query: string): Capability[] {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: Array<{ cap: Capability; score: number }> = [];

    for (const cap of this.capabilities.values()) {
      let score = 0;
      const text = `${cap.id} ${cap.name} ${cap.description}`.toLowerCase();
      for (const token of tokens) {
        if (cap.id.toLowerCase().includes(token)) score += 4;
        if (cap.name.toLowerCase().includes(token)) score += 3;
        if (text.includes(token)) score += 1;
      }
      if (score > 0) {
        scored.push({ cap, score });
      }
    }

    return scored.sort((a, b) => b.score - a.score).map((item) => item.cap);
  }

  /**
   * Registers a public API into ARIA's ToolRegistry as a dynamically usable tool.
   */
  registerApiAsDynamicTool(api: PublicApiDefinition): string {
    const toolName = `api_${api.id.replace(/^api_/, "")}`;

    toolRegistry.registerDynamic({
      name: toolName,
      purpose: `Query public API: ${api.name} - ${api.description}`,
      keywords: [api.name, api.category, ...api.capabilities],
      inputs: { query: "Target parameter or search query" },
      outputs: { data: "Structured API output", success: "boolean" },
      sideEffects: api.status === "SUPPORTED" ? [] : ["External network mutation"],
      permission: "network.request",
      risk: "low",
      reversibility: "reversible",
      platform: "all",
      apiId: api.id,
    });

    eventBus.emit(
      "CAPABILITY_ACQUIRED",
      { apiId: api.id, toolName, capability: api.capabilities[0] },
      "capability-registry"
    );

    return toolName;
  }
}

export const capabilityRegistry = new CapabilityRegistry();
