/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AgentTask, AgentTaskStatus, FileRiskClass } from "./types";
import { eventBus } from "./event-bus";
import { saveRecord, getRecord, getAllRecords, deleteRecord } from "./state";

/**
 * Autonomous task engine.
 */
export class TaskManager {
  /**
   * Creates a new AgentTask with sensible defaults.
   */
  public async createTask(goal: string, options: Partial<AgentTask> = {}): Promise<AgentTask> {
    const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const task: AgentTask = {
      id,
      goal,
      description: options.description,
      status: "pending",
      priority: options.priority || "medium",
      riskLevel: options.riskLevel || FileRiskClass.NORMAL,
      currentStep: 0,
      requiredTools: options.requiredTools || [],
      attempts: 0,
      maxAttempts: options.maxAttempts || 3,
      verified: false,
      errorLog: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      userRequested: options.userRequested ?? true,
      ...options,
    };

    await saveRecord("tasks", task);
    eventBus.emit("TASK_CREATED", { task }, "task-manager");
    return task;
  }

  /**
   * Get a task by id.
   */
  public async getTask(id: string): Promise<AgentTask | null> {
    const task = await getRecord<AgentTask>("tasks", id);
    return task || null;
  }

  /**
   * List all tasks.
   */
  public async getAllTasks(): Promise<AgentTask[]> {
    return await getAllRecords<AgentTask>("tasks");
  }

  /**
   * List non-terminal tasks.
   */
  public async getActiveTasks(): Promise<AgentTask[]> {
    const all = await this.getAllTasks();
    const terminal: AgentTaskStatus[] = ["completed", "failed", "cancelled"];
    return all.filter((t) => !terminal.includes(t.status));
  }

  /**
   * Filter tasks by status.
   */
  public async getTasksByStatus(status: AgentTaskStatus): Promise<AgentTask[]> {
    const all = await this.getAllTasks();
    return all.filter((t) => t.status === status);
  }

  /**
   * Update a task.
   */
  public async updateTask(id: string, updates: Partial<AgentTask>): Promise<AgentTask> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task ${id} not found`);

    const updated: AgentTask = { ...task, ...updates, updatedAt: Date.now() };
    await saveRecord("tasks", updated);
    eventBus.emit("TASK_UPDATED", { task: updated }, "task-manager");
    return updated;
  }

  /**
   * Transition a task to a new status.
   */
  public async transitionTask(id: string, newStatus: AgentTaskStatus): Promise<AgentTask> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task ${id} not found`);

    const validTransitions: Record<AgentTaskStatus, AgentTaskStatus[]> = {
      pending: ["planning", "cancelled"],
      planning: ["running", "failed", "cancelled"],
      running: ["waiting", "verifying", "completed", "failed", "cancelled"],
      waiting: ["running", "cancelled"],
      blocked: ["running", "cancelled"],
      verifying: ["completed", "failed", "running"],
      completed: [],
      failed: ["pending"], // allows retry
      cancelled: [],
    };

    const allowed = validTransitions[task.status] || [];
    if (!allowed.includes(newStatus)) {
      console.warn(`[TaskManager] Illegal status transition: ${task.status} -> ${newStatus}`);
    }

    return await this.updateTask(id, { status: newStatus });
  }

  public async cancelTask(id: string): Promise<AgentTask> {
    const updated = await this.updateTask(id, {
      status: "cancelled",
      completedAt: Date.now(),
    });
    eventBus.emit("TASK_CANCELLED", { taskId: id }, "task-manager");
    return updated;
  }

  public async failTask(id: string, error: string): Promise<AgentTask> {
    const task = await this.getTask(id);
    const errorEntry = { error, timestamp: Date.now(), step: task ? task.currentStep : 0 };
    const errorLog = task ? [...task.errorLog, errorEntry] : [errorEntry];

    const updated = await this.updateTask(id, {
      status: "failed",
      lastError: error,
      errorLog,
      completedAt: Date.now(),
    });
    eventBus.emit("TASK_FAILED", { taskId: id, error }, "task-manager");
    return updated;
  }

  public async completeTask(id: string, result?: unknown): Promise<AgentTask> {
    const updated = await this.updateTask(id, {
      status: "completed",
      result,
      verified: true,
      completedAt: Date.now(),
    });
    eventBus.emit("TASK_COMPLETED", { taskId: id, result }, "task-manager");
    return updated;
  }

  public async retryTask(id: string): Promise<AgentTask> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task ${id} not found`);

    return await this.updateTask(id, {
      status: "pending",
      attempts: task.attempts + 1,
    });
  }

  public async deleteTask(id: string): Promise<void> {
    await deleteRecord("tasks", id);
  }

  public async pruneOldTasks(maxAgeDays = 7): Promise<void> {
    const all = await this.getAllTasks();
    const cutoff = Date.now() - maxAgeDays * 86_400_000;
    for (const t of all) {
      if ((t.status === "completed" || t.status === "failed" || t.status === "cancelled") && t.updatedAt < cutoff) {
        await this.deleteTask(t.id);
      }
    }
  }
}

export const taskManager = new TaskManager();
