/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { WorkingMemory } from "./working";
import { EpisodicMemory } from "./episodic";
import { SemanticMemory } from "./semantic";
import { PreferenceMemory } from "./preferences";
import { getAllRecords } from "../state";
import type { MemoryEntry } from "../types";

/**
 * Memory manager that orchestrates all four subsystems.
 */
export class MemoryManager {
  working: WorkingMemory;
  episodic: EpisodicMemory;
  semantic: SemanticMemory;
  preferences: PreferenceMemory;

  constructor() {
    this.working = new WorkingMemory();
    this.episodic = new EpisodicMemory();
    this.semantic = new SemanticMemory();
    this.preferences = new PreferenceMemory();
  }

  /**
   * Searches across all persistent stores.
   */
  async searchAll(query: string, limit = 10): Promise<MemoryEntry[]> {
    const lowerQuery = query.toLowerCase();
    const all = await getAllRecords<MemoryEntry>("memories");
    
    return all
      .filter((e) => e.content.toLowerCase().includes(lowerQuery))
      .sort((a, b) => (b.lastAccessedAt || 0) - (a.lastAccessedAt || 0))
      .slice(0, limit);
  }

  /**
   * Prunes all stores.
   */
  async pruneAll(maxPerStore = 200): Promise<void> {
    this.working.prune();
    await this.episodic.prune(maxPerStore);
    await this.semantic.prune(maxPerStore);
    await this.preferences.decayConfidence(0.9);
  }

  /**
   * Returns counts per store.
   */
  async getStats(): Promise<Record<string, number>> {
    const all = await getAllRecords<MemoryEntry>("memories");
    const workingState = this.working.getState();
    const stats: Record<string, number> = {
      working_conversation: workingState.conversationContext.length,
      working_toolCalls: workingState.recentToolCalls.length,
      episodic: 0,
      semantic: 0,
      preference: 0,
    };
    
    for (const entry of all) {
      if (entry.store) {
        stats[entry.store] = (stats[entry.store] || 0) + 1;
      }
    }
    
    return stats;
  }
}

export const memoryManager = new MemoryManager();
