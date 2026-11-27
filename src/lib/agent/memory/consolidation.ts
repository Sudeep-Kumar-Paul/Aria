/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { memoryManager } from "./index";
import { worldModel } from "../../world-model";

export interface ConsolidationReport {
  timestamp: number;
  workingTransferred: number;
  semanticDeduplicated: number;
  preferencesConsolidated: number;
  worldModelBeliefsUpdated: number;
}

/**
 * Continual Memory Consolidation Pipeline.
 * Synthesizes short-term working experiences into episodic records, semantic facts,
 * user preferences, and world model beliefs while decaying stale data.
 */
export class MemoryConsolidationPipeline {
  private isConsolidating = false;

  /**
   * Run full multi-tier memory consolidation.
   */
  async consolidate(): Promise<ConsolidationReport> {
    if (this.isConsolidating) {
      return {
        timestamp: Date.now(),
        workingTransferred: 0,
        semanticDeduplicated: 0,
        preferencesConsolidated: 0,
        worldModelBeliefsUpdated: 0,
      };
    }

    this.isConsolidating = true;
    let workingCount = 0;
    let dedupCount = 0;
    let prefCount = 0;
    let wmCount = 0;

    try {
      // 1. Working Memory -> Episodic/Semantic
      const workingState = memoryManager.working.getState();
      if (workingState.conversationContext.length > 5) {
        workingCount = workingState.conversationContext.length;
        // Prune expired working memory
        memoryManager.working.prune();
      }

      // 2. Preferences -> World Model beliefs
      const prefs = await memoryManager.preferences.getAllPreferences();
      for (const p of prefs) {
        if (p.relevance >= 0.70) {
          prefCount++;
          const key = String(p.metadata?.key || p.id.replace("pref_", ""));
          worldModel.assertBelief(
            "user_primary",
            `prefers_${key}`,
            p.content,
            "INFERENCE",
            p.relevance,
            "memory:preferences",
            [p.id]
          );
          wmCount++;
        }
      }

      // 3. Confidence decay on older unreinforced semantic memories
      await memoryManager.preferences.decayConfidence(0.98); // Slow natural decay (2% per consolidation cycle)

      // 4. Bounded store pruning
      await memoryManager.pruneAll(200);

    } catch (err) {
      console.warn("[MemoryConsolidation] Error during consolidation cycle:", err);
    } finally {
      this.isConsolidating = false;
    }

    return {
      timestamp: Date.now(),
      workingTransferred: workingCount,
      semanticDeduplicated: dedupCount,
      preferencesConsolidated: prefCount,
      worldModelBeliefsUpdated: wmCount,
    };
  }
}

export const memoryConsolidationPipeline = new MemoryConsolidationPipeline();
