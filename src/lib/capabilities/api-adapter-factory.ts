/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition } from "./api-schema";
import { PublicApiAdapter, type ApiRuntimeAdapter } from "./api-adapter";

/**
 * Generic API Adapter Factory.
 * Synthesizes declarative runtime adapters from API specifications without manually writing code per API.
 */
export class ApiAdapterFactory {
  private adapterCache = new Map<string, ApiRuntimeAdapter>();

  /**
   * Create or retrieve a cached runtime adapter for a public API.
   * If the API requires unsupported browser authentication or is invalid, returns null and marks UNSUPPORTED.
   */
  createAdapter(api: PublicApiDefinition): ApiRuntimeAdapter | null {
    if (this.adapterCache.has(api.id)) {
      return this.adapterCache.get(api.id)!;
    }

    // Safety and support validation
    if (!api.url || !api.url.startsWith("http")) {
      api.status = "UNSUPPORTED";
      return null;
    }

    if (api.auth.type === "oauth" && !api.auth.required) {
      // Optional OAuth is okay
    } else if (api.auth.type === "oauth") {
      // Interactive OAuth flows require browser session
      api.status = "BROWSER_ONLY";
      return null;
    }

    if (api.status === "UNSUPPORTED" || api.status === "BLOCKED") {
      return null;
    }

    const adapter = new PublicApiAdapter(api);
    this.adapterCache.set(api.id, adapter);
    return adapter;
  }

  getAdapter(apiId: string): ApiRuntimeAdapter | undefined {
    return this.adapterCache.get(apiId);
  }

  clearCache(): void {
    this.adapterCache.clear();
  }
}

export const apiAdapterFactory = new ApiAdapterFactory();
