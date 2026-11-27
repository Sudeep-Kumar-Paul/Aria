/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AutonomyLevel, type PermissionScope, type PermissionGrant } from "./types";
import { loadAgentConfig, updateAgentConfig, isActionAllowed, requiresConfirmation } from "./config";
import { eventBus } from "./event-bus";

/**
 * Autonomy and permission management service.
 * 
 * Provides runtime checks, autonomy level transitions, and gatekeeping
 * for autonomous tools and operations.
 */
export class PermissionManager {
  getAutonomyLevel(): AutonomyLevel {
    return loadAgentConfig().autonomyLevel;
  }

  setAutonomyLevel(level: AutonomyLevel): void {
    updateAgentConfig({ autonomyLevel: level });
    console.log(`[PermissionManager] Autonomy level changed to ${AutonomyLevel[level]} (${level})`);
  }

  getPermissions(): PermissionGrant[] {
    return loadAgentConfig().permissions;
  }

  setPermission(scope: PermissionScope, allowed: boolean, minLevel?: AutonomyLevel): void {
    const config = loadAgentConfig();
    const updated = config.permissions.map((p) => {
      if (p.scope === scope) {
        return {
          ...p,
          allowed,
          minLevel: minLevel !== undefined ? minLevel : p.minLevel,
        };
      }
      return p;
    });
    updateAgentConfig({ permissions: updated });
  }

  /**
   * Check if an autonomous execution of a scope is permitted.
   */
  canExecute(scope: PermissionScope): boolean {
    return isActionAllowed(scope);
  }

  /**
   * Check if user confirmation must be asked before proceeding.
   */
  mustConfirm(scope: PermissionScope): boolean {
    return requiresConfirmation(scope);
  }
}

export const permissionManager = new PermissionManager();
