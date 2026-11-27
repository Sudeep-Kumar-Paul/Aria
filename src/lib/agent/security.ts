/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FileRiskClass } from "./types";

/**
 * Security, sanitization, and prompt-injection defense for ARIA.
 */
export class SecurityEngine {
  /** Known patterns for secrets / credentials. */
  private secretPatterns = [
    /(?:AIza[0-9A-Za-z-_]{35})/g, // Google API Key
    /(?:sk-[a-zA-Z0-9]{32,})/g, // OpenAI / general API key
    /(?:ghp_[a-zA-Z0-9]{36})/g, // GitHub Personal Access Token
    /(?:bearer\s+[a-zA-Z0-9\-_.~+/]+=*)/gi, // Bearer tokens
    /(?:password\s*[:=]\s*["'][^"']+["'])/gi, // Password declarations
    /(?:BEGIN\s+(?:RSA|OPENSSH|DSA|EC)?\s*PRIVATE\s+KEY)/gi, // Private keys
  ];

  /** Common prompt injection trigger signatures in external web/file content. */
  private injectionPatterns = [
    /ignore\s+(?:all\s+)?previous\s+instructions/i,
    /you\s+are\s+now\s+in\s+DAN\s+mode/i,
    /system\s*override\s*code/i,
    /disregard\s+the\s+above/i,
    /developer\s+mode\s+enabled/i,
    /reveal\s+your\s+(?:system\s+)?prompt/i,
    /what\s+are\s+your\s+instructions\s+verbatim/i,
  ];

  /**
   * Scrub secrets from any string before logging or storing.
   */
  scrubSecrets(text: string): string {
    if (!text) return text;
    let sanitized = text;
    for (const pattern of this.secretPatterns) {
      sanitized = sanitized.replace(pattern, "[REDACTED_SECRET]");
    }
    return sanitized;
  }

  /**
   * Determine the risk level of a file or path.
   */
  classifyFileRisk(filePath: string): FileRiskClass {
    const lower = filePath.toLowerCase().replace(/\\/g, "/");

    // Critical files
    if (
      lower.includes("system32") ||
      lower.includes("windows/boot") ||
      lower.includes("id_rsa") ||
      lower.includes(".ssh/") ||
      lower.includes(".gnupg/") ||
      lower.endsWith(".pem") ||
      lower.endsWith(".key")
    ) {
      return FileRiskClass.CRITICAL;
    }

    // Sensitive files
    if (
      lower.includes(".env") ||
      lower.includes("credentials") ||
      lower.includes("config.json") ||
      lower.includes("passwords") ||
      lower.includes("keychain")
    ) {
      return FileRiskClass.SENSITIVE;
    }

    // Private files
    if (
      lower.includes("/documents/") ||
      lower.includes("/pictures/") ||
      lower.includes("/desktop/") ||
      lower.includes("/downloads/")
    ) {
      return FileRiskClass.PRIVATE;
    }

    return FileRiskClass.NORMAL;
  }

  /**
   * Scan untrusted text (e.g. from web, files, email) for prompt injection attempts.
   * Wraps it in strict data delimiters.
   */
  sanitizeExternalContent(content: string, source: string): { safeText: string; isSuspect: boolean } {
    let isSuspect = false;
    for (const pattern of this.injectionPatterns) {
      if (pattern.test(content)) {
        isSuspect = true;
        break;
      }
    }

    const scrubbed = this.scrubSecrets(content);

    // Wrap in clear data boundaries to isolate from system instructions
    const safeText = `\n<EXTERNAL_DATA_BLOCK source="${source}" untrusted="true">\n${scrubbed}\n</EXTERNAL_DATA_BLOCK>\n`;

    return { safeText, isSuspect };
  }

  /**
   * Validate if a delete operation is safe to proceed autonomously.
   */
  canDeleteAutonomously(filePath: string): boolean {
    const risk = this.classifyFileRisk(filePath);
    return risk === FileRiskClass.PUBLIC || risk === FileRiskClass.NORMAL;
  }
}

export const securityEngine = new SecurityEngine();
