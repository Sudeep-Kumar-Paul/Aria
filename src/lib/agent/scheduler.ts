/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ScheduledJob } from "./types";
import { eventBus } from "./event-bus";
import { saveRecord, getAllRecords, deleteRecord, getRecord } from "./state";
import { sendNotification } from "../notifications";

function jobId(): string {
  return `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Task and reminder scheduling engine for ARIA.
 * 
 * Supports both one-shot reminders and recurring jobs.
 * Persists in IndexedDB across reboots.
 */
export class SchedulerEngine {
  private timer: ReturnType<typeof setInterval> | null = null;
  private isProcessing = false;
  private checkIntervalMs = 10_000; // Check every 10 seconds

  constructor() {
    this.start();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.checkIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Schedule a new job.
   */
  async scheduleJob(job: {
    name: string;
    schedule: string;
    recurring?: boolean;
    action: "task" | "notify" | "command" | "speak";
    actionPayload: string;
    nextFireAt: number;
    maxFires?: number;
  }): Promise<ScheduledJob> {
    const newJob: ScheduledJob = {
      id: jobId(),
      name: job.name,
      schedule: job.schedule,
      recurring: Boolean(job.recurring),
      action: job.action,
      actionPayload: job.actionPayload,
      active: true,
      nextFireAt: job.nextFireAt,
      fireCount: 0,
      maxFires: job.maxFires ?? (job.recurring ? -1 : 1),
      createdAt: Date.now(),
    };

    await saveRecord("schedules", newJob);
    return newJob;
  }

  async getJobs(): Promise<ScheduledJob[]> {
    return getAllRecords<ScheduledJob>("schedules");
  }

  async removeJob(id: string): Promise<void> {
    await deleteRecord("schedules", id);
  }

  private async tick(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      const now = Date.now();
      const allJobs = await this.getJobs();
      const dueJobs = allJobs.filter((j) => j.active && j.nextFireAt <= now);

      for (const job of dueJobs) {
        await this.fireJob(job);
      }
    } catch (err) {
      console.warn("[SchedulerEngine] Error processing scheduled jobs:", err);
    } finally {
      this.isProcessing = false;
    }
  }

  private async fireJob(job: ScheduledJob): Promise<void> {
    try {
      job.lastFiredAt = Date.now();
      job.fireCount += 1;

      eventBus.emit("SCHEDULE_FIRED", {
        jobId: job.id,
        name: job.name,
        action: job.action,
        payload: job.actionPayload,
      }, "scheduler");

      if (job.action === "notify") {
        await sendNotification({
          title: "Aria Reminder",
          body: job.actionPayload,
        });
      }

      // Check if job should repeat or expire
      if (job.recurring && (job.maxFires === -1 || job.fireCount < job.maxFires)) {
        // Simple recurrence: add 24 hours if schedule is daily, etc. Defaults to +1 hour if not specified
        const interval = 60 * 60 * 1000;
        job.nextFireAt = Date.now() + interval;
        await saveRecord("schedules", job);
      } else {
        job.active = false;
        await saveRecord("schedules", job);
      }
    } catch (err) {
      console.error(`[SchedulerEngine] Failed firing job ${job.id}:`, err);
    }
  }
}

export const schedulerEngine = new SchedulerEngine();
