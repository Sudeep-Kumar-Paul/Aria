/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AgentTask, AgentPlan, PlanStep } from "./types";
import { eventBus } from "./event-bus";
import { loadAgentConfig, requiresConfirmation } from "./config";

// ─── Types ──────────────────────────────────────────────────────────────────

/** A queued work item. */
interface WorkItem {
  task: AgentTask;
  plan: AgentPlan;
  step: PlanStep;
  /** Callback to execute the tool. */
  executor: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Called when the step completes. */
  onComplete: (result: unknown) => void;
  /** Called when the step fails. */
  onFail: (error: string) => void;
  /** Retry count for this specific execution. */
  retries: number;
}

/** Worker status. */
export type WorkerStatus = "idle" | "running" | "paused" | "stopped";

// ─── Background Worker Queue ────────────────────────────────────────────────

/**
 * Queue-based background execution engine.
 *
 * Picks tasks from the queue, executes plan steps sequentially, respects
 * rate limits and timeouts, implements retry with exponential backoff,
 * and reports results via callbacks. Supports cancellation and graceful
 * shutdown.
 */
export class BackgroundWorker {
  private queue: WorkItem[] = [];
  private status: WorkerStatus = "idle";
  private currentItem: WorkItem | null = null;
  private processTimer: ReturnType<typeof setTimeout> | null = null;

  /** Maximum retries per step. */
  private maxRetries = 3;
  /** Base delay for exponential backoff (ms). */
  private baseDelay = 1000;
  /** Maximum execution time per step (ms). */
  private stepTimeoutMs = 30_000;
  /** Delay between processing items (ms) — rate limiting. */
  private processingDelayMs = 500;

  /**
   * Enqueue a work item for background execution.
   */
  enqueue(item: WorkItem): void {
    this.queue.push(item);
    if (this.status === "idle") {
      this.processNext();
    }
  }

  /**
   * Process the next item in the queue.
   */
  private async processNext(): Promise<void> {
    if (this.status === "paused" || this.status === "stopped") return;
    if (this.queue.length === 0) {
      this.status = "idle";
      this.currentItem = null;
      return;
    }

    this.status = "running";
    this.currentItem = this.queue.shift()!;
    const item = this.currentItem;

    // Check if confirmation is needed
    const scope = this.toolToScope(item.step.tool);
    if (scope && requiresConfirmation(scope)) {
      // Emit event asking for confirmation — the agent loop handles this
      eventBus.emit("TASK_UPDATED", {
        taskId: item.task.id,
        status: "waiting",
        reason: "confirmation_required",
        step: item.step.description,
        tool: item.step.tool,
      }, "worker");
      // Re-enqueue to front — will be picked up after confirmation
      this.queue.unshift(item);
      this.status = "idle";
      return;
    }

    try {
      // Execute with timeout
      const result = await this.executeWithTimeout(
        item.executor,
        item.step.tool,
        item.step.args,
        this.stepTimeoutMs
      );

      item.onComplete(result);
    } catch (err: any) {
      const error = err?.message ?? String(err);

      if (item.retries < this.maxRetries) {
        // Retry with exponential backoff
        item.retries++;
        const delay = this.baseDelay * Math.pow(2, item.retries - 1);
        console.warn(
          `[Worker] Step "${item.step.description}" failed (attempt ${item.retries}/${this.maxRetries}), retrying in ${delay}ms:`,
          error
        );
        await this.sleep(delay);
        this.queue.unshift(item); // Re-add to front
      } else {
        item.onFail(error);
      }
    }

    this.currentItem = null;

    // Process next after a short delay (rate limiting)
    this.processTimer = setTimeout(() => void this.processNext(), this.processingDelayMs);
  }

  /**
   * Execute a tool call with a timeout.
   */
  private executeWithTimeout(
    executor: (tool: string, args: Record<string, unknown>) => Promise<unknown>,
    tool: string,
    args: Record<string, unknown>,
    timeoutMs: number
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Step timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      executor(tool, args)
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  /**
   * Map a tool name to its permission scope.
   */
  private toolToScope(tool: string): string | undefined {
    const mapping: Record<string, string> = {
      openSystemApp: "computer.control",
      createLocalFile: "filesystem.write",
      readLocalFile: "filesystem.read",
      editLocalFile: "filesystem.write",
      deleteLocalFile: "filesystem.delete",
      createLocalFolder: "filesystem.write",
      executeShellCommand: "terminal.execute",
      listSystemFiles: "filesystem.read",
      findFiles: "filesystem.read",
      captureScreen: "computer.observe",
      watchScreen: "computer.observe",
      playYouTubeVideo: "browser.navigate",
      sendWhatsAppMessage: "network.request",
      adjustVolume: "device.control",
      manageCall: "phone.manage",
      controlMedia: "media.control",
      controlDevice: "device.control",
      saveToMemory: "memory.write",
      manageTask: "task.modify",
      sendNotification: "notification.send",
    };
    return mapping[tool];
  }

  /**
   * Pause the worker. Current item finishes, but no new items are picked up.
   */
  pause(): void {
    this.status = "paused";
    if (this.processTimer) {
      clearTimeout(this.processTimer);
      this.processTimer = null;
    }
  }

  /**
   * Resume a paused worker.
   */
  resume(): void {
    if (this.status === "paused") {
      this.status = "idle";
      void this.processNext();
    }
  }

  /**
   * Stop the worker and clear the queue.
   */
  stop(): void {
    this.status = "stopped";
    this.queue = [];
    this.currentItem = null;
    if (this.processTimer) {
      clearTimeout(this.processTimer);
      this.processTimer = null;
    }
  }

  /**
   * Cancel a specific task's work items from the queue.
   */
  cancelTask(taskId: string): number {
    const before = this.queue.length;
    this.queue = this.queue.filter((item) => item.task.id !== taskId);
    return before - this.queue.length;
  }

  /**
   * Get the current worker status.
   */
  getStatus(): WorkerStatus {
    return this.status;
  }

  /**
   * Get the queue depth.
   */
  getQueueDepth(): number {
    return this.queue.length;
  }

  /**
   * Get the current executing item's description, if any.
   */
  getCurrentStep(): string | undefined {
    return this.currentItem?.step.description;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
}

/** Singleton worker instance. */
export const worker = new BackgroundWorker();
