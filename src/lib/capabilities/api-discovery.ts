/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition } from "./api-schema";
import { apiCatalog } from "./api-catalog";
import { eventBus } from "../agent/event-bus";

export interface CandidateDiscovery {
  api: PublicApiDefinition;
  relevanceScore: number;
  matchedCapability?: string;
  matchedKeywords: string[];
}

export interface DiscoveryResult {
  goal: string;
  inferredCapability?: string;
  candidates: CandidateDiscovery[];
  hasCapabilityGap: boolean;
  timestamp: number;
}

/**
 * API Discovery Engine.
 * Dynamically resolves capability gaps and discovers suitable API providers from the catalog.
 */
export class ApiDiscoveryEngine {
  /**
   * Discovers candidate APIs to satisfy a user goal or sub-task.
   */
  discoverForGoal(goal: string): DiscoveryResult {
    const inferredCap = this.inferRequiredCapability(goal);
    const tokens = goal.toLowerCase().split(/\s+/).filter((t) => t.length > 2);

    let candidates: CandidateDiscovery[] = [];

    // 1. If we matched a specific capability tag, prioritize providers for that tag
    if (inferredCap) {
      const providers = apiCatalog.findByCapability(inferredCap);
      candidates = providers.map((api) => ({
        api,
        relevanceScore: 0.9 + (api.reliability || 0.8) * 0.1,
        matchedCapability: inferredCap,
        matchedKeywords: [inferredCap],
      }));
    }

    // 2. Supplement with semantic token matching across catalog
    const searchMatches = apiCatalog.search(goal);
    for (const api of searchMatches) {
      if (!candidates.some((c) => c.api.id === api.id)) {
        const matchedKeywords = tokens.filter((t) =>
          `${api.name} ${api.description} ${api.category}`.toLowerCase().includes(t)
        );
        if (matchedKeywords.length > 0) {
          const relevance = Math.min(0.85, 0.4 + matchedKeywords.length * 0.15);
          candidates.push({
            api,
            relevanceScore: relevance,
            matchedCapability: api.capabilities[0],
            matchedKeywords,
          });
        }
      }
    }

    // Sort by relevance score descending
    candidates.sort((a, b) => b.relevanceScore - a.relevanceScore);

    const result: DiscoveryResult = {
      goal,
      inferredCapability: inferredCap || undefined,
      candidates,
      hasCapabilityGap: candidates.length > 0,
      timestamp: Date.now(),
    };

    if (candidates.length > 0) {
      eventBus.emit(
        "API_DISCOVERED",
        {
          goal,
          topApiId: candidates[0].api.id,
          candidateCount: candidates.length,
          capability: inferredCap,
        },
        "api-discovery"
      );
    }

    return result;
  }

  /**
   * Find candidate APIs directly providing an explicit capability tag.
   */
  discoverByCapability(capability: string): PublicApiDefinition[] {
    return apiCatalog.findByCapability(capability);
  }

  /**
   * Analyze goal text to infer standard capability ontology tag.
   */
  inferRequiredCapability(goal: string): string | null {
    const text = goal.toLowerCase();

    if (/\b(weather|temperature|forecast|rain|humidity|climate)\b/.test(text)) {
      return "weather.lookup";
    }
    if (/\b(currency|exchange rate|convert usd|convert inr|forex|fx)\b/.test(text)) {
      return "currency.convert";
    }
    if (/\b(crypto|bitcoin|ethereum|btc|eth|crypto price)\b/.test(text)) {
      return "crypto.lookup";
    }
    if (/\b(geocode|coordinates|latitude|longitude|where is|locate)\b/.test(text)) {
      return "maps.geocode";
    }
    if (/\b(dictionary|define|meaning of|definition of|synonym|rhyme)\b/.test(text)) {
      return "dictionary.lookup";
    }
    if (/\b(book|isbn|author|novel|literature)\b/.test(text)) {
      return "books.search";
    }
    if (/\b(movie|tv show|series|actor|cinema|film)\b/.test(text)) {
      return "movies.search";
    }
    if (/\b(news|headline|current event|breaking news)\b/.test(text)) {
      return "news.search";
    }
    if (/\b(astronomy|nasa|planet|space station|iss|mars|galaxy)\b/.test(text)) {
      return "astronomy.lookup";
    }
    if (/\b(earthquake|seismic|geology|magnitude)\b/.test(text)) {
      return "earthquake.lookup";
    }
    if (/\b(country|capital of|population of|borders of)\b/.test(text)) {
      return "country.lookup";
    }
    if (/\b(timezone|current time in|what time is it in)\b/.test(text)) {
      return "timezone.lookup";
    }

    return null;
  }
}

export const apiDiscovery = new ApiDiscoveryEngine();
