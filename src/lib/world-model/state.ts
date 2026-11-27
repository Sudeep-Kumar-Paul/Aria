/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { saveRecord, getRecord, getAllRecords, deleteRecord } from "../agent/state";
import type { WorldEntity } from "./entities";
import type { WorldRelation } from "./relationships";
import type { WorldBelief } from "./beliefs";

const WM_ENTITIES_KEY = "wm_entities_snapshot";
const WM_RELATIONS_KEY = "wm_relations_snapshot";
const WM_BELIEFS_KEY = "wm_beliefs_snapshot";

interface SnapshotRecord {
  id: string;
  data: string; // JSON serialized
  updatedAt: number;
}

/**
 * Persists and restores World Model state to IndexedDB.
 */
export class WorldModelStateStore {
  async saveEntities(entities: WorldEntity[]): Promise<void> {
    const record: SnapshotRecord = {
      id: WM_ENTITIES_KEY,
      data: JSON.stringify(entities),
      updatedAt: Date.now(),
    };
    await saveRecord("config", record as any);
  }

  async loadEntities(): Promise<WorldEntity[]> {
    try {
      const record = await getRecord<SnapshotRecord>("config", WM_ENTITIES_KEY);
      if (!record?.data) return [];
      return JSON.parse(record.data) as WorldEntity[];
    } catch {
      return [];
    }
  }

  async saveRelations(relations: WorldRelation[]): Promise<void> {
    const record: SnapshotRecord = {
      id: WM_RELATIONS_KEY,
      data: JSON.stringify(relations),
      updatedAt: Date.now(),
    };
    await saveRecord("config", record as any);
  }

  async loadRelations(): Promise<WorldRelation[]> {
    try {
      const record = await getRecord<SnapshotRecord>("config", WM_RELATIONS_KEY);
      if (!record?.data) return [];
      return JSON.parse(record.data) as WorldRelation[];
    } catch {
      return [];
    }
  }

  async saveBeliefs(beliefs: WorldBelief[]): Promise<void> {
    const record: SnapshotRecord = {
      id: WM_BELIEFS_KEY,
      data: JSON.stringify(beliefs),
      updatedAt: Date.now(),
    };
    await saveRecord("config", record as any);
  }

  async loadBeliefs(): Promise<WorldBelief[]> {
    try {
      const record = await getRecord<SnapshotRecord>("config", WM_BELIEFS_KEY);
      if (!record?.data) return [];
      return JSON.parse(record.data) as WorldBelief[];
    } catch {
      return [];
    }
  }
}

export const worldModelStateStore = new WorldModelStateStore();
