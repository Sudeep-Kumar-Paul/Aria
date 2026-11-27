/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { eventBus } from "../agent/event-bus";
import type { WorldEntity, EntityCategory, EpistemicStatus } from "./entities";
import { RelationshipGraph, type WorldRelation, type RelationPredicate } from "./relationships";
import { BeliefStore, type WorldBelief } from "./beliefs";
import { InferenceEngine } from "./inference";
import { worldModelStateStore } from "./state";
import { exportSnapshot, importSnapshot } from "./serialization";
import { getPlatform } from "../platform";

/**
 * Central World Model Coordinator for ARIA.
 * 
 * Represents people, devices, applications, files, projects, goals, and system states
 * with epistemic tags (FACT, INFERENCE, ASSUMPTION, HYPOTHESIS, UNKNOWN) and explicit provenance.
 */
export class WorldModel {
  private entities = new Map<string, WorldEntity>();
  public graph = new RelationshipGraph();
  public beliefs = new BeliefStore();
  public inference = new InferenceEngine();
  private initialized = false;

  constructor() {
    this.setupEventListeners();
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    // Load persisted state
    try {
      const savedEntities = await worldModelStateStore.loadEntities();
      for (const e of savedEntities) {
        this.entities.set(e.id, e);
      }

      const savedRelations = await worldModelStateStore.loadRelations();
      for (const r of savedRelations) {
        this.graph.add(r);
      }

      const savedBeliefs = await worldModelStateStore.loadBeliefs();
      for (const b of savedBeliefs) {
        this.beliefs.set(b);
      }
    } catch (err) {
      console.warn("[WorldModel] Initial state load warning:", err);
    }

    // Seed baseline entities if empty
    this.seedBaselineEntities();
  }

  // ── Entity Management ──────────────────────────────────────────────────────

  upsertEntity(
    id: string,
    name: string,
    category: EntityCategory,
    status: EpistemicStatus = "FACT",
    confidence = 1.0,
    source = "system",
    attributes: Record<string, unknown> = {}
  ): WorldEntity {
    const existing = this.entities.get(id);
    const entity: WorldEntity = {
      id,
      name,
      category,
      epistemicStatus: status,
      confidence,
      source,
      attributes: { ...(existing?.attributes || {}), ...attributes },
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };

    this.entities.set(id, entity);
    this.saveDebounced();
    return entity;
  }

  getEntity(id: string): WorldEntity | undefined {
    return this.entities.get(id);
  }

  getEntitiesByCategory(category: EntityCategory): WorldEntity[] {
    return Array.from(this.entities.values()).filter((e) => e.category === category);
  }

  getAllEntities(): WorldEntity[] {
    return Array.from(this.entities.values());
  }

  removeEntity(id: string): boolean {
    const deleted = this.entities.delete(id);
    if (deleted) {
      this.saveDebounced();
    }
    return deleted;
  }

  // ── Relation Management ───────────────────────────────────────────────────

  addRelation(
    sourceId: string,
    predicate: RelationPredicate,
    targetId: string,
    confidence = 1.0,
    status: EpistemicStatus = "FACT",
    metadata: Record<string, unknown> = {}
  ): WorldRelation {
    const id = `rel_${sourceId}_${predicate}_${targetId}`;
    const relation: WorldRelation = {
      id,
      sourceId,
      predicate,
      targetId,
      confidence,
      epistemicStatus: status,
      metadata,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.graph.add(relation);
    this.saveDebounced();
    return relation;
  }

  // ── Belief Management ─────────────────────────────────────────────────────

  assertBelief(
    subject: string,
    predicate: string,
    object: unknown,
    status: EpistemicStatus = "FACT",
    confidence = 1.0,
    source = "observation",
    evidenceIds: string[] = []
  ): WorldBelief {
    const id = `bel_${subject}_${predicate}`;
    const belief: WorldBelief = {
      id,
      subject,
      predicate,
      object,
      status,
      confidence,
      source,
      evidenceIds,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastVerifiedAt: Date.now(),
    };

    this.beliefs.set(belief);
    this.saveDebounced();
    return belief;
  }

  // ── Persistence & Snapshots ───────────────────────────────────────────────

  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveDebounced(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void this.persistState();
    }, 2000);
  }

  private async persistState(): Promise<void> {
    try {
      await worldModelStateStore.saveEntities(this.getAllEntities());
      await worldModelStateStore.saveRelations(this.graph.getAll());
      await worldModelStateStore.saveBeliefs(this.beliefs.getAll());
    } catch (err) {
      console.warn("[WorldModel] Persistence failed:", err);
    }
  }

  getSnapshotJson(): string {
    return exportSnapshot(
      this.getAllEntities(),
      this.graph.getAll(),
      this.beliefs.getAll()
    );
  }

  loadSnapshotJson(jsonStr: string): void {
    const snapshot = importSnapshot(jsonStr);
    this.entities.clear();
    this.graph.clear();
    this.beliefs.clear();

    for (const e of snapshot.entities) this.entities.set(e.id, e);
    for (const r of snapshot.relations) this.graph.add(r);
    for (const b of snapshot.beliefs) this.beliefs.set(b);
    this.saveDebounced();
  }

  // ── Seed Baseline ─────────────────────────────────────────────────────────

  private seedBaselineEntities(): void {
    // Primary User
    if (!this.entities.has("user_primary")) {
      this.upsertEntity("user_primary", "User", "person", "FACT", 1.0, "system", {
        isPrimaryUser: true,
      });
    }

    // Current Device
    const platform = getPlatform();
    const deviceId = `device_${platform}`;
    if (!this.entities.has(deviceId)) {
      this.upsertEntity(deviceId, `${platform.toUpperCase()} Host`, "device", "FACT", 1.0, "system", {
        platform,
        isCurrentDevice: true,
        isOnline: true,
      });
      this.addRelation("user_primary", "owns", deviceId);
    }
  }

  // ── Event Bus Integration ─────────────────────────────────────────────────

  private setupEventListeners(): void {
    eventBus.on("TOOL_RESULT", (event) => {
      const { name, response, success } = event.data as { name: string; response: any; success: boolean };
      if (!success) return;

      // Update world model on file creation
      if (name === "createLocalFile" && response?.filename) {
        const fileId = `file_${response.filename}`;
        this.upsertEntity(fileId, response.filename, "file", "FACT", 1.0, "tool:createLocalFile", {
          path: response.filename,
        });
        this.addRelation("device_windows", "contains", fileId);
      }

      // Update world model on active app launch
      if (name === "openSystemApp" && response?.target) {
        const appId = `app_${response.target}`;
        this.upsertEntity(appId, response.target, "application", "FACT", 0.95, "tool:openSystemApp", {
          processName: response.target,
          isRunning: true,
          isFocused: true,
        });
        this.addRelation("user_primary", "uses", appId);
      }
    });

    eventBus.on("ACTIVE_WINDOW_CHANGED", (event) => {
      const { app, title } = event.data as { app: string; title: string };
      if (app) {
        const appId = `app_${app.toLowerCase()}`;
        this.upsertEntity(appId, app, "application", "FACT", 0.98, "perception:active_window", {
          processName: app,
          windowTitle: title,
          isFocused: true,
        });
        this.addRelation("user_primary", "uses", appId);
      }
    });
  }
}

export const worldModel = new WorldModel();
void worldModel.init();
