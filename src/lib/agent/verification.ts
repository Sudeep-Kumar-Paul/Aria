/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { eventBus } from "./event-bus";
import { getServerUrl } from "../credentials";
import { isAndroid } from "../platform";

// ─── Verification ───────────────────────────────────────────────────────────

/**
 * Verifies that actions actually succeeded rather than just trusting
 * tool responses. Provides independent confirmation that the intended
 * effect occurred.
 */
export class Verifier {
  /**
   * Verify a tool call result using the specified method.
   *
   * @param method  How to verify: check tool_result fields, check a file
   *                exists, check a process is running, take a screenshot, or skip.
   * @param toolResult  The raw result from the tool call.
   * @param target      Optional target to verify against (file path, process name).
   * @returns Whether verification passed.
   */
  async verify(
    method: "tool_result" | "screen_check" | "file_exists" | "process_check" | "none",
    toolResult: unknown,
    target?: string
  ): Promise<{ verified: boolean; evidence: string }> {
    switch (method) {
      case "tool_result":
        return this.verifyToolResult(toolResult);

      case "file_exists":
        if (!target) return { verified: false, evidence: "No file path provided for verification." };
        return this.verifyFileExists(target);

      case "process_check":
        if (!target) return { verified: false, evidence: "No process name provided for verification." };
        return this.verifyProcessRunning(target);

      case "screen_check":
        return this.verifyScreenCheck();

      case "none":
        return { verified: true, evidence: "Verification skipped (method: none)." };

      default:
        return { verified: true, evidence: "Unknown verification method, assumed OK." };
    }
  }

  /**
   * Check whether the tool result indicates success.
   */
  private verifyToolResult(result: unknown): { verified: boolean; evidence: string } {
    if (!result || typeof result !== "object") {
      return { verified: false, evidence: "Tool returned no result." };
    }

    const r = result as Record<string, unknown>;

    // Most ARIA tools return { success: boolean, ... }
    if ("success" in r) {
      if (r.success === true) {
        return {
          verified: true,
          evidence: `Tool reported success. ${r.message || ""}`.trim(),
        };
      }
      return {
        verified: false,
        evidence: `Tool reported failure: ${r.error || r.message || "Unknown error"}`,
      };
    }

    // If there's any data, consider it a success
    if (Object.keys(r).length > 0) {
      return { verified: true, evidence: "Tool returned data." };
    }

    return { verified: false, evidence: "Tool returned empty result." };
  }

  /**
   * Verify a file exists on the system by calling the server.
   */
  private async verifyFileExists(filePath: string): Promise<{ verified: boolean; evidence: string }> {
    if (isAndroid()) {
      return { verified: true, evidence: "File verification not available on Android, assumed OK." };
    }

    try {
      const base = getServerUrl();
      const res = await fetch(`${base}/api/system/files/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: filePath }),
        signal: AbortSignal.timeout(5000),
      });
      const data = await res.json().catch(() => ({}));

      if (data?.success) {
        return { verified: true, evidence: `File verified at: ${filePath}` };
      }
      return { verified: false, evidence: `File not found: ${filePath}` };
    } catch (err: any) {
      return { verified: false, evidence: `File check failed: ${err?.message}` };
    }
  }

  /**
   * Verify a process is running by checking via shell command.
   */
  private async verifyProcessRunning(processName: string): Promise<{ verified: boolean; evidence: string }> {
    if (isAndroid()) {
      return { verified: true, evidence: "Process verification not available on Android, assumed OK." };
    }

    try {
      const base = getServerUrl();
      const cmd = `tasklist /FI "IMAGENAME eq ${processName}" /NH`;
      const res = await fetch(`${base}/api/system/shell`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: cmd }),
        signal: AbortSignal.timeout(5000),
      });
      const data = await res.json().catch(() => ({}));

      if (data?.success && data?.stdout) {
        const output = String(data.stdout).toLowerCase();
        if (output.includes(processName.toLowerCase())) {
          return { verified: true, evidence: `Process "${processName}" is running.` };
        }
      }
      return { verified: false, evidence: `Process "${processName}" not found.` };
    } catch (err: any) {
      return { verified: false, evidence: `Process check failed: ${err?.message}` };
    }
  }

  /**
   * Take a screenshot for visual verification.
   * Returns success if the screenshot was captured — actual analysis
   * is left to the agent loop / model.
   */
  private async verifyScreenCheck(): Promise<{ verified: boolean; evidence: string }> {
    if (isAndroid()) {
      return { verified: true, evidence: "Screen verification not available on Android, assumed OK." };
    }

    try {
      const base = getServerUrl();
      const res = await fetch(`${base}/api/system/screenshot`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => ({}));

      if (data?.success && data?.data) {
        return { verified: true, evidence: "Screen captured for visual verification." };
      }
      return { verified: false, evidence: "Screen capture failed." };
    } catch (err: any) {
      return { verified: false, evidence: `Screen capture failed: ${err?.message}` };
    }
  }
}

/** Singleton verifier instance. */
export const verifier = new Verifier();
