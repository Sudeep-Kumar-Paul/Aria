/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { saveRecord, getAllRecords, deleteRecord } from "../state";
import type { MemoryEntry } from "../types";

/**
 * Preference learning memory.
 */
export class PreferenceMemory {
  /**
   * Stores or updates a preference.
   */
  async recordPreference(key: string, value: any, confidence: number, context?: string): Promise<void> {
    const existing = await this.getPreferenceEntry(key);
    
    if (existing) {
      existing.content = JSON.stringify(value);
      const prevConfidence = Number(existing.metadata?.confidence ?? existing.relevance ?? 0.5);
      const newConfidence = Math.min(1, prevConfidence + confidence * 0.2);
      const obsCount = Number(existing.metadata?.observationCount ?? 1) + 1;

      existing.relevance = newConfidence;
      existing.lastAccessedAt = Date.now();
      existing.accessCount += 1;
      existing.metadata = {
        ...existing.metadata,
        key,
        confidence: newConfidence,
        observationCount: obsCount,
        context: context || existing.metadata?.context,
      };
      await saveRecord("memories", existing);
    } else {
      const entry: MemoryEntry = {
        id: `pref_${key}`,
        store: "preference",
        content: JSON.stringify(value),
        tags: ["preference", key],
        metadata: {
          key,
          confidence,
          observationCount: 1,
          context,
        },
        relevance: confidence,
        createdAt: Date.now(),
        lastAccessedAt: Date.now(),
        accessCount: 1,
      };
      await saveRecord("memories", entry);
    }
  }

  /**
   * Internal helper to get a preference entry.
   */
  private async getPreferenceEntry(key: string): Promise<MemoryEntry | undefined> {
    const all = await getAllRecords<MemoryEntry>("memories");
    return all.find((e) => e.store === "preference" && (e.metadata?.key === key || e.id === `pref_${key}`));
  }

  /**
   * Get the preference value and confidence for a key.
   */
  async getPreference(key: string): Promise<{ value: any; confidence: number } | null> {
    const entry = await this.getPreferenceEntry(key);
    if (!entry) return null;
    
    try {
      return {
        value: JSON.parse(entry.content),
        confidence: Number(entry.metadata?.confidence ?? entry.relevance ?? 0),
      };
    } catch {
      return null;
    }
  }

  /**
   * Get all preferences.
   */
  async getAllPreferences(): Promise<MemoryEntry[]> {
    const all = await getAllRecords<MemoryEntry>("memories");
    return all.filter((e) => e.store === "preference");
  }

  /**
   * Reduce confidence of all preferences by factor.
   */
  async decayConfidence(factor: number): Promise<void> {
    const all = await this.getAllPreferences();
    for (const entry of all) {
      const current = Number(entry.metadata?.confidence ?? entry.relevance ?? 0);
      const decayed = Math.max(0, current * factor);
      entry.relevance = decayed;
      entry.metadata = {
        ...entry.metadata,
        confidence: decayed,
      };
      await saveRecord("memories", entry);
    }
  }

  /**
   * Delete a preference.
   */
  async removePreference(key: string): Promise<void> {
    const entry = await this.getPreferenceEntry(key);
    if (entry) {
      await deleteRecord("memories", entry.id);
    }
  }
}
