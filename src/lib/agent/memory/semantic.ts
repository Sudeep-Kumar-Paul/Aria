/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { saveRecord, getRecord, getAllRecords, deleteRecord } from "../state";
import type { MemoryEntry } from "../types";

/**
 * Semantic memory for stable knowledge and facts.
 */
export class SemanticMemory {
  /**
   * Store a fact.
   */
  async addFact(content: string, tags: string[] = [], metadata: Record<string, unknown> = {}): Promise<void> {
    const entry: MemoryEntry = {
      id: crypto.randomUUID(),
      store: "semantic",
      content,
      tags,
      metadata,
      relevance: 1.0,
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      accessCount: 1,
    };
    await saveRecord("memories", entry);
  }

  /**
   * Retrieve by id.
   */
  async getFact(id: string): Promise<MemoryEntry | undefined> {
    const entry = await getRecord<MemoryEntry>("memories", id);
    if (entry && entry.store === "semantic") {
      return entry;
    }
    return undefined;
  }

  /**
   * Text search through facts (substring match).
   */
  async search(query: string, limit = 10): Promise<MemoryEntry[]> {
    const all = await getAllRecords<MemoryEntry>("memories");
    const semantic = all.filter((e) => e.store === "semantic");
    const lowerQuery = query.toLowerCase();
    
    return semantic
      .filter((e) => e.content.toLowerCase().includes(lowerQuery))
      .sort((a, b) => (b.accessCount || 0) - (a.accessCount || 0))
      .slice(0, limit);
  }

  /**
   * Get facts by tag.
   */
  async getByTag(tag: string, limit = 10): Promise<MemoryEntry[]> {
    const all = await getAllRecords<MemoryEntry>("memories");
    return all
      .filter((e) => e.store === "semantic" && Array.isArray(e.tags) && e.tags.includes(tag))
      .sort((a, b) => (b.accessCount || 0) - (a.accessCount || 0))
      .slice(0, limit);
  }

  /**
   * Increase access count and update lastAccessedAt.
   */
  async reinforce(id: string): Promise<void> {
    const entry = await this.getFact(id);
    if (entry) {
      entry.accessCount = (entry.accessCount || 0) + 1;
      entry.lastAccessedAt = Date.now();
      await saveRecord("memories", entry);
    }
  }

  /**
   * Get all facts.
   */
  async getAll(limit = 50): Promise<MemoryEntry[]> {
    const all = await getAllRecords<MemoryEntry>("memories");
    return all
      .filter((e) => e.store === "semantic")
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  /**
   * Delete a fact.
   */
  async removeFact(id: string): Promise<void> {
    const entry = await this.getFact(id);
    if (entry) {
      await deleteRecord("memories", id);
    }
  }

  /**
   * Keep only top-relevance entries.
   */
  async prune(maxEntries = 500): Promise<void> {
    const all = await getAllRecords<MemoryEntry>("memories");
    const semantic = all
      .filter((e) => e.store === "semantic")
      .sort((a, b) => (b.accessCount || 0) - (a.accessCount || 0));

    if (semantic.length > maxEntries) {
      const toRemove = semantic.slice(maxEntries);
      for (const entry of toRemove) {
        await deleteRecord("memories", entry.id);
      }
    }
  }
}
