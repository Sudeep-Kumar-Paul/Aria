/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  type AgentConfig,
  type PermissionGrant,
  AutonomyLevel,
} from "./types";

// ─── Default Permissions ────────────────────────────────────────────────────

const DEFAULT_PERMISSIONS: PermissionGrant[] = [
  { scope: "filesystem.read",     allowed: true,  minLevel: AutonomyLevel.OBSERVE },
  { scope: "filesystem.write",    allowed: true,  minLevel: AutonomyLevel.EXECUTE },
  { scope: "filesystem.delete",   allowed: true,  minLevel: AutonomyLevel.CONFIRM },
  { scope: "computer.observe",    allowed: true,  minLevel: AutonomyLevel.OBSERVE },
  { scope: "computer.control",    allowed: true,  minLevel: AutonomyLevel.EXECUTE },
  { scope: "browser.read",        allowed: true,  minLevel: AutonomyLevel.OBSERVE },
  { scope: "browser.navigate",    allowed: true,  minLevel: AutonomyLevel.EXECUTE },
  { scope: "terminal.execute",    allowed: true,  minLevel: AutonomyLevel.CONFIRM },
  { scope: "network.request",     allowed: true,  minLevel: AutonomyLevel.PREPARE },
  { scope: "notification.send",   allowed: true,  minLevel: AutonomyLevel.SUGGEST },
  { scope: "memory.read",         allowed: true,  minLevel: AutonomyLevel.OBSERVE },
  { scope: "memory.write",        allowed: true,  minLevel: AutonomyLevel.PREPARE },
  { scope: "task.create",         allowed: true,  minLevel: AutonomyLevel.PREPARE },
  { scope: "task.modify",         allowed: true,  minLevel: AutonomyLevel.EXECUTE },
  { scope: "media.control",       allowed: true,  minLevel: AutonomyLevel.EXECUTE },
  { scope: "phone.manage",        allowed: true,  minLevel: AutonomyLevel.CONFIRM },
  { scope: "device.control",      allowed: true,  minLevel: AutonomyLevel.EXECUTE },
];

// ─── Default Configuration ──────────────────────────────────────────────────

const DEFAULT_CONFIG: AgentConfig = {
  autonomyLevel: AutonomyLevel.PREPARE,
  permissions: DEFAULT_PERMISSIONS,
  agentEnabled: true,
  idleHeartbeatMs: 10_000,
  activeHeartbeatMs: 2_000,
  maxConcurrentTasks: 3,
  proactiveEnabled: true,
  monitoringEnabled: true,
  schedulingEnabled: true,
  notificationPolicy: "all",
  eventHistorySize: 500,
  maxMemoryEntries: 1000,
  workingMemoryTtlMs: 30 * 60 * 1000, // 30 minutes
};

const CONFIG_STORAGE_KEY = "aria_agent_config";

// ─── Config Manager ─────────────────────────────────────────────────────────

let cachedConfig: AgentConfig | null = null;

/**
 * Load the agent configuration from localStorage, falling back to defaults.
 */
export function loadAgentConfig(): AgentConfig {
  if (cachedConfig) return cachedConfig;

  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AgentConfig>;
        // Merge with defaults so new fields are always present
        cachedConfig = { ...DEFAULT_CONFIG, ...parsed };
        return cachedConfig;
      }
    }
  } catch (err) {
    console.warn("[AgentConfig] Failed to load config from storage:", err);
  }

  cachedConfig = { ...DEFAULT_CONFIG };
  return cachedConfig;
}

/**
 * Save the agent configuration to localStorage.
 */
export function saveAgentConfig(config: AgentConfig): void {
  cachedConfig = config;
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch (err) {
    console.warn("[AgentConfig] Failed to save config:", err);
  }
}

/**
 * Update specific fields in the agent configuration.
 */
export function updateAgentConfig(updates: Partial<AgentConfig>): AgentConfig {
  const current = loadAgentConfig();
  const updated = { ...current, ...updates };
  saveAgentConfig(updated);
  return updated;
}

/**
 * Reset the agent configuration to defaults.
 */
export function resetAgentConfig(): AgentConfig {
  const config = { ...DEFAULT_CONFIG };
  saveAgentConfig(config);
  return config;
}

/**
 * Get the permission grant for a specific scope.
 */
export function getPermission(scope: string): PermissionGrant | undefined {
  const config = loadAgentConfig();
  return config.permissions.find((p) => p.scope === scope);
}

/**
 * Check whether an action is allowed at the current autonomy level.
 *
 * Returns `true` if the scope is allowed AND the current autonomy level
 * meets or exceeds the minimum level for that scope.
 */
export function isActionAllowed(scope: string): boolean {
  const config = loadAgentConfig();
  const perm = config.permissions.find((p) => p.scope === scope);
  if (!perm || !perm.allowed) return false;
  return config.autonomyLevel >= perm.minLevel;
}

/**
 * Check if an action requires user confirmation at the current autonomy level.
 *
 * Returns `true` if the scope is allowed but the current autonomy level
 * is below the minimum for autonomous execution. The agent should ask
 * the user before proceeding.
 */
export function requiresConfirmation(scope: string): boolean {
  const config = loadAgentConfig();
  const perm = config.permissions.find((p) => p.scope === scope);
  if (!perm || !perm.allowed) return true; // Not allowed = always confirm
  return config.autonomyLevel < perm.minLevel;
}

/**
 * Get a copy of the default configuration.
 */
export function getDefaultConfig(): AgentConfig {
  return { ...DEFAULT_CONFIG };
}
