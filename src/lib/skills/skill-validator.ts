/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AcquiredSkill } from "./skill-schema";

export interface SkillValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Skill Validator ensuring newly proposed skills comply with safety and security standards.
 */
export class SkillValidator {
  validate(skill: AcquiredSkill): SkillValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!skill.name || skill.name.trim().length === 0) {
      errors.push("Skill must have a non-empty name.");
    }

    if (skill.actions.length === 0) {
      errors.push("Skill must contain at least one action step.");
    }

    // Check for risky commands inside skill action steps
    for (const act of skill.actions) {
      if (act.tool === "executeShellCommand") {
        warnings.push(`Step ${act.stepIndex} invokes raw shell execution; requires user permission check.`);
      }
      if (act.tool === "deleteLocalFile") {
        warnings.push(`Step ${act.stepIndex} performs destructive file deletion.`);
      }
    }

    if (skill.confidence < 0.5) {
      warnings.push("Skill confidence is below initial threshold (< 0.50).");
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }
}

export const skillValidator = new SkillValidator();
