/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AutonomyLevel, type PermissionScope } from "../agent/types";
import { permissionManager } from "../agent/permissions";
import type { PublicApiDefinition, RiskLevel, AutonomyLevelRequired } from "./api-schema";

/**
 * Public API Permission & Side-Effect Governance.
 * Enforces strict autonomy level gating before any API request can execute.
 */
export class ApiPermissionGovernance {
  /**
   * Determine the required autonomy level and risk classification for an API.
   */
  classifyApiRisk(api: PublicApiDefinition, method = "GET"): {
    risk: RiskLevel;
    requiredLevel: AutonomyLevelRequired;
    requiresConfirmation: boolean;
  } {
    const desc = `${api.name} ${api.description} ${api.category}`.toLowerCase();

    // Dangerous side effects: email, sms, purchasing, account mutation, deletion
    const hasSideEffects =
      method === "DELETE" ||
      method === "PUT" ||
      method === "PATCH" ||
      desc.includes("delete") ||
      desc.includes("purchase") ||
      desc.includes("payment") ||
      desc.includes("send email") ||
      desc.includes("send sms") ||
      desc.includes("transfer");

    if (hasSideEffects) {
      return {
        risk: "critical",
        requiredLevel: "L4",
        requiresConfirmation: true,
      };
    }

    // Mutating/creation APIs: POST
    if (method === "POST" || desc.includes("create") || desc.includes("upload") || desc.includes("post")) {
      return {
        risk: "medium",
        requiredLevel: "L2",
        requiresConfirmation: permissionManager.getAutonomyLevel() < AutonomyLevel.EXECUTE,
      };
    }

    // Safe read-only APIs: GET/HEAD
    return {
      risk: "read",
      requiredLevel: "L0",
      requiresConfirmation: false,
    };
  }

  /**
   * Checks if an execution is permitted under current autonomy settings.
   */
  canExecute(api: PublicApiDefinition, method = "GET"): { allowed: boolean; reason?: string } {
    const { requiredLevel, requiresConfirmation } = this.classifyApiRisk(api, method);
    const currentLevel = permissionManager.getAutonomyLevel();

    const levelMap: Record<AutonomyLevelRequired, number> = {
      L0: AutonomyLevel.OBSERVE,
      L1: AutonomyLevel.SUGGEST,
      L2: AutonomyLevel.PREPARE,
      L3: AutonomyLevel.EXECUTE,
      L4: AutonomyLevel.CONFIRM,
    };

    const minNeeded = levelMap[requiredLevel];

    if (requiresConfirmation && currentLevel < AutonomyLevel.CONFIRM) {
      return {
        allowed: false,
        reason: `API call to ${api.name} involves consequential side effects requiring user confirmation.`,
      };
    }

    if (currentLevel < minNeeded) {
      return {
        allowed: false,
        reason: `Current autonomy level (${AutonomyLevel[currentLevel]}) is below required (${requiredLevel}) for ${api.name}.`,
      };
    }

    return { allowed: true };
  }
}

export const apiPermissionGovernance = new ApiPermissionGovernance();
