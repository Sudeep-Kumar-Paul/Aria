/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { eventBus } from "./event-bus";
import { loadAgentConfig } from "./config";
import { contextEngine } from "./context-engine";
import { taskManager } from "./task-manager";
import { planner } from "./planner";
import { hierarchicalPlanner } from "./hierarchical-planner";
import { worker } from "./workers";
import { verifier } from "./verification";
import { recoveryEngine } from "./recovery";
import { proactiveEngine } from "./proactive";
import { memoryManager } from "./memory";
import { memoryConsolidationPipeline } from "./memory/consolidation";
import { selfCritiqueEngine } from "./self-critique";
import { experienceLearningEngine } from "./experience-learning";
import { skillBuilder } from "../skills/skill-builder";
import { skillRegistry } from "../skills/skill-registry";
import { selfImprovementEngine } from "./self-improvement";
import { worldModel } from "../world-model";
import { capabilityManager, capabilityLearningEngine } from "../capabilities";
import type { AgentTask, AgentPlan, CurrentContext } from "./types";

/**
 * Continuous Intelligence Agent Loop.
 * 
 * Drives the complete cognitive loop:
 * OBSERVE → UNDERSTAND → BUILD WORLD MODEL → REMEMBER → REASON →
 * GENERATE HYPOTHESES → PLAN → ACT → OBSERVE RESULT → VERIFY →
 * CRITIQUE → RECOVER/REPLAN → GENERALIZE → LEARN → UPDATE WORLD MODEL → CONTINUE
 */
export class AgentLoop {
  private isRunning = false;
  private isPaused = false;
  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private currentExecutingTaskId: string | null = null;
  private toolExecutor: ((tool: string, args: Record<string, unknown>) => Promise<unknown>) | null = null;
  private lastConsolidationTime = 0;

  constructor() {
    this.setupEventListeners();
  }

  setToolExecutor(fn: (tool: string, args: Record<string, unknown>) => Promise<unknown>) {
    this.toolExecutor = fn;
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.isPaused = false;
    void capabilityManager.initialize();
    capabilityLearningEngine.startListening();
    eventBus.emit("AGENT_STARTED", {}, "agent-loop");
    console.log("[AgentLoop] Continuous intelligence cycle started.");
    this.scheduleNextTick(100);
  }

  pause(): void {
    this.isPaused = true;
    worker.pause();
    eventBus.emit("AGENT_PAUSED", {}, "agent-loop");
    console.log("[AgentLoop] Agent paused.");
  }

  resume(): void {
    if (!this.isRunning) {
      this.start();
      return;
    }
    this.isPaused = false;
    worker.resume();
    console.log("[AgentLoop] Agent resumed.");
    this.scheduleNextTick(100);
  }

  emergencyStop(): void {
    console.warn("[AgentLoop] EMERGENCY STOP TRIGGERED!");
    this.isPaused = true;
    this.isRunning = false;
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
    worker.stop();
    if (this.currentExecutingTaskId) {
      void taskManager.cancelTask(this.currentExecutingTaskId);
      this.currentExecutingTaskId = null;
    }
    eventBus.emit("EMERGENCY_STOP", { timestamp: Date.now() }, "agent-loop");
    eventBus.emit("AGENT_STOPPED", {}, "agent-loop");
  }

  get active(): boolean {
    return this.isRunning && !this.isPaused;
  }

  // ── Core Cycle Step ────────────────────────────────────────────────────────

  private async tick(): Promise<void> {
    if (!this.isRunning || this.isPaused) return;

    try {
      // 1. OBSERVE & UNDERSTAND: Update contextual perception
      const context = await contextEngine.update();

      // 2. CHECK GOALS & ACTIVE TASKS
      const activeTasks = await taskManager.getActiveTasks();
      
      if (activeTasks.length > 0 && !this.currentExecutingTaskId) {
        const taskToRun = activeTasks.sort((a, b) => {
          const pRank = { critical: 4, high: 3, medium: 2, low: 1 };
          return pRank[b.priority] - pRank[a.priority];
        })[0];

        await this.processTask(taskToRun, context);
      }

      // 3. PROACTIVE INTELLIGENCE
      const opportunities = proactiveEngine.evaluate(context);
      for (const opp of opportunities) {
        if (!opp.actedUpon && proactiveEngine.shouldPresentSuggestion(opp, context)) {
          if (opp.recommendedAction === "suggest" && opp.suggestedGoal) {
            proactiveEngine.markActed(opp.id);
            eventBus.emit("NOTIFICATION_SENT", {
              title: "Aria Suggestion",
              body: opp.description,
              suggestedGoal: opp.suggestedGoal,
            }, "agent-loop");
          }
        }
      }

      // 4. PERIODIC MEMORY CONSOLIDATION (every 60s)
      const now = Date.now();
      if (now - this.lastConsolidationTime > 60_000) {
        this.lastConsolidationTime = now;
        void memoryConsolidationPipeline.consolidate();
      }

    } catch (err) {
      console.error("[AgentLoop] Error in cycle tick:", err);
    } finally {
      const config = loadAgentConfig();
      const delay = this.currentExecutingTaskId
        ? config.activeHeartbeatMs
        : config.idleHeartbeatMs;

      this.scheduleNextTick(delay);
    }
  }

