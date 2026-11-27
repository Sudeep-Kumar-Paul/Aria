/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// ─── Autonomy & Permissions ────────────────────────────────────────────────

/** How much freedom ARIA has to act without asking. */
export enum AutonomyLevel {
  /** Read-only observation. */
  OBSERVE = 0,
  /** Can suggest actions but not execute them. */
  SUGGEST = 1,
  /** Can prepare/stage non-consequential work. */
  PREPARE = 2,
  /** Can execute safe, reversible actions autonomously. */
  EXECUTE = 3,
  /** Must confirm with user before any consequential action. */
  CONFIRM = 4,
}

/** Risk classification for files and operations. */
export enum FileRiskClass {
  PUBLIC = "public",
  NORMAL = "normal",
  PRIVATE = "private",
  SENSITIVE = "sensitive",
  CRITICAL = "critical",
}

/** Permission scopes for tool access. */
export type PermissionScope =
  | "filesystem.read"
  | "filesystem.write"
  | "filesystem.delete"
  | "computer.observe"
  | "computer.control"
  | "browser.read"
  | "browser.navigate"
  | "terminal.execute"
  | "network.request"
  | "notification.send"
  | "memory.read"
  | "memory.write"
  | "task.create"
  | "task.modify"
  | "media.control"
  | "phone.manage"
  | "device.control"
  | "api.execute"
  | "api.manage";

/** Per-scope permission grant. */
export interface PermissionGrant {
  scope: PermissionScope;
  allowed: boolean;
  /** Minimum autonomy level needed to use this scope without asking. */
  minLevel: AutonomyLevel;
}

// ─── Events ─────────────────────────────────────────────────────────────────

/** All event types the agent bus can carry. */
export type AgentEventType =
  | "TOOL_CALLED"
  | "TOOL_RESULT"
  | "SCREEN_CHANGED"
  | "SCREEN_CAPTURED"
  | "FILE_CHANGED"
  | "ACTIVE_WINDOW_CHANGED"
  | "USER_SPOKE"
  | "ARIA_SPOKE"
  | "USER_ACTIVE"
  | "USER_IDLE"
  | "USER_AWAY"
  | "TASK_CREATED"
  | "TASK_UPDATED"
  | "TASK_COMPLETED"
  | "TASK_FAILED"
  | "TASK_CANCELLED"
  | "ERROR_DETECTED"
  | "NOTIFICATION_RECEIVED"
  | "NOTIFICATION_SENT"
  | "SESSION_CONNECTED"
  | "SESSION_DISCONNECTED"
  | "SESSION_RECONNECTING"
  | "MONITOR_TRIGGERED"
  | "SCHEDULE_FIRED"
  | "GOAL_SET"
  | "GOAL_COMPLETED"
  | "PLAN_CREATED"
  | "PLAN_STEP_COMPLETED"
  | "PLAN_STEP_FAILED"
  | "MEMORY_SAVED"
  | "PREFERENCE_LEARNED"
  | "AGENT_STARTED"
  | "AGENT_PAUSED"
  | "AGENT_STOPPED"
  | "EMERGENCY_STOP"
  | "API_CATALOG_SYNC_STARTED"
  | "API_CATALOG_SYNC_COMPLETED"
  | "API_DISCOVERED"
  | "API_EVALUATED"
  | "API_HEALTH_CHANGED"
  | "API_SELECTED"
  | "API_EXECUTION_STARTED"
  | "API_EXECUTION_COMPLETED"
  | "API_EXECUTION_FAILED"
  | "API_RATE_LIMITED"
  | "API_DISABLED"
  | "CAPABILITY_DISCOVERED"
  | "CAPABILITY_ACQUIRED"
  | "CAPABILITY_REGISTERED"
  | "CAPABILITY_VERIFIED"
  | "CAPABILITY_REJECTED"
  | "CAPABILITY_LEARNED";

/** A single event flowing through the agent bus. */
export interface AgentEvent {
  type: AgentEventType;
  timestamp: number;
  /** Arbitrary payload keyed by event type. */
  data: Record<string, unknown>;
  /** Where the event originated. */
  source: string;
}

/** Callback signature for event listeners. */
export type AgentEventListener = (event: AgentEvent) => void;

// ─── User Activity ──────────────────────────────────────────────────────────

/** Estimated user activity state. */
export enum UserActivity {
  /** User is actively interacting (typing, clicking, speaking). */
  ACTIVE = "active",
  /** User is present and focused on their task (recent input). */
  FOCUSED = "focused",
  /** User is present but doing something else (moderate gap). */
  BUSY = "busy",
  /** User has stopped interacting for a while. */
  IDLE = "idle",
  /** User is likely away from the device. */
  AWAY = "away",
}

// ─── Memory ─────────────────────────────────────────────────────────────────

