/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getPlatform, isAndroid, isWindowsDesktop } from "../platform";
import { toolRegistry } from "./tool-registry";
import { permissionManager } from "./permissions";

export interface CapabilityStatus {
  name: string;
  category: string;
  available: boolean;
  permissionGranted: boolean;
  platform: string;
  reliability: number; // 0.0 to 1.0
  limitationReason?: string;
}

/**
 * Explicit Self-Model.
 * Provides introspective knowledge of what ARIA can and cannot do on the active platform.
 */
export class SelfModel {
  /**
   * Introspect current capability inventory.
   */
  getCapabilityInventory(): {
    available: CapabilityStatus[];
    unavailable: CapabilityStatus[];
    activePlatform: string;
  } {
    const currentPlatform = getPlatform();
    const allTools = toolRegistry.getAll();
    const available: CapabilityStatus[] = [];
    const unavailable: CapabilityStatus[] = [];

    for (const tool of allTools) {
      const isPlatformSupported =
        tool.platform === "all" ||
        (tool.platform === "windows" && isWindowsDesktop()) ||
        (tool.platform === "android" && isAndroid());

      const permGranted = permissionManager.canExecute(tool.permission as any);

      if (isPlatformSupported && permGranted) {
        available.push({
          name: tool.name,
          category: tool.purpose,
          available: true,
          permissionGranted: true,
          platform: tool.platform,
          reliability: tool.risk === "critical" ? 0.85 : 0.98,
        });
      } else {
        unavailable.push({
          name: tool.name,
          category: tool.purpose,
          available: false,
          permissionGranted: permGranted,
          platform: tool.platform,
          reliability: 0,
          limitationReason: !isPlatformSupported
            ? `Platform mismatch (requires ${tool.platform}, active is ${currentPlatform})`
            : "Permission scope denied by user autonomy policy",
        });
      }
    }

    return {
      available,
      unavailable,
      activePlatform: currentPlatform,
    };
  }

  private actionSuccessCount = 0;
  private actionTotalCount = 0;

  recordAction(success: boolean): void {
    this.actionTotalCount++;
    if (success) this.actionSuccessCount++;
  }

  getCalibration(): number {
    if (this.actionTotalCount === 0) return 1.0;
    return this.actionSuccessCount / this.actionTotalCount;
  }

  /**
   * Check if a capability can be executed honestly without hallucination.
   */
  canHonestlyExecute(toolName: string): { canExecute: boolean; reason?: string } {
    const inv = this.getCapabilityInventory();
    const match = inv.available.find((c) => c.name.toLowerCase() === toolName.toLowerCase());
    if (match) return { canExecute: true };

    const unavail = inv.unavailable.find((c) => c.name.toLowerCase() === toolName.toLowerCase());
    return {
      canExecute: false,
      reason: unavail?.limitationReason || `Capability "${toolName}" is not implemented or supported.`,
    };
  }
}

export const selfModel = new SelfModel();
