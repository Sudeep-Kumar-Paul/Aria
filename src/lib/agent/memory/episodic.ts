/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { saveRecord, getAllRecords, deleteRecord } from "../state";
import type { MemoryEntry } from "../types";

/**
 * Episodic memory for past task outcomes, decisions, and errors.
 */
export class EpisodicMemory {
  /**
   * Stores a task result.
   */
  async recordOutcome(taskGoal: string, outcome: string, success: boolean, metadata: Record<string, unknown> = {}): Promise<void> {
    const entry: MemoryEntry = {
      id: crypto.randomUUID(),
      store: "episodic",
      content: `Goal: ${taskGoal}\nOutcome: ${outcome}\nSuccess: ${success}`,
      metadata: { ...metadata, taskGoal, outcome, success, type: "outcome" },
      tags: ["outcome", success ? "success" : "failure"],
      relevance: 1.0,
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      accessCount: 1,
    };
    await saveRecord("memories", entry);
  }

  /**
   * Stores a decision and why.
   */
  async recordDecision(context: string, decision: string, reasoning: string): Promise<void> {
    const entry: MemoryEntry = {
      id: crypto.randomUUID(),
      store: "episodic",
      content: `Context: ${context}\nDecision: ${decision}\nReasoning: ${reasoning}`,
      metadata: { context, decision, reasoning, type: "decision" },
      tags: ["decision"],
      relevance: 0.9,
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      accessCount: 1,
    };
    await saveRecord("memories", entry);
  }

  /**
   * Stores an error and how it was resolved.
   */
  async recordError(context: string, error: string, resolution: string): Promise<void> {
    const entry: MemoryEntry = {
      id: crypto.randomUUID(),
      store: "episodic",
      content: `Context: ${context}\nError: ${error}\nResolution: ${resolution}`,
      metadata: { context, error, resolution, type: "error" },
      tags: ["error"],
      relevance: 0.8,
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      accessCount: 1,
    };
    await saveRecord("memories", entry);
  }

  /**
   * Simple text search through stored entries (substring match on content).
   */
  async findSimilar(query: string, limit = 10): Promise<MemoryEntry[]> {
    const all = await getAllRecords<MemoryEntry>("memories");
    const episodic = all.filter((e) => e.store === "episodic");
    const lowerQuery = query.toLowerCase();
    
    return episodic
      .filter((e) => e.content.toLowerCase().includes(lowerQuery))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  /**
   * Gets the most recent entries.
   */
  async getRecent(limit = 10): Promise<MemoryEntry[]> {
    const all = await getAllRecords<MemoryEntry>("memories");
    return all
      .filter((e) => e.store === "episodic")
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  /**
   * Gets entries by tag.
   */
  async getByTag(tag: string, limit = 10): Promise<MemoryEntry[]> {
    const all = await getAllRecords<MemoryEntry>("memories");
    return all
      .filter((e) => e.store === "episodic" && Array.isArray(e.tags) && e.tags.includes(tag))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  /**
   * Keeps only the most recent maxEntries entries.
   */
  async prune(maxEntries = 200): Promise<void> {
    const all = await getAllRecords<MemoryEntry>("memories");
    const episodic = all
      .filter((e) => e.store === "episodic")
      .sort((a, b) => b.createdAt - a.createdAt);

    if (episodic.length > maxEntries) {
      const toRemove = episodic.slice(maxEntries);
      for (const entry of toRemove) {
        await deleteRecord("memories", entry.id);
      }
    }
  }
}
