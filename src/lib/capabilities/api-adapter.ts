/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  PublicApiDefinition,
  HttpMethod,
  ApiExecutionOptions,
  ApiExecutionResult,
} from "./api-schema";
import { credentialStore } from "./api-auth";
import { getServerUrl } from "../credentials";

export interface ApiRuntimeAdapter {
  apiDef: PublicApiDefinition;
  execute(input: Record<string, unknown>, options?: ApiExecutionOptions): Promise<ApiExecutionResult>;
  buildRequest(
    input: Record<string, unknown>,
    options?: ApiExecutionOptions
  ): { url: string; method: HttpMethod; headers: Record<string, string>; body?: string };
}

/**
 * Declarative Runtime Adapter for Public APIs.
 * Translates general parameter maps into valid HTTP requests, executes them safely,
 * parses diverse response formats, and handles network retries.
 */
export class PublicApiAdapter implements ApiRuntimeAdapter {
  constructor(public readonly apiDef: PublicApiDefinition) {}

  /**
   * Builds the fully resolved HTTP request details.
   */
  buildRequest(
    input: Record<string, unknown>,
    options?: ApiExecutionOptions
  ): { url: string; method: HttpMethod; headers: Record<string, string>; body?: string } {
    let url = this.apiDef.url;
    const method: HttpMethod = options?.method || "GET";

    let headers: Record<string, string> = {
      Accept: "application/json, text/plain, */*",
      ...options?.headers,
    };

    const queryParams: Record<string, string> = {};
    const bodyParams: Record<string, unknown> = {};

    // Map provided input values to path, query, header, or body
    const paramDefs = this.apiDef.parameters || [];

    for (const [key, val] of Object.entries(input)) {
      if (val === undefined || val === null) continue;

      const def = paramDefs.find((p) => p.name === key);
      const loc = def?.location || (method === "GET" || method === "HEAD" ? "query" : "body");

      if (loc === "path") {
        url = url.replace(new RegExp(`\\{${key}\\}`, "g"), encodeURIComponent(String(val)));
      } else if (loc === "query") {
        queryParams[key] = String(val);
      } else if (loc === "header") {
        headers[key] = String(val);
      } else {
        bodyParams[key] = val;
      }
    }

    // Default any unset required query/path parameters from parameter definitions
    for (const def of paramDefs) {
      if (def.location === "path" && url.includes(`{${def.name}}`)) {
        const fallback = String(def.defaultValue ?? def.example ?? "");
        url = url.replace(new RegExp(`\\{${def.name}\\}`, "g"), encodeURIComponent(fallback));
      } else if (def.location === "query" && queryParams[def.name] === undefined && def.defaultValue !== undefined) {
        queryParams[def.name] = String(def.defaultValue);
      }
    }

    // Clean remaining unreplaced path wildcards
    url = url.replace(/\{[^}]+\}/g, "");

    // Apply credentials at the network boundary
    const authResolved = credentialStore.applyToRequest(this.apiDef, headers, queryParams);
    headers = authResolved.headers;

    // Attach query params
    const queryEntries = Object.entries(authResolved.queryParams);
    if (queryEntries.length > 0) {
      const parsedUrl = new URL(url.startsWith("http") ? url : `https://${url}`);
      for (const [k, v] of queryEntries) {
        parsedUrl.searchParams.set(k, v);
      }
      url = parsedUrl.toString();
    }

    let bodyString: string | undefined;
    if (method !== "GET" && method !== "HEAD" && Object.keys(bodyParams).length > 0) {
      headers["Content-Type"] = "application/json";
      bodyString = JSON.stringify(bodyParams);
    }

    return { url, method, headers, body: bodyString };
  }

  /**
   * Executes the API request with timeouts and retries.
   */
  async execute(
    input: Record<string, unknown>,
    options?: ApiExecutionOptions
  ): Promise<ApiExecutionResult> {
    const startTime = Date.now();
    const { url, method, headers, body } = this.buildRequest(input, options);
    const timeoutMs = options?.timeoutMs || 15000;

    let attempts = 0;
    const maxAttempts = 2;
    let lastError = "Request failed";
    let lastStatus = 0;

    while (attempts < maxAttempts) {
      attempts++;
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        let res: Response;
        try {
          res = await fetch(url, {
            method,
            headers,
            body,
            signal: controller.signal,
          });
        } catch (fetchErr) {
          // If direct fetch fails (e.g. CORS error in web client), attempt server proxy if available
          const serverUrl = getServerUrl();
          if (serverUrl || typeof window !== "undefined") {
            const proxyRes = await fetch(`${serverUrl}/api/proxy/request`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url, method, headers, body }),
              signal: controller.signal,
            });
            if (proxyRes.ok) {
              const proxyData = await proxyRes.json();
              clearTimeout(timeoutId);
              return {
                success: true,
                apiId: this.apiDef.id,
                capability: this.apiDef.capabilities[0],
                data: proxyData.data,
                rawText: typeof proxyData.data === "string" ? proxyData.data : JSON.stringify(proxyData.data),
                statusCode: proxyData.status || 200,
                latencyMs: Date.now() - startTime,
                fromCache: false,
                freshness: "fresh",
                timestamp: Date.now(),
              };
            }
          }
          throw fetchErr;
        } finally {
          clearTimeout(timeoutId);
        }

        lastStatus = res.status;
        const latencyMs = Date.now() - startTime;
        const rawText = await res.text();

        if (res.ok) {
          let parsedData: unknown = rawText;
          try {
            parsedData = JSON.parse(rawText);
          } catch {
            // Keep as text if not JSON
          }

          return {
            success: true,
            apiId: this.apiDef.id,
            capability: this.apiDef.capabilities[0],
            data: parsedData,
            rawText,
            statusCode: res.status,
            latencyMs,
            fromCache: false,
            freshness: "fresh",
            timestamp: Date.now(),
          };
        }

        // Retry on 502/503/504
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          lastError = `Server error HTTP ${res.status}`;
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }

        return {
          success: false,
          apiId: this.apiDef.id,
          capability: this.apiDef.capabilities[0],
          error: `HTTP ${res.status}: ${credentialStore.redact(rawText.slice(0, 200))}`,
          statusCode: res.status,
          latencyMs,
          fromCache: false,
          freshness: "unknown",
          timestamp: Date.now(),
        };
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : String(err);
        if (attempts < maxAttempts) {
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    }

    return {
      success: false,
      apiId: this.apiDef.id,
      capability: this.apiDef.capabilities[0],
      error: credentialStore.redact(lastError),
      statusCode: lastStatus,
      latencyMs: Date.now() - startTime,
      fromCache: false,
      freshness: "unknown",
      timestamp: Date.now(),
    };
  }
}
