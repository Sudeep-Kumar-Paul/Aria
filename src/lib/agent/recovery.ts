/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AgentTask, AgentPlan, PlanStep } from "./types";
import { eventBus } from "./event-bus";

// ─── Recovery Strategies ────────────────────────────────────────────────────

/** How to recover from a failure. */
export type RecoveryAction = "retry" | "fallback" | "rollback" | "skip" | "abort" | "ask_user";

/** Result of a recovery analysis. */
export interface RecoveryDecision {
  action: RecoveryAction;
  reason: string;
  /** Delay before retrying (ms), if action is 'retry'. */
  retryDelayMs?: number;
  /** Alternative step to try, if action is 'fallback'. */
  fallbackDescription?: string;
}

// ─── Recovery Engine ────────────────────────────────────────────────────────

/**
 * Failure recovery engine.
 *
 * Analyzes errors and decides the best recovery strategy:
 * retry (if transient), fallback (if alternative exists),
 * rollback (if partially done), skip (if non-critical),
 * abort (if dangerous), or ask the user (if uncertain).
 */
export class RecoveryEngine {
  /** Patterns that indicate transient/retryable errors. */
  private readonly transientPatterns = [
    /timeout/i,
    /timed?\s*out/i,
    /ECONNRESET/i,
    /ECONNREFUSED/i,
    /ETIMEDOUT/i,
    /network/i,
    /fetch failed/i,
    /socket/i,
    /ENOTFOUND/i,
    /503/,
    /502/,
    /429/,
    /rate\s*limit/i,
    /too many requests/i,
    /temporarily unavailable/i,
    /try again/i,
  ];

  /** Patterns that indicate permanent/non-retryable errors. */
  private readonly permanentPatterns = [
    /not found/i,
    /does not exist/i,
    /permission denied/i,
    /access denied/i,
    /unauthorized/i,
    /forbidden/i,
    /invalid/i,
    /syntax error/i,
    /not supported/i,
    /ENOENT/i,
    /EACCES/i,
    /EPERM/i,
  ];

  /** Patterns that indicate dangerous situations — should not retry. */
  private readonly dangerousPatterns = [
    /delete/i,
    /format/i,
    /corrupt/i,
    /disk full/i,
    /out of memory/i,
    /critical/i,
  ];

  /**
   * Analyze a failure and decide how to recover.
   *
   * @param error     The error message.
   * @param task      The task that failed.
   * @param step      The plan step that failed.
   * @param attempt   How many times this has been attempted.
   */
  analyze(
    error: string,
    task: AgentTask,
    step: PlanStep,
    attempt: number
  ): RecoveryDecision {
    // Check for dangerous errors first — never retry these
    if (this.matchesAny(error, this.dangerousPatterns)) {
      return {
        action: "abort",
        reason: `Dangerous error detected: "${error}". Aborting to prevent damage.`,
      };
    }

    // Check if error is transient and retryable
    if (this.matchesAny(error, this.transientPatterns)) {
      if (attempt < task.maxAttempts) {
        const delay = Math.min(1000 * Math.pow(2, attempt), 30_000);
        return {
          action: "retry",
          reason: `Transient error detected: "${error}". Retrying with backoff.`,
          retryDelayMs: delay,
        };
      }
      return {
        action: "ask_user",
        reason: `Transient error persists after ${attempt} attempts: "${error}".`,
      };
    }

    // Check for permanent errors
    if (this.matchesAny(error, this.permanentPatterns)) {
      // If there's a fallback step, try it
      if (step.fallbackStepId) {
        return {
          action: "fallback",
          reason: `Permanent error: "${error}". Trying fallback step.`,
        };
      }

      // For non-critical tasks, skip the step
      if (task.priority === "low" || task.priority === "medium") {
        return {
          action: "skip",
          reason: `Permanent error on non-critical step: "${error}". Skipping.`,
        };
      }

      return {
        action: "abort",
        reason: `Permanent error on critical step: "${error}". Cannot proceed.`,
      };
    }

    // Unknown error — use heuristics
    if (attempt < 2) {
      return {
        action: "retry",
        reason: `Unknown error: "${error}". Retrying once.`,
        retryDelayMs: 2000,
      };
    }

    if (step.fallbackStepId) {
      return {
        action: "fallback",
        reason: `Unknown error after ${attempt} attempts. Trying fallback.`,
      };
    }

    return {
      action: "ask_user",
      reason: `Cannot resolve error after ${attempt} attempts: "${error}". Asking user for guidance.`,
    };
  }

  /**
   * Check if any pattern matches the error string.
   */
  private matchesAny(error: string, patterns: RegExp[]): boolean {
    return patterns.some((p) => p.test(error));
  }

  /**
   * Log a recovery action to the event bus.
   */
  logRecovery(
    taskId: string,
    stepDescription: string,
    decision: RecoveryDecision
  ): void {
    eventBus.emit("ERROR_DETECTED", {
      taskId,
      step: stepDescription,
      recoveryAction: decision.action,
      reason: decision.reason,
    }, "recovery");
  }
}

/** Singleton recovery engine. */
export const recoveryEngine = new RecoveryEngine();
