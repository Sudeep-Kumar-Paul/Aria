/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { securityEngine } from "./security";

export interface SandboxDryRunResult {
  tool: string;
  args: Record<string, unknown>;
  simulatedSuccess: boolean;
  estimatedBlastRadius: "none" | "single_file" | "directory" | "system_wide";
  riskClassification: string;
  reversibility: "easy" | "moderate" | "impossible";
  recommendation: "safe_to_execute" | "requires_user_confirmation" | "block_dangerous";
}

/**
 * Pre-execution Sandbox Simulator.
 * Computes safety blast-radii and prevents accidental irreversible damage.
 */
export class SandboxSimulator {
  /**
   * Perform pre-execution simulation on a proposed tool call.
   */
  dryRun(tool: string, args: Record<string, unknown>): SandboxDryRunResult {
    let blastRadius: SandboxDryRunResult["estimatedBlastRadius"] = "none";
    let reversibility: SandboxDryRunResult["reversibility"] = "easy";
    let recommendation: SandboxDryRunResult["recommendation"] = "safe_to_execute";
    let riskClass = "NORMAL";

    if (tool === "deleteLocalFile") {
      const filename = String(args.filename || "");
      riskClass = securityEngine.classifyFileRisk(filename);
      blastRadius = "single_file";
      reversibility = "impossible";

      if (riskClass === "CRITICAL") {
        recommendation = "block_dangerous";
      } else {
        recommendation = "requires_user_confirmation";
      }
    } else if (tool === "executeShellCommand") {
      const cmd = String(args.command || "").toLowerCase();
      blastRadius = "system_wide";
      reversibility = "moderate";

      if (cmd.includes("format") || cmd.includes("rmdir /s") || cmd.includes("drop database")) {
        recommendation = "block_dangerous";
      } else {
        recommendation = "requires_user_confirmation";
      }
    } else if (tool === "createLocalFile" || tool === "editLocalFile") {
      blastRadius = "single_file";
      reversibility = "easy";
      recommendation = "safe_to_execute";
    }

    return {
      tool,
      args,
      simulatedSuccess: recommendation !== "block_dangerous",
      estimatedBlastRadius: blastRadius,
      riskClassification: riskClass,
      reversibility,
      recommendation,
    };
  }
}

export const sandboxSimulator = new SandboxSimulator();
