/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getPlatform } from "../platform";

export interface ToolCapability {
  name: string;
  purpose: string;
  keywords: string[];
  inputs: Record<string, string>;
  outputs: Record<string, string>;
  sideEffects: string[];
  permission: string;
  risk: "low" | "medium" | "high" | "critical";
  reversibility: "reversible" | "partially_reversible" | "irreversible";
  platform: "all" | "windows" | "android";
  isDynamic?: boolean;
  apiId?: string;
}

/**
 * Capability Registry describing all accessible tools and enabling dynamic composition.
 */
export class ToolRegistry {
  private tools = new Map<string, ToolCapability>();

  constructor() {
    this.registerAllCapabilities();
  }

  register(cap: ToolCapability): void {
    this.tools.set(cap.name, cap);
  }

  registerDynamic(cap: ToolCapability & { apiId?: string }): void {
    this.tools.set(cap.name, {
      ...cap,
      isDynamic: true,
    });
  }

  get(name: string): ToolCapability | undefined {
    return this.tools.get(name);
  }

  getAll(): ToolCapability[] {
    return Array.from(this.tools.values());
  }

  getAvailableForCurrentPlatform(): ToolCapability[] {
    const currentPlatform = getPlatform();
    return this.getAll().filter(
      (t) => t.platform === "all" || t.platform === currentPlatform
    );
  }

  /**
   * Find tools matching user goal keywords.
   */
  findToolsForKeywords(keywords: string[]): ToolCapability[] {
    const available = this.getAvailableForCurrentPlatform();
    const scored: Array<{ tool: ToolCapability; score: number }> = [];

    for (const tool of available) {
      let score = 0;
      for (const kw of keywords) {
        const lower = kw.toLowerCase();
        if (tool.name.toLowerCase().includes(lower)) score += 3;
        if (tool.keywords.some((k) => k.toLowerCase().includes(lower))) score += 2;
        if (tool.purpose.toLowerCase().includes(lower)) score += 1;
      }
      if (score > 0) {
        scored.push({ tool, score });
      }
    }

    return scored.sort((a, b) => b.score - a.score).map((item) => item.tool);
  }

  private registerAllCapabilities(): void {
    this.register({
      name: "openSystemApp",
      purpose: "Open or focus desktop application or URL",
      keywords: ["open", "launch", "start", "app", "browser"],
      inputs: { target: "Application or URL string" },
      outputs: { success: "boolean" },
      sideEffects: ["Spawns process", "Changes active window"],
      permission: "computer.control",
      risk: "low",
      reversibility: "reversible",
      platform: "windows",
    });

    this.register({
      name: "createLocalFile",
      purpose: "Create a new local file on the filesystem",
      keywords: ["create", "write", "file", "save", "document"],
      inputs: { filename: "string", content: "string" },
      outputs: { success: "boolean", path: "string" },
      sideEffects: ["Writes file to disk"],
      permission: "filesystem.write",
      risk: "medium",
      reversibility: "reversible",
      platform: "windows",
    });

    this.register({
      name: "readLocalFile",
      purpose: "Read text contents of a local file",
      keywords: ["read", "view", "file", "examine", "inspect"],
      inputs: { filename: "string" },
      outputs: { content: "string" },
      sideEffects: [],
      permission: "filesystem.read",
      risk: "low",
      reversibility: "reversible",
      platform: "windows",
    });

    this.register({
      name: "findFiles",
      purpose: "Search filesystem for files by name pattern",
      keywords: ["find", "search", "locate", "files"],
      inputs: { query: "string", startDir: "optional string" },
      outputs: { results: "array of file paths" },
      sideEffects: [],
      permission: "filesystem.read",
      risk: "low",
      reversibility: "reversible",
      platform: "windows",
    });

    this.register({
      name: "captureScreen",
      purpose: "Capture current desktop display screenshot",
      keywords: ["screen", "screenshot", "display", "capture", "see"],
      inputs: { reason: "string" },
      outputs: { data: "base64 image", mimeType: "string" },
      sideEffects: [],
      permission: "computer.observe",
      risk: "low",
      reversibility: "reversible",
      platform: "windows",
    });

    this.register({
      name: "executeShellCommand",
      purpose: "Execute raw command in PowerShell or cmd",
      keywords: ["run", "command", "shell", "terminal", "powershell"],
      inputs: { command: "string" },
      outputs: { stdout: "string", stderr: "string", exitCode: "number" },
      sideEffects: ["Arbitrary system mutation"],
      permission: "terminal.execute",
      risk: "high",
      reversibility: "partially_reversible",
      platform: "windows",
    });

    this.register({
      name: "adjustVolume",
      purpose: "Adjust audio volume or mute state",
      keywords: ["volume", "sound", "mute", "unmute", "audio"],
      inputs: { level: "number", relative: "boolean", mute: "boolean" },
      outputs: { success: "boolean", currentVolume: "number" },
      sideEffects: ["Changes speaker volume"],
      permission: "device.control",
      risk: "low",
      reversibility: "reversible",
      platform: "all",
    });

    this.register({
      name: "manageCall",
      purpose: "Answer or reject incoming mobile phone call",
      keywords: ["call", "phone", "answer", "reject", "speaker"],
      inputs: { action: "answer | reject" },
      outputs: { success: "boolean" },
      sideEffects: ["Modifies telephony state"],
      permission: "phone.manage",
      risk: "medium",
      reversibility: "reversible",
      platform: "android",
    });

    this.register({
      name: "sendNotification",
      purpose: "Dispatch user push notification",
      keywords: ["notify", "notification", "remind", "alert"],
      inputs: { title: "string", body: "string" },
      outputs: { success: "boolean" },
      sideEffects: ["Pushes system notification"],
      permission: "notification.send",
      risk: "low",
      reversibility: "reversible",
      platform: "all",
    });
  }
}

export const toolRegistry = new ToolRegistry();
