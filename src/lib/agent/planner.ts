/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AgentPlan, PlanStep, AgentTask } from "./types";
import { eventBus } from "./event-bus";
import { saveRecord, getRecord } from "./state";

// ─── Plan ID Generator ──────────────────────────────────────────────────────

function planId(): string {
  return `plan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function stepId(): string {
  return `step_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ─── Planner ────────────────────────────────────────────────────────────────

/**
 * Decomposes high-level task goals into ordered execution steps.
 *
 * Plans are persisted in IndexedDB and emitted via the event bus.
 * Each step specifies the tool, arguments, expected outcome, verification
 * method, and fallback. Plans are adaptive — they can be replanned when
 * environment changes or a step fails.
 */
export class Planner {
  /**
   * Create a plan for a task by decomposing its goal into steps.
   *
   * For simple single-tool tasks, this generates a 1-step plan.
   * For complex goals, it creates multi-step plans with verification.
   */
  async createPlan(task: AgentTask): Promise<AgentPlan> {
    const steps = this.decompose(task.goal, task.requiredTools);

    const plan: AgentPlan = {
      id: planId(),
      taskId: task.id,
      goal: task.goal,
      steps,
      currentStepIndex: 0,
      status: "active",
      createdAt: Date.now(),
      revisionCount: 0,
    };

    await saveRecord("plans", plan);

    eventBus.emit("PLAN_CREATED", {
      planId: plan.id,
      taskId: task.id,
      goal: plan.goal,
      stepCount: steps.length,
    }, "planner");

    return plan;
  }

  /**
   * Break a goal string into ordered plan steps.
   *
   * Uses pattern matching to identify common goal structures and map them
   * to the appropriate tool sequences. Falls back to a single
   * executeShellCommand step for unrecognised goals.
   */
  private decompose(goal: string, requiredTools: string[]): PlanStep[] {
    const lowerGoal = goal.toLowerCase();
    const steps: PlanStep[] = [];

    // ── Pattern: File operations ────────────────────────────────────────
    if (lowerGoal.includes("create") && (lowerGoal.includes("file") || lowerGoal.includes("folder"))) {
      if (lowerGoal.includes("folder") || lowerGoal.includes("directory")) {
        steps.push(this.makeStep(0, "Create folder", "createLocalFolder", {}, "none"));
      } else {
        steps.push(this.makeStep(0, "Create file", "createLocalFile", {}, "file_exists"));
      }
    }
    // ── Pattern: Open app / URL ─────────────────────────────────────────
    else if (lowerGoal.includes("open")) {
      steps.push(this.makeStep(0, "Open application or URL", "openSystemApp", {}, "process_check"));
    }
    // ── Pattern: Read then edit file ────────────────────────────────────
    else if (lowerGoal.includes("edit") || lowerGoal.includes("modify") || lowerGoal.includes("update")) {
      steps.push(this.makeStep(0, "Read current file contents", "readLocalFile", {}, "tool_result"));
      steps.push(this.makeStep(1, "Apply edits to file", "editLocalFile", {}, "file_exists"));
    }
    // ── Pattern: Find then act ──────────────────────────────────────────
    else if (lowerGoal.includes("find") || lowerGoal.includes("search") || lowerGoal.includes("locate")) {
      steps.push(this.makeStep(0, "Search for target", "findFiles", {}, "tool_result"));
    }
    // ── Pattern: YouTube / music ────────────────────────────────────────
    else if (lowerGoal.includes("play") || lowerGoal.includes("music") || lowerGoal.includes("video") || lowerGoal.includes("youtube")) {
      steps.push(this.makeStep(0, "Play media", "playYouTubeVideo", {}, "tool_result"));
    }
    // ── Pattern: WhatsApp ───────────────────────────────────────────────
    else if (lowerGoal.includes("whatsapp") || lowerGoal.includes("message") || lowerGoal.includes("send")) {
      steps.push(this.makeStep(0, "Send WhatsApp message", "sendWhatsAppMessage", {}, "tool_result"));
    }
    // ── Pattern: Screenshot / screen ────────────────────────────────────
    else if (lowerGoal.includes("screenshot") || lowerGoal.includes("screen") || lowerGoal.includes("capture")) {
      steps.push(this.makeStep(0, "Capture screen", "captureScreen", {}, "tool_result"));
    }
    // ── Pattern: Volume / media control ─────────────────────────────────
    else if (lowerGoal.includes("volume") || lowerGoal.includes("mute") || lowerGoal.includes("unmute")) {
      steps.push(this.makeStep(0, "Adjust volume", "adjustVolume", {}, "tool_result"));
    }
    // ── Pattern: Device control ─────────────────────────────────────────
    else if (lowerGoal.includes("flashlight") || lowerGoal.includes("brightness") || lowerGoal.includes("lock") || lowerGoal.includes("sleep") || lowerGoal.includes("battery")) {
      steps.push(this.makeStep(0, "Control device", "controlDevice", {}, "tool_result"));
    }
    // ── Pattern: Shell command ──────────────────────────────────────────
    else if (lowerGoal.includes("run") || lowerGoal.includes("execute") || lowerGoal.includes("command") || lowerGoal.includes("terminal")) {
      steps.push(this.makeStep(0, "Execute shell command", "executeShellCommand", {}, "tool_result"));
    }
    // ── Pattern: Notification / reminder ────────────────────────────────
    else if (lowerGoal.includes("remind") || lowerGoal.includes("notify") || lowerGoal.includes("notification") || lowerGoal.includes("alert")) {
      steps.push(this.makeStep(0, "Send notification", "sendNotification", {}, "tool_result"));
    }
    // ── Fallback: use requiredTools or generic ──────────────────────────
    else {
      if (requiredTools.length > 0) {
        requiredTools.forEach((tool, i) => {
          steps.push(this.makeStep(i, `Execute ${tool}`, tool, {}, "tool_result"));
        });
      } else {
        steps.push(this.makeStep(0, goal, "executeShellCommand", {}, "tool_result"));
      }
    }

    // Add verification step for multi-step plans
    if (steps.length > 1) {
      steps.push(
        this.makeStep(steps.length, "Verify outcome", "captureScreen", {}, "tool_result", false)
      );
    }

    return steps;
  }

  /** Build a PlanStep with sensible defaults. */
  private makeStep(
    order: number,
    description: string,
    tool: string,
    args: Record<string, unknown> = {},
    verificationMethod: PlanStep["verificationMethod"] = "tool_result",
    requiresConfirmation = false,
  ): PlanStep {
    return {
      id: stepId(),
      order,
      description,
      tool,
      args,
      expectedOutcome: `${description} completes successfully`,
      verificationMethod,
      status: "pending",
      requiresConfirmation,
    };
  }

  /**
   * Get a plan by ID from IndexedDB.
   */
  async getPlan(id: string): Promise<AgentPlan | undefined> {
    return getRecord("plans", id) as Promise<AgentPlan | undefined>;
  }

  /**
   * Update a plan's step after execution.
   */
  async completeStep(plan: AgentPlan, stepIndex: number, result: unknown): Promise<AgentPlan> {
    const step = plan.steps[stepIndex];
    if (!step) return plan;

    step.status = "completed";
    step.result = result;
    step.completedAt = Date.now();
    plan.currentStepIndex = stepIndex + 1;

    // Check if all steps are done
    if (plan.currentStepIndex >= plan.steps.length) {
      plan.status = "completed";
    }

    await saveRecord("plans", plan);

    eventBus.emit("PLAN_STEP_COMPLETED", {
      planId: plan.id,
      stepId: step.id,
      stepIndex,
      tool: step.tool,
    }, "planner");

    return plan;
  }

  /**
   * Mark a plan step as failed, triggering fallback or replanning.
   */
  async failStep(plan: AgentPlan, stepIndex: number, error: string): Promise<AgentPlan> {
    const step = plan.steps[stepIndex];
    if (!step) return plan;

    step.status = "failed";
    step.error = error;

    // If there's a fallback step, skip to it
    if (step.fallbackStepId) {
      const fallbackIdx = plan.steps.findIndex((s) => s.id === step.fallbackStepId);
      if (fallbackIdx >= 0) {
        plan.currentStepIndex = fallbackIdx;
        await saveRecord("plans", plan);
        return plan;
      }
    }

    // No fallback — mark plan as failed
    plan.status = "failed";
    await saveRecord("plans", plan);

    eventBus.emit("PLAN_STEP_FAILED", {
      planId: plan.id,
      stepId: step.id,
      stepIndex,
      error,
    }, "planner");

    return plan;
  }

  /**
   * Cancel a plan.
   */
  async cancelPlan(plan: AgentPlan): Promise<AgentPlan> {
    plan.status = "cancelled";
    // Mark remaining pending steps as skipped
    for (const step of plan.steps) {
      if (step.status === "pending") {
        step.status = "skipped";
      }
    }
    await saveRecord("plans", plan);
    return plan;
  }

  /**
   * Get the next step to execute, or undefined if plan is complete.
   */
  getNextStep(plan: AgentPlan): PlanStep | undefined {
    if (plan.status !== "active") return undefined;
    if (plan.currentStepIndex >= plan.steps.length) return undefined;
    return plan.steps[plan.currentStepIndex];
  }
}

/** Singleton planner instance. */
export const planner = new Planner();
