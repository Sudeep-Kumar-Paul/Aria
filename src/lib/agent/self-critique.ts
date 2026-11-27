/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AgentTask, AgentPlan } from "./types";

export interface CritiqueReport {
  taskId: string;
  goal: string;
  goalAchieved: boolean;
  efficiencyScore: number;     // 0.0 to 1.0 (steps succeeded / total steps)
  redundantSteps: string[];
  invalidatedAssumptions: string[];
  toolAnomalies: string[];
  recommendation: string;
  lessonsLearned: string[];
  timestamp: number;
}

/**
 * Self-Critique Engine.
 * Evaluates plan execution retrospectively to extract actionable insights.
 */
export class SelfCritiqueEngine {
  private critiqueHistory: CritiqueReport[] = [];

  /**
   * Evaluate a completed or failed task.
   */
  evaluateTask(task: AgentTask, plan?: AgentPlan): CritiqueReport {
    const steps = plan?.steps || [];
    const completedSteps = steps.filter((s) => s.status === "completed").length;
    const failedSteps = steps.filter((s) => s.status === "failed").length;

    const efficiencyScore = steps.length > 0 ? completedSteps / steps.length : 0.8;
    const goalAchieved = task.status === "completed" && task.verified;

    const toolAnomalies: string[] = [];
    const redundantSteps: string[] = [];
    const lessons: string[] = [];

    // Check for repetitive steps
    const toolsUsed = steps.map((s) => s.tool);
    const duplicates = toolsUsed.filter((item, index) => toolsUsed.indexOf(item) !== index);
    if (duplicates.length > 0) {
      redundantSteps.push(`Repeated tool calls detected: ${duplicates.join(", ")}`);
    }

    if (failedSteps > 0) {
      toolAnomalies.push(`${failedSteps} plan steps failed during execution.`);
      lessons.push(`Pre-check prerequisites for failed tool actions before execution.`);
    }

    if (goalAchieved) {
      lessons.push(`Successful strategy for "${task.goal}" verified with efficiency ${efficiencyScore.toFixed(2)}.`);
    }

    const report: CritiqueReport = {
      taskId: task.id,
      goal: task.goal,
      goalAchieved,
      efficiencyScore,
      redundantSteps,
      invalidatedAssumptions: task.errorLog.map((e) => e.error),
      toolAnomalies,
      recommendation: goalAchieved
        ? "Strategy valid: candidates for reusable skill extraction."
        : "Strategy failed: diagnose prerequisites and update causal model.",
      lessonsLearned: lessons,
      timestamp: Date.now(),
    };

    this.critiqueHistory.unshift(report);
    if (this.critiqueHistory.length > 50) this.critiqueHistory.length = 50;

    return report;
  }

  getHistory(): CritiqueReport[] {
    return [...this.critiqueHistory];
  }
}

export const selfCritiqueEngine = new SelfCritiqueEngine();
