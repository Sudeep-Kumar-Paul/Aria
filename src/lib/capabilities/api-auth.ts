/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition } from "./api-schema";

export interface ApiCredential {
  apiId: string;
  type: "apiKey" | "bearer" | "basic" | "oauth";
  tokenOrKey: string;
  headerName?: string; // e.g. "X-API-Key" or "Authorization"
  paramName?: string;  // e.g. "api_key" or "key"
  username?: string;
  password?: string;
  expiresAt?: number;
}

/**
 * Secure In-Memory Credential Store.
 * 
 * Strict Security Principles:
 * 1. Credentials reside solely in volatile memory — NEVER persisted to IndexedDB, localStorage, or disk.
 * 2. Credentials are NEVER injected into prompts, LLM context, memories, world model, logs, or events.
 * 3. Credentials are only applied directly to outbound HTTP requests at the network execution boundary.
 * 4. All registered keys are automatically registered in the redaction filter.
 */
export class SecureCredentialStore {
  private credentials = new Map<string, ApiCredential>();
  private activeSecrets = new Set<string>();

  /**
   * Register a credential for an API provider.
   */
  set(apiId: string, credential: ApiCredential): void {
    this.credentials.set(apiId, credential);
    if (credential.tokenOrKey) {
      this.activeSecrets.add(credential.tokenOrKey);
    }
    if (credential.password) {
      this.activeSecrets.add(credential.password);
    }
  }

  /**
   * Retrieve credential for an API provider (internal network boundary only).
   */
  get(apiId: string): ApiCredential | undefined {
    return this.credentials.get(apiId);
  }

  has(apiId: string): boolean {
    return this.credentials.has(apiId);
  }

  remove(apiId: string): boolean {
    const cred = this.credentials.get(apiId);
    if (cred) {
      this.activeSecrets.delete(cred.tokenOrKey);
      if (cred.password) this.activeSecrets.delete(cred.password);
    }
    return this.credentials.delete(apiId);
  }

  clear(): void {
    this.credentials.clear();
    this.activeSecrets.clear();
  }

  /**
   * Inject authentication headers or query parameters onto an outbound request.
   * This is called ONLY immediately before dispatching the HTTP request.
   */
  applyToRequest(
    api: PublicApiDefinition,
    headers: Record<string, string>,
    queryParams: Record<string, string>
  ): { headers: Record<string, string>; queryParams: Record<string, string> } {
    const cred = this.get(api.id);
    if (!cred) return { headers, queryParams };

    const outHeaders = { ...headers };
    const outParams = { ...queryParams };

    if (cred.type === "apiKey") {
      if (cred.paramName || api.auth.paramName) {
        const param = cred.paramName || api.auth.paramName || "api_key";
        outParams[param] = cred.tokenOrKey;
      } else {
        const header = cred.headerName || api.auth.headerName || "X-API-Key";
        outHeaders[header] = cred.tokenOrKey;
      }
    } else if (cred.type === "bearer") {
      outHeaders["Authorization"] = `Bearer ${cred.tokenOrKey}`;
    } else if (cred.type === "basic") {
      const authVal = btoa(`${cred.username || ""}:${cred.password || ""}`);
      outHeaders["Authorization"] = `Basic ${authVal}`;
    }

    return { headers: outHeaders, queryParams: outParams };
  }

  /**
   * Redact any registered credentials from log strings, telemetry, or error messages.
   */
  redact(input: string): string {
    if (!input) return input;
    let sanitized = input;

    for (const secret of this.activeSecrets) {
      if (secret && secret.length >= 4) {
        // Global replace of raw secret with [REDACTED_CREDENTIAL]
        sanitized = sanitized.split(secret).join("[REDACTED_CREDENTIAL]");
      }
    }

    return sanitized;
  }
}

export const credentialStore = new SecureCredentialStore();
