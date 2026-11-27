/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { WorldEntity } from "./entities";
import type { WorldRelation } from "./relationships";
import type { WorldBelief } from "./beliefs";
import type { Hypothesis } from "./hypotheses";

export interface WorldModelSnapshot {
  version: number;
  timestamp: number;
  entities: WorldEntity[];
  relations: WorldRelation[];
  beliefs: WorldBelief[];
  hypotheses: Hypothesis[];
}

export function exportSnapshot(
  entities: WorldEntity[],
  relations: WorldRelation[],
  beliefs: WorldBelief[],
  hypotheses: Hypothesis[] = []
): string {
  const snapshot: WorldModelSnapshot = {
    version: 1,
    timestamp: Date.now(),
    entities,
    relations,
    beliefs,
    hypotheses,
  };
  return JSON.stringify(snapshot, null, 2);
}

export function importSnapshot(jsonStr: string): WorldModelSnapshot {
  const parsed = JSON.parse(jsonStr) as Partial<WorldModelSnapshot>;
  if (!parsed.entities || !parsed.relations || !parsed.beliefs) {
    throw new Error("Invalid World Model snapshot format");
  }

  return {
    version: parsed.version || 1,
    timestamp: parsed.timestamp || Date.now(),
    entities: parsed.entities,
    relations: parsed.relations,
    beliefs: parsed.beliefs,
    hypotheses: parsed.hypotheses || [],
  };
}
