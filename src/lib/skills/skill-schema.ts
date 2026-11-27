/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface SkillParameter {
  name: string;
  type: "string" | "number" | "boolean";
  description: string;
  required: boolean;
  default?: unknown;
}

export interface SkillActionStep {
  stepIndex: number;
  tool: string;
  argTemplate: Record<string, string>; // e.g. { filename: "${filePath}" }
  description: string;
}

/**
 * Reusable dynamic skill definition synthesized from repeated successful workflows.
 */
export interface AcquiredSkill {
  id: string;
  name: string;
  version: number;
  description: string;
  preconditions: string[];
  parameters: SkillParameter[];
  actions: SkillActionStep[];
  expectedOutcomes: string[];
  verificationMethod: "tool_result" | "file_exists" | "screen_check" | "none";
  requiredPermissions: string[];
  confidence: number;
  executionCount: number;
  successRate: number;
  provenanceTaskIds: string[];
  createdAt: number;
  updatedAt: number;
}
