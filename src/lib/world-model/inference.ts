/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { WorldEntity } from "./entities";
import type { RelationshipGraph } from "./relationships";
import type { WorldBelief } from "./beliefs";

export interface InferenceRule {
  name: string;
  evaluate: (
    entities: Map<string, WorldEntity>,
    graph: RelationshipGraph,
    beliefs: WorldBelief[]
  ) => WorldBelief[];
}

/**
 * Deductive inference engine deriving secondary beliefs from world state and relations.
 */
export class InferenceEngine {
  private rules: InferenceRule[] = [];

  constructor() {
    this.registerStandardRules();
  }

  addRule(rule: InferenceRule): void {
    this.rules.push(rule);
  }

  runInferences(
    entities: Map<string, WorldEntity>,
    graph: RelationshipGraph,
    existingBeliefs: WorldBelief[]
  ): WorldBelief[] {
    const derived: WorldBelief[] = [];

    for (const rule of this.rules) {
      try {
        const results = rule.evaluate(entities, graph, existingBeliefs);
        derived.push(...results);
      } catch (err) {
        console.warn(`[InferenceEngine] Error evaluating rule "${rule.name}":`, err);
      }
    }

    return derived;
  }

  private registerStandardRules(): void {
    // Rule 1: Active application implies user focus context
    this.addRule({
      name: "active_app_context",
      evaluate: (entities) => {
        const results: WorldBelief[] = [];
        for (const e of entities.values()) {
          if (e.category === "application" && e.attributes?.isFocused === true) {
            results.push({
              id: `inf_focus_${e.id}`,
              subject: "user",
              predicate: "interactingWithApp",
              object: e.name,
              status: "INFERENCE",
              confidence: 0.95,
              source: "inference:active_app_context",
              evidenceIds: [e.id],
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }
        }
        return results;
      },
    });

    // Rule 2: Device online status implies cloud command reachability
    this.addRule({
      name: "device_reachability",
      evaluate: (entities) => {
        const results: WorldBelief[] = [];
        for (const e of entities.values()) {
          if (e.category === "device" && e.attributes?.platform === "windows") {
            const isOnline = Boolean(e.attributes.isOnline);
            results.push({
              id: `inf_reach_${e.id}`,
              subject: e.id,
              predicate: "canReceiveRemoteCommands",
              object: isOnline,
              status: "INFERENCE",
              confidence: 0.9,
              source: "inference:device_reachability",
              evidenceIds: [e.id],
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }
        }
        return results;
      },
    });
  }
}
