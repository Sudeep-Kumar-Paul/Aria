/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AgentTask, AgentPlan, PlanStep } from "./types";
import { eventBus } from "./event-bus";
import { saveRecord, getRecord } from "./state";
import { toolRegistry } from "./tool-registry";
import { counterfactualEngine } from "../reasoning/counterfactual";
import { apiDiscovery, capabilityRegistry } from "../capabilities";

export interface CandidateStrategy {
  strategyName: string;
  rationale: string;
  steps: PlanStep[];
  estimatedCost: number;     // e.g. latency / network overhead 0..1
  estimatedRisk: number;     // e.g. safety risk 0..1
  confidence: number;        // probability of success 0..1
  compositeScore: number;    // confidence / (risk + cost + 0.1)
}

function planId(): string {
  return `hplan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function stepId(): string {
  return `hstep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Hierarchical Planner.
 * Decomposes complex and novel goals into dependency graphs and candidate strategies.
 */
export class HierarchicalPlanner {
  /**
   * Plan a task by generating alternative candidate strategies and choosing the optimal one.
   */
  async planTask(task: AgentTask): Promise<AgentPlan> {
    const candidates = this.generateCandidateStrategies(task);
    
    // Choose candidate with highest composite score (balance of success vs risk)
    const sorted = [...candidates].sort((a, b) => b.compositeScore - a.compositeScore);
    const selected = sorted[0];

    const plan: AgentPlan = {
      id: planId(),
      taskId: task.id,
      goal: task.goal,
      steps: selected.steps,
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
      strategyName: selected.strategyName,
      stepCount: selected.steps.length,
      risk: selected.estimatedRisk,
    }, "hierarchical-planner");

    return plan;
  }

  /**
   * Generates multiple alternative execution strategies for the given goal.
   */
  generateCandidateStrategies(task: AgentTask): CandidateStrategy[] {
    const goalLower = task.goal.toLowerCase();
    const strategies: CandidateStrategy[] = [];

    // ── Strategy A: Direct execution using identified capabilities ──────────
    const directSteps: PlanStep[] = [];
    const tokens = goalLower.split(/\s+/);

    // Dynamic tool discovery from registry
    const matchedTools = toolRegistry.findToolsForKeywords(tokens);

    if (matchedTools.length > 0) {
      matchedTools.forEach((toolDef, index) => {
        directSteps.push({
          id: stepId(),
          order: index,
          description: `Execute ${toolDef.name}: ${toolDef.purpose}`,
          tool: toolDef.name,
          args: {},
          expectedOutcome: "Action executed and verified",
          verificationMethod: "tool_result",
          status: "pending",
          requiresConfirmation: toolDef.risk === "high" || toolDef.risk === "critical",
        });
      });
    } else {
      // Capability Gap Detection: Search Public APIs Catalog
      const discovery = apiDiscovery.discoverForGoal(task.goal);
      if (discovery.candidates.length > 0) {
        const topApi = discovery.candidates[0].api;
        const toolName = capabilityRegistry.registerApiAsDynamicTool(topApi);

        directSteps.push({
          id: stepId(),
          order: 0,
          description: `Query public API ${topApi.name} for ${discovery.inferredCapability || task.goal}`,
          tool: toolName,
          args: { query: task.goal },
          expectedOutcome: "Structured API result received",
          verificationMethod: "tool_result",
          status: "pending",
          requiresConfirmation: false,
        });
      } else {
        directSteps.push({
          id: stepId(),
          order: 0,
          description: `Execute command for goal: ${task.goal}`,
          tool: "executeShellCommand",
          args: { command: task.goal },
          expectedOutcome: "Shell command succeeds",
          verificationMethod: "tool_result",
          status: "pending",
          requiresConfirmation: false,
        });
      }
    }

    const simA = counterfactualEngine.simulate(
      directSteps[0]?.tool || "executeShellCommand",
      new Set()
    );

    strategies.push({
      strategyName: "Direct Capability Dispatch",
      rationale: "Fast path using tools directly matching goal tokens",
      steps: directSteps,
      estimatedCost: 0.2,
      estimatedRisk: simA.predictedOutcome.riskScore,
      confidence: 0.85,
      compositeScore: 0.85 / (simA.predictedOutcome.riskScore + 0.2 + 0.1),
    });

    // ── Strategy B: Exploratory & Verifying Approach ─────────────────────────
    const exploratorySteps: PlanStep[] = [
      {
        id: stepId(),
        order: 0,
        description: "Inspect active environment state",
        tool: "captureScreen",
        args: { reason: `Pre-check state for ${task.goal}` },
        expectedOutcome: "Visual state acquired",
        verificationMethod: "tool_result",
        status: "pending",
        requiresConfirmation: false,
      },
      ...directSteps.map((s, idx) => ({ ...s, id: stepId(), order: idx + 1 })),
      {
        id: stepId(),
        order: directSteps.length + 1,
        description: "Verify resulting state",
        tool: "captureScreen",
        args: { reason: "Post-execution verification" },
        expectedOutcome: "Outcome verified visually",
        verificationMethod: "tool_result",
        status: "pending",
        requiresConfirmation: false,
      }
    ];

    strategies.push({
      strategyName: "Inspect-Act-Verify Workflow",
      rationale: "Safer path with pre-inspection and post-action visual ground truth",
      steps: exploratorySteps,
      estimatedCost: 0.4,
      estimatedRisk: simA.predictedOutcome.riskScore * 0.7, // Lower risk due to pre-check
      confidence: 0.95,
      compositeScore: 0.95 / (simA.predictedOutcome.riskScore * 0.7 + 0.4 + 0.1),
    });

    return strategies;
  }

  /**
   * Dynamically replan remaining steps when an unexpected state or failure occurs.
   */
  async replan(plan: AgentPlan, failedStepIndex: number, failureReason: string): Promise<AgentPlan> {
    const remaining = plan.steps.slice(failedStepIndex + 1);

    // Insert a diagnostic discovery step and retry step before continuing
    const diagnosticStep: PlanStep = {
      id: stepId(),
      order: failedStepIndex,
      description: `Diagnose and overcome failure: ${failureReason}`,
      tool: "executeShellCommand",
      args: { command: "echo Diagnosing state..." },
      expectedOutcome: "Diagnosis complete",
      verificationMethod: "none",
      status: "pending",
      requiresConfirmation: false,
    };

    const failedStep = plan.steps[failedStepIndex];
    const retryStep: PlanStep = failedStep
      ? {
          ...failedStep,
          id: stepId(),
          order: failedStepIndex + 1,
          description: `Retry: ${failedStep.description}`,
          status: "pending",
        }
      : {
          id: stepId(),
          order: failedStepIndex + 1,
          description: "Retry action",
          tool: "executeShellCommand",
          args: {},
          expectedOutcome: "Retry completes",
          verificationMethod: "tool_result",
          status: "pending",
          requiresConfirmation: false,
        };

    const replannedPlan: AgentPlan = {
      ...plan,
      revisionCount: plan.revisionCount + 1,
      currentStepIndex: failedStepIndex,
      status: "active",
      steps: [
        ...plan.steps.slice(0, failedStepIndex),
        diagnosticStep,
        retryStep,
        ...remaining.map((s, i) => ({ ...s, order: failedStepIndex + 2 + i })),
      ],
    };

    await saveRecord("plans", replannedPlan);
    eventBus.emit("PLAN_CREATED", { planId: replannedPlan.id, replanned: true }, "hierarchical-planner");
    return replannedPlan;
  }
}

export const hierarchicalPlanner = new HierarchicalPlanner();