/** A single memory entry. */
export interface MemoryEntry {
  id: string;
  /** Which subsystem owns this: working, episodic, semantic, preference. */
  store: "working" | "episodic" | "semantic" | "preference";
  /** The content of the memory. */
  content: string;
  /** Structured data associated with the memory. */
  metadata: Record<string, unknown>;
  /** When the memory was created. */
  createdAt: number;
  /** When the memory was last accessed. */
  lastAccessedAt: number;
  /** Number of times accessed/reinforced. */
  accessCount: number;
  /** Relevance score (0-1), higher = more relevant. */
  relevance: number;
  /** Optional expiry timestamp for auto-cleanup. */
  expiresAt?: number;
  /** Tags for categorization. */
  tags: string[];
}

/** Working memory for current conversation context. */
export interface WorkingMemoryState {
  /** Current conversation messages. */
  conversationContext: Array<{ role: "user" | "aria"; text: string; timestamp: number }>;
  /** Recent tool calls and their results. */
  recentToolCalls: Array<{ tool: string; args: Record<string, unknown>; result: unknown; timestamp: number }>;
  /** Current screen description (if captured). */
  currentScreenState?: string;
  /** Currently active task reference. */
  currentTaskId?: string;
  /** Currently active plan reference. */
  currentPlanId?: string;
}

// ─── Tasks ──────────────────────────────────────────────────────────────────

/** State machine for autonomous tasks. */
export type AgentTaskStatus =
  | "pending"
  | "planning"
  | "running"
  | "waiting"
  | "blocked"
  | "verifying"
  | "completed"
  | "failed"
  | "cancelled";

/** An autonomous task managed by the agent (distinct from user-facing Firestore AriaTask). */
export interface AgentTask {
  id: string;
  /** Human-readable goal description. */
  goal: string;
  /** Optional detailed description. */
  description?: string;
  status: AgentTaskStatus;
  priority: "low" | "medium" | "high" | "critical";
  /** Risk classification for this task. */
  riskLevel: FileRiskClass;
  /** The plan associated with this task. */
  planId?: string;
  /** Index of the current step in the plan. */
  currentStep: number;
  /** Tools this task needs. */
  requiredTools: string[];
  /** Number of execution attempts. */
  attempts: number;
  /** Maximum allowed attempts. */
  maxAttempts: number;
  /** Final result or outcome. */
  result?: unknown;
  /** Whether the result was verified. */
  verified: boolean;
  /** Error log (most recent error). */
  lastError?: string;
  /** All errors encountered. */
  errorLog: Array<{ error: string; timestamp: number; step: number }>;
  /** When the task was created. */
  createdAt: number;
  /** When the task was last updated. */
  updatedAt: number;
  /** When the task completed (or failed). */
  completedAt?: number;
  /** ID of the parent task if this is a subtask. */
  parentTaskId?: string;
  /** Whether the user explicitly requested this task. */
  userRequested: boolean;
}

// ─── Plans ──────────────────────────────────────────────────────────────────

/** A single step in an execution plan. */
export interface PlanStep {
  id: string;
  /** Step order (0-indexed). */
  order: number;
  /** What this step does. */
  description: string;
  /** Tool to invoke. */
  tool: string;
  /** Arguments for the tool. */
  args: Record<string, unknown>;
  /** What we expect to happen. */
  expectedOutcome: string;
  /** How to verify the step succeeded. */
  verificationMethod: "tool_result" | "screen_check" | "file_exists" | "process_check" | "none";
  /** Verification details (e.g., path to check, process name). */
  verificationTarget?: string;
  /** What to do if this step fails. */
  fallbackStepId?: string;
  /** Current status. */
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  /** Result from execution. */
  result?: unknown;
  /** Error if failed. */
  error?: string;
  /** Timestamp of completion. */
  completedAt?: number;
  /** Whether this step requires user confirmation before execution. */
  requiresConfirmation: boolean;
}

/** A multi-step plan. */
export interface AgentPlan {
  id: string;
  taskId: string;
  /** High-level goal this plan achieves. */
  goal: string;
  steps: PlanStep[];
  /** Current step index. */
  currentStepIndex: number;
  /** Plan status. */
  status: "active" | "completed" | "failed" | "cancelled" | "replanning";
  /** When the plan was created. */
  createdAt: number;
  /** Number of times this plan was revised. */
  revisionCount: number;
}

// ─── Monitoring ─────────────────────────────────────────────────────────────

/** A persistent monitoring rule. */
export interface MonitorRule {
  id: string;
  /** Human-readable name. */
  name: string;
  /** What to monitor. */
  target: "process" | "file" | "screen" | "url" | "command" | "custom";
  /** Target identifier (process name, file path, URL, shell command, etc.). */
  targetValue: string;
  /** Condition to check. */
  condition: "exists" | "not_exists" | "changed" | "contains" | "exceeds" | "matches";
  /** Value to compare against (for contains/exceeds/matches). */
  conditionValue?: string;
  /** Check interval in milliseconds. */
  intervalMs: number;
  /** Action to take when condition is met. */
  action: "notify" | "execute_task" | "log" | "speak";
  /** Action payload (notification text, task goal, etc.). */
  actionPayload: string;
  /** Whether the monitor is currently active. */
  active: boolean;
  /** Last time this monitor was checked. */
  lastCheckAt?: number;
  /** Last known state. */
  lastState?: string;
  /** When the monitor was created. */
  createdAt: number;
  /** Optional expiry. */
  expiresAt?: number;
}

