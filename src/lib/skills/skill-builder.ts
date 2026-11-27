/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AgentPlan } from "../agent/types";
import type { AcquiredSkill, SkillActionStep } from "./skill-schema";

function skillId(name: string): string {
  const sanitized = name.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 30);
  return `skill_${sanitized}_${Date.now().toString(36)}`;
}

/**
 * Skill Builder synthesizing reusable parameterized skills from successful plan traces.
 */
export class SkillBuilder {
  /**
   * Synthesize a new skill from a verified plan.
   */
  synthesizeFromPlan(
    skillName: string,
    description: string,
    plan: AgentPlan
  ): AcquiredSkill {
    const actions: SkillActionStep[] = plan.steps.map((step, idx) => ({
      stepIndex: idx,
      tool: step.tool,
      argTemplate: Object.entries(step.args).reduce<Record<string, string>>((acc, [k, v]) => {
        acc[k] = typeof v === "string" ? v : JSON.stringify(v);
        return acc;
      }, {}),
      description: step.description,
    }));

    return {
      id: skillId(skillName),
      name: skillName,
      version: 1,
      description,
      preconditions: ["Required tools available on active platform"],
      parameters: [],
      actions,
      expectedOutcomes: ["Plan steps execute and verify successfully"],
      verificationMethod: "tool_result",
      requiredPermissions: ["computer.control", "filesystem.read"],
      confidence: 0.85,
      executionCount: 1,
      successRate: 1.0,
      provenanceTaskIds: [plan.taskId],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  }
}

export const skillBuilder = new SkillBuilder();