  /**
   * Orchestrates the planning, execution, verification, critique, and learning for a task.
   */
  private async processTask(task: AgentTask, context: CurrentContext): Promise<void> {
    this.currentExecutingTaskId = task.id;
    contextEngine.setTaskId(task.id);
    contextEngine.setGoal(task.goal);

    try {
      // Plan task using Hierarchical Planner if pending
      let plan: AgentPlan | undefined;
      if (task.status === "pending" || !task.planId) {
        await taskManager.transitionTask(task.id, "planning");
        plan = await hierarchicalPlanner.planTask(task);
        await taskManager.updateTask(task.id, { planId: plan.id });
        await taskManager.transitionTask(task.id, "running");
      } else if (task.planId) {
        plan = await planner.getPlan(task.planId);
      }

      if (!plan || plan.status !== "active") {
        this.currentExecutingTaskId = null;
        return;
      }

      const nextStep = planner.getNextStep(plan);
      if (!nextStep) {
        // Plan complete! Verify and mark done
        await taskManager.transitionTask(task.id, "verifying");
        await taskManager.completeTask(task.id, { completedAt: Date.now() });

        // CRITIQUE & LEARN
        const critique = selfCritiqueEngine.evaluateTask(task, plan);
        const toolsUsed = plan.steps.map((s) => s.tool);
        experienceLearningEngine.learnFromTask(task.goal, toolsUsed);

        // Extract reusable skill if high efficiency
        if (critique.efficiencyScore >= 0.8 && toolsUsed.length >= 2) {
          const newSkill = skillBuilder.synthesizeFromPlan(
            `Automate ${task.goal.slice(0, 30)}`,
            task.goal,
            plan
          );
          void skillRegistry.registerSkill(newSkill);
          selfImprovementEngine.propose(
            `New Skill: ${newSkill.name}`,
            "skill_proposal",
            `Synthesized automated skill from verified task ${task.id}`,
            `Task completed with efficiency ${critique.efficiencyScore.toFixed(2)}`,
            critique.lessonsLearned
          );
        }

        // Record episodic memory & update World Model
        await memoryManager.episodic.recordOutcome(task.goal, "Success", true, {
          taskId: task.id,
          efficiency: critique.efficiencyScore,
        });

        worldModel.assertBelief(
          `task_${task.id}`,
          "status",
          "completed",
          "FACT",
          1.0,
          "agent_loop:completion",
          [task.id]
        );

        contextEngine.clearTaskId();
        contextEngine.clearGoal();
        this.currentExecutingTaskId = null;
        return;
      }

      const isDynamicApiTool = nextStep.tool.startsWith("api_");
      if (!this.toolExecutor && !isDynamicApiTool) {
        console.warn("[AgentLoop] No tool executor registered; waiting for live session or API bridge.");
        return;
      }

      const stepExecutor = async (tool: string, args: Record<string, unknown>) => {
        if (tool.startsWith("api_")) {
          const res = await capabilityManager.executeDynamicTool(tool, args);
          if (!res.success) {
            throw new Error(res.error || "Dynamic API call failed");
          }
          return res.data;
        }
        if (this.toolExecutor) {
          return this.toolExecutor(tool, args);
        }
        throw new Error(`No executor registered for tool ${tool}`);
      };

      // Dispatch to background worker
      worker.enqueue({
        task,
        plan,
        step: nextStep,
        executor: stepExecutor,
        retries: 0,
        onComplete: async (result) => {
          const verification = await verifier.verify(nextStep.verificationMethod, result, nextStep.verificationTarget);
          if (verification.verified) {
            await planner.completeStep(plan!, nextStep.order, result);
          } else {
            console.warn(`[AgentLoop] Step verification failed: ${verification.evidence}`);
            const recovery = recoveryEngine.analyze(verification.evidence, task, nextStep, task.attempts);
            recoveryEngine.logRecovery(task.id, nextStep.description, recovery);

            if (recovery.action === "retry") {
              await taskManager.retryTask(task.id);
            } else if (recovery.action === "fallback" && nextStep.fallbackStepId) {
              await planner.failStep(plan!, nextStep.order, verification.evidence);
            } else {
              // Replan dynamically using Hierarchical Planner
              await hierarchicalPlanner.replan(plan!, nextStep.order, verification.evidence);
            }
          }
          this.currentExecutingTaskId = null;
        },
        onFail: async (error) => {
          const recovery = recoveryEngine.analyze(error, task, nextStep, task.attempts);
          recoveryEngine.logRecovery(task.id, nextStep.description, recovery);

          if (recovery.action === "retry") {
            await taskManager.retryTask(task.id);
          } else {
            // Attempt hierarchical replan before failing outright
            try {
              await hierarchicalPlanner.replan(plan!, nextStep.order, error);
            } catch {
              await planner.failStep(plan!, nextStep.order, error);
              await taskManager.failTask(task.id, error);
              selfCritiqueEngine.evaluateTask(task, plan);
              await memoryManager.episodic.recordError(task.goal, error, recovery.action);
            }
          }
          this.currentExecutingTaskId = null;
        },
      });

    } catch (err: any) {
      console.error(`[AgentLoop] Failure executing task ${task.id}:`, err);
      await taskManager.failTask(task.id, err?.message || String(err));
      this.currentExecutingTaskId = null;
    }
  }

  private scheduleNextTick(delayMs: number): void {
    if (this.loopTimer) clearTimeout(this.loopTimer);
    if (!this.isRunning || this.isPaused) return;

    this.loopTimer = setTimeout(() => {
      void this.tick();
    }, delayMs);
  }

  private setupEventListeners(): void {
    eventBus.on("TASK_CREATED", () => {
      if (this.isRunning && !this.isPaused && !this.currentExecutingTaskId) {
        this.scheduleNextTick(100);
      }
    });

    eventBus.on("EMERGENCY_STOP", () => {
      this.emergencyStop();
    });
  }

  destroy(): void {
    this.emergencyStop();
  }
}

export const agentLoop = new AgentLoop();