// ─── Scheduling ─────────────────────────────────────────────────────────────

/** A scheduled job. */
export interface ScheduledJob {
  id: string;
  /** Human-readable name. */
  name: string;
  /** When to fire (ISO string for one-time, cron-like for recurring). */
  schedule: string;
  /** Whether this is recurring. */
  recurring: boolean;
  /** What to do: run a task, send a notification, execute a command. */
  action: "task" | "notify" | "command" | "speak";
  /** Action payload. */
  actionPayload: string;
  /** Whether the job is active. */
  active: boolean;
  /** Next fire time (epoch ms). */
  nextFireAt: number;
  /** Last fire time (epoch ms). */
  lastFiredAt?: number;
  /** Number of times fired. */
  fireCount: number;
  /** Maximum fires for recurring (-1 = unlimited). */
  maxFires: number;
  /** When the job was created. */
  createdAt: number;
}

// ─── Notifications ──────────────────────────────────────────────────────────

/** Notification priority levels. */
export enum NotificationPriority {
  SILENT = 0,
  LOW = 1,
  NORMAL = 2,
  IMPORTANT = 3,
  URGENT = 4,
}

/** A queued notification. */
export interface AgentNotification {
  id: string;
  title: string;
  body: string;
  priority: NotificationPriority;
  /** Source system that generated this notification. */
  source: string;
  /** Whether the notification was delivered. */
  delivered: boolean;
  /** Whether it was suppressed (due to user activity, duplicates, etc.). */
  suppressed: boolean;
  /** Reason for suppression if applicable. */
  suppressReason?: string;
  createdAt: number;
  deliveredAt?: number;
}

// ─── Context ────────────────────────────────────────────────────────────────

/** Structured snapshot of the current context. */
export interface CurrentContext {
  timestamp: number;
  /** Platform: 'windows' | 'android' */
  platform: string;
  /** Estimated user activity state. */
  userActivity: UserActivity;
  /** Current foreground application (PC only). */
  activeApp?: string;
  /** Current window title (PC only). */
  activeWindow?: string;
  /** Current autonomous goal, if any. */
  currentGoal?: string;
  /** Current task being executed, if any. */
  currentTaskId?: string;
  /** Relevant memories retrieved for this context. */
  relevantMemories: MemoryEntry[];
  /** Recent events from the bus. */
  recentEvents: AgentEvent[];
  /** Whether the live voice session is connected. */
  sessionConnected: boolean;
  /** Current autonomy level. */
  autonomyLevel: AutonomyLevel;
  /** Confidence in the current context assessment (0-1). */
  confidence: number;
}

// ─── Agent Config ───────────────────────────────────────────────────────────

/** Persisted agent configuration. */
export interface AgentConfig {
  /** Global autonomy level. */
  autonomyLevel: AutonomyLevel;
  /** Per-scope permission grants. */
  permissions: PermissionGrant[];
  /** Whether the agent loop is enabled. */
  agentEnabled: boolean;
  /** Heartbeat interval in ms when idle. */
  idleHeartbeatMs: number;
  /** Heartbeat interval in ms when active. */
  activeHeartbeatMs: number;
  /** Maximum concurrent tasks. */
  maxConcurrentTasks: number;
  /** Whether proactive suggestions are enabled. */
  proactiveEnabled: boolean;
  /** Whether monitoring is enabled. */
  monitoringEnabled: boolean;
  /** Whether scheduling is enabled. */
  schedulingEnabled: boolean;
  /** Notification policy. */
  notificationPolicy: "all" | "important_only" | "urgent_only" | "silent";
  /** Maximum events kept in event bus history. */
  eventHistorySize: number;
  /** Maximum memory entries per store. */
  maxMemoryEntries: number;
  /** How long working memory entries survive (ms). */
  workingMemoryTtlMs: number;
}

// ─── Proactive Intelligence ─────────────────────────────────────────────────

/** A detected opportunity for proactive action. */
export interface DetectedOpportunity {
  id: string;
  /** What was detected. */
  description: string;
  /** Type of opportunity. */
  type: "error" | "optimization" | "automation" | "reminder" | "safety" | "information";
  /** Importance score (0-1). */
  importance: number;
  /** Urgency score (0-1). */
  urgency: number;
  /** Confidence score (0-1). */
  confidence: number;
  /** Overall score = importance × urgency × confidence. */
  score: number;
  /** Recommended action. */
  recommendedAction: "ignore" | "monitor" | "prepare" | "suggest" | "notify" | "act";
  /** Suggested task goal if action is needed. */
  suggestedGoal?: string;
  /** When this was detected. */
  detectedAt: number;
  /** Whether it was acted upon. */
  actedUpon: boolean;
}
