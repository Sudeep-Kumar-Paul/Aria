/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AcquiredSkill } from "./skill-schema";
import { saveRecord, getRecord, getAllRecords } from "../agent/state";

const SKILLS_KEY_PREFIX = "skill_entry_";

/**
 * Registry storing verified reusable skills.
 */
export class SkillRegistry {
  private inMemorySkills = new Map<string, AcquiredSkill>();

  constructor() {
    this.seedBaselineSkills();
  }

  async registerSkill(skill: AcquiredSkill): Promise<void> {
    this.inMemorySkills.set(skill.id, skill);
    // Persist as a memory entry to IndexedDB
    await saveRecord("memories", {
      id: `${SKILLS_KEY_PREFIX}${skill.id}`,
      store: "semantic",
      content: JSON.stringify(skill),
      tags: ["skill", skill.name],
      metadata: { skillId: skill.id, version: skill.version },
      relevance: skill.confidence,
      createdAt: skill.createdAt,
      lastAccessedAt: Date.now(),
      accessCount: skill.executionCount,
    });
  }

  getSkill(id: string): AcquiredSkill | undefined {
    return this.inMemorySkills.get(id);
  }

  findSkills(keyword: string): AcquiredSkill[] {
    const lower = keyword.toLowerCase();
    return Array.from(this.inMemorySkills.values()).filter(
      (s) =>
        s.name.toLowerCase().includes(lower) ||
        s.description.toLowerCase().includes(lower) ||
        s.preconditions.some((p) => p.toLowerCase().includes(lower))
    );
  }

  getAllSkills(): AcquiredSkill[] {
    return Array.from(this.inMemorySkills.values());
  }

  recordExecution(id: string, success: boolean): void {
    const skill = this.inMemorySkills.get(id);
    if (!skill) return;

    skill.executionCount += 1;
    const successes = skill.successRate * (skill.executionCount - 1) + (success ? 1 : 0);
    skill.successRate = successes / skill.executionCount;
    skill.confidence = Math.min(0.99, skill.confidence + (success ? 0.05 : -0.1));
    skill.updatedAt = Date.now();
    void this.registerSkill(skill);
  }

  private seedBaselineSkills(): void {
    const baseline: AcquiredSkill = {
      id: "skill_read_and_summarize",
      name: "Locate and Read Project File",
      version: 1,
      description: "Searches for a specific file by pattern, reads its contents, and verifies",
      preconditions: ["Windows host active", "File read permissions"],
      parameters: [
        { name: "pattern", type: "string", description: "Search query", required: true },
      ],
      actions: [
        {
          stepIndex: 0,
          tool: "findFiles",
          argTemplate: { query: "${pattern}" },
          description: "Search for target file path",
        },
        {
          stepIndex: 1,
          tool: "readLocalFile",
          argTemplate: { filename: "${foundPath}" },
          description: "Read file contents",
        },
      ],
      expectedOutcomes: ["File text content extracted"],
      verificationMethod: "tool_result",
      requiredPermissions: ["filesystem.read"],
      confidence: 0.95,
      executionCount: 12,
      successRate: 0.92,
      provenanceTaskIds: ["task_init_1"],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.inMemorySkills.set(baseline.id, baseline);
  }
}

export const skillRegistry = new SkillRegistry();
