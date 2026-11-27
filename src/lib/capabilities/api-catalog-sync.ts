/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition, ApiAuthType } from "./api-schema";
import { apiCatalog } from "./api-catalog";
import { eventBus } from "../agent/event-bus";

export interface SyncResult {
  success: boolean;
  totalParsed: number;
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
  error?: string;
  sourceUrl: string;
  durationMs: number;
}

const PRIMARY_CATALOG_URL =
  "https://raw.githubusercontent.com/public-apis/public-apis/master/README.md";

const FALLBACK_JSON_MIRROR =
  "https://raw.githubusercontent.com/marcelscruz/public-apis/main/db/database.json";

/**
 * Public APIs Catalog Synchronizer.
 * Fetches machine-readable catalogs or markdown tables from GitHub,
 * normalizes entries, detects diffs, and updates local index.
 */
export class ApiCatalogSync {
  private isSyncing = false;
  private lastSyncTime = 0;

  get syncing(): boolean {
    return this.isSyncing;
  }

  get lastSync(): number {
    return this.lastSyncTime;
  }

  /**
   * Run synchronization process with GitHub public-apis catalog.
   */
  async syncCatalog(customUrl?: string): Promise<SyncResult> {
    if (this.isSyncing) {
      return {
        success: false,
        totalParsed: 0,
        addedCount: 0,
        updatedCount: 0,
        unchangedCount: 0,
        error: "Sync already in progress",
        sourceUrl: customUrl || PRIMARY_CATALOG_URL,
        durationMs: 0,
      };
    }

    this.isSyncing = true;
    const startTime = Date.now();
    eventBus.emit("API_CATALOG_SYNC_STARTED", { timestamp: startTime }, "api-catalog-sync");

    const targetUrl = customUrl || PRIMARY_CATALOG_URL;
    try {
      let rawData = "";
      let isJson = false;

      try {
        const res = await fetch(targetUrl, { signal: AbortSignal.timeout(15000) });
        if (res.ok) {
          rawData = await res.text();
          if (targetUrl.endsWith(".json") || rawData.trim().startsWith("[") || rawData.trim().startsWith("{")) {
            isJson = true;
          }
        } else {
          throw new Error(`HTTP ${res.status} from primary source`);
        }
      } catch (primaryErr) {
        console.warn("[ApiCatalogSync] Primary fetch failed, attempting JSON mirror:", primaryErr);
        // Fallback to JSON mirror
        const fallbackRes = await fetch(FALLBACK_JSON_MIRROR, { signal: AbortSignal.timeout(15000) });
        if (fallbackRes.ok) {
          rawData = await fallbackRes.text();
          isJson = true;
        } else {
          throw primaryErr;
        }
      }

      const parsedApis: PublicApiDefinition[] = isJson
        ? this.parseJsonCatalog(rawData)
        : this.parseMarkdownCatalog(rawData);

      let addedCount = 0;
      let updatedCount = 0;
      let unchangedCount = 0;

      for (const api of parsedApis) {
        const existing = apiCatalog.getById(api.id);
        if (!existing) {
          await apiCatalog.updateApi(api);
          addedCount++;
        } else {
          // Check if metadata changed
          if (
            existing.url !== api.url ||
            existing.auth.type !== api.auth.type ||
            existing.description !== api.description
          ) {
            await apiCatalog.updateApi({
              ...existing,
              ...api,
              // Retain empirical reliability and performance history
              reliability: existing.reliability,
              latencyMs: existing.latencyMs,
              lastChecked: existing.lastChecked,
              lastSuccessfulCall: existing.lastSuccessfulCall,
            });
            updatedCount++;
          } else {
            unchangedCount++;
          }
        }
      }

      this.lastSyncTime = Date.now();
      const durationMs = this.lastSyncTime - startTime;

      const result: SyncResult = {
        success: true,
        totalParsed: parsedApis.length,
        addedCount,
        updatedCount,
        unchangedCount,
        sourceUrl: targetUrl,
        durationMs,
      };

      eventBus.emit("API_CATALOG_SYNC_COMPLETED", result as unknown as Record<string, unknown>, "api-catalog-sync");
      return result;
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.warn("[ApiCatalogSync] Sync failed, maintaining offline catalog:", errorMsg);
      const durationMs = Date.now() - startTime;

      const failureResult: SyncResult = {
        success: false,
        totalParsed: 0,
        addedCount: 0,
        updatedCount: 0,
        unchangedCount: 0,
        error: errorMsg,
        sourceUrl: targetUrl,
        durationMs,
      };

      eventBus.emit("API_CATALOG_SYNC_COMPLETED", failureResult as unknown as Record<string, unknown>, "api-catalog-sync");
      return failureResult;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Parses standard GitHub public-apis README Markdown tables.
   * Format: | API | Description | Auth | HTTPS | CORS |
   */
  parseMarkdownCatalog(markdown: string): PublicApiDefinition[] {
    const lines = markdown.split(/\r?\n/);
    const apis: PublicApiDefinition[] = [];
    let currentCategory = "General";

    // Table regex: | [Name](url) | Description | Auth | HTTPS | CORS |
    const rowRegex = /^\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*([^|]+)\|\s*([^|]*)\|\s*([^|]*)\|\s*([^|]*)\|/;

    for (const line of lines) {
      const trimmed = line.trim();

      // Detect Markdown headers for category e.g. "### Animals" or "## Weather"
      if (trimmed.startsWith("### ") || trimmed.startsWith("## ")) {
        currentCategory = trimmed.replace(/^#+\s*/, "").replace(/[^\w\s&]/g, "").trim();
        continue;
      }

      const match = trimmed.match(rowRegex);
      if (match) {
        const [, name, url, rawDesc, rawAuth, rawHttps, rawCors] = match;
        const cleanName = name.trim();
        const cleanUrl = url.trim();
        const cleanDesc = rawDesc.trim();
        const authStr = rawAuth.trim().toLowerCase();
        const httpsStr = rawHttps.trim().toLowerCase();
        const corsStr = rawCors.trim().toLowerCase();

        let authType: ApiAuthType = "none";
        let authRequired = false;
        if (authStr.includes("apikey") || authStr.includes("api key")) {
          authType = "apiKey";
          authRequired = true;
        } else if (authStr.includes("oauth")) {
          authType = "oauth";
          authRequired = true;
        } else if (authStr.includes("user-agent")) {
          authType = "none";
        } else if (authStr && !authStr.includes("no") && authStr !== "none" && authStr !== "`no`") {
          authType = "apiKey";
          authRequired = true;
        }

        const isHttps = httpsStr === "yes" || httpsStr === "`yes`" || cleanUrl.startsWith("https://");
        const isCors = corsStr === "yes" || corsStr === "`yes`" ? true : corsStr === "no" ? false : "unknown";

        const id = `pub_${cleanName.toLowerCase().replace(/[^\w]/g, "_")}`;

        // Infer basic capabilities from name, description, and category
        const capabilities = this.inferCapabilities(cleanName, cleanDesc, currentCategory);

        apis.push({
          id,
          name: cleanName,
          description: cleanDesc,
          category: currentCategory,
          url: cleanUrl,
          auth: {
            type: authType,
            required: authRequired,
          },
          https: isHttps,
          cors: isCors,
          status: authRequired ? "AUTH_REQUIRED" : "SUPPORTED",
          capabilities,
          reliability: 0.85,
        });
      }
    }

    return apis;
  }

  /**
   * Parses JSON catalog structures from community mirrors.
   */
  parseJsonCatalog(jsonText: string): PublicApiDefinition[] {
    const apis: PublicApiDefinition[] = [];
    try {
      const data = JSON.parse(jsonText);
      const list = Array.isArray(data) ? data : data.entries || data.apis || [];

      for (const item of list) {
        if (!item || (!item.API && !item.name)) continue;
        const name = String(item.API || item.name).trim();
        const url = String(item.Link || item.url || "").trim();
        const desc = String(item.Description || item.description || "").trim();
        const cat = String(item.Category || item.category || "General").trim();
        const authRaw = String(item.Auth || item.auth || "").toLowerCase();
        const httpsRaw = String(item.HTTPS || item.https || "").toLowerCase();
        const corsRaw = String(item.Cors || item.cors || "").toLowerCase();

        let authType: ApiAuthType = "none";
        let authRequired = false;
        if (authRaw.includes("apikey") || authRaw.includes("api key")) {
          authType = "apiKey";
          authRequired = true;
        } else if (authRaw.includes("oauth")) {
          authType = "oauth";
          authRequired = true;
        }

        const isHttps = httpsRaw === "yes" || httpsRaw === "true" || url.startsWith("https://");
        const isCors = corsRaw === "yes" || corsRaw === "true" ? true : corsRaw === "no" ? false : "unknown";

        const id = `pub_${name.toLowerCase().replace(/[^\w]/g, "_")}`;
        const capabilities = this.inferCapabilities(name, desc, cat);

        apis.push({
          id,
          name,
          description: desc,
          category: cat,
          url,
          auth: { type: authType, required: authRequired },
          https: isHttps,
          cors: isCors,
          status: authRequired ? "AUTH_REQUIRED" : "SUPPORTED",
          capabilities,
          reliability: 0.85,
        });
      }
    } catch (e) {
      console.warn("[ApiCatalogSync] Failed to parse JSON catalog:", e);
    }
    return apis;
  }

  /**
   * Helper to dynamically infer capability tags from catalog descriptors.
   */
  private inferCapabilities(name: string, description: string, category: string): string[] {
    const text = `${name} ${description} ${category}`.toLowerCase();
    const caps = new Set<string>();

    if (text.includes("weather") || text.includes("forecast") || text.includes("temperature") || text.includes("rain")) {
      caps.add("weather.lookup");
    }
    if (text.includes("currency") || text.includes("forex") || text.includes("exchange rate")) {
      caps.add("currency.convert");
    }
    if (text.includes("crypto") || text.includes("bitcoin") || text.includes("ethereum") || text.includes("blockchain")) {
      caps.add("crypto.lookup");
    }
    if (text.includes("map") || text.includes("geocode") || text.includes("location") || text.includes("coordinates")) {
      caps.add("maps.geocode");
    }
    if (text.includes("book") || text.includes("isbn") || text.includes("author") || text.includes("library")) {
      caps.add("books.search");
    }
    if (text.includes("movie") || text.includes("film") || text.includes("tv") || text.includes("series")) {
      caps.add("movies.search");
    }
    if (text.includes("music") || text.includes("song") || text.includes("track") || text.includes("artist")) {
      caps.add("music.search");
    }
    if (text.includes("dictionary") || text.includes("definition") || text.includes("word") || text.includes("synonym")) {
      caps.add("dictionary.lookup");
    }
    if (text.includes("news") || text.includes("headline") || text.includes("article")) {
      caps.add("news.search");
    }
    if (text.includes("astronomy") || text.includes("nasa") || text.includes("space") || text.includes("planet")) {
      caps.add("astronomy.lookup");
    }
    if (text.includes("science") || text.includes("physics") || text.includes("math") || text.includes("earthquake")) {
      caps.add("science.lookup");
    }
    if (text.includes("country") || text.includes("countries") || text.includes("capital") || text.includes("population")) {
      caps.add("country.lookup");
    }
    if (text.includes("time") || text.includes("timezone") || text.includes("calendar")) {
      caps.add("timezone.lookup");
    }

    if (caps.size === 0) {
      // Default fallback tag
      const safeCat = category.toLowerCase().replace(/[^\w]/g, "_");
      caps.add(`${safeCat}.lookup`);
    }

    return Array.from(caps);
  }
}

export const apiCatalogSync = new ApiCatalogSync();
