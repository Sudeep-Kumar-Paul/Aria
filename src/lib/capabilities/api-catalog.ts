/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicApiDefinition } from "./api-schema";

const CATALOG_DB_NAME = "aria_public_apis_db";
const CATALOG_STORE_NAME = "api_catalog";
const CATALOG_DB_VERSION = 1;

/**
 * Built-in production seed catalog containing normalized, high-utility public APIs
 * with zero-credential access, verified endpoints, and dynamic capability tags.
 */
export const SEED_PUBLIC_APIS: PublicApiDefinition[] = [
  // ── Weather & Climate ───────────────────────────────────────────────────
  {
    id: "api_open_meteo",
    name: "Open-Meteo",
    description: "Free and open-source weather forecast API with hourly & daily forecasts, air quality, and marine weather.",
    category: "Weather",
    url: "https://api.open-meteo.com/v1/forecast",
    documentationUrl: "https://open-meteo.com/en/docs",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["weather.lookup", "temperature.current", "forecast.daily"],
    reliability: 0.98,
    latencyMs: 140,
    parameters: [
      { name: "latitude", type: "number", location: "query", required: true, example: 12.9716 },
      { name: "longitude", type: "number", location: "query", required: true, example: 77.5946 },
      { name: "current_weather", type: "boolean", location: "query", required: false, defaultValue: true },
    ],
    endpoints: [
      {
        path: "/v1/forecast",
        method: "GET",
        parameters: [
          { name: "latitude", type: "number", location: "query", required: true },
          { name: "longitude", type: "number", location: "query", required: true },
          { name: "current_weather", type: "boolean", location: "query", required: false },
        ],
        safeReadOnly: true,
        responseType: "json",
      },
    ],
  },
  {
    id: "api_wttr_in",
    name: "wttr.in",
    description: "Concise weather forecast service with multi-format responses (text/JSON/ANSI).",
    category: "Weather",
    url: "https://wttr.in",
    documentationUrl: "https://github.com/chubin/wttr.in",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["weather.lookup", "weather.report"],
    reliability: 0.94,
    latencyMs: 210,
    parameters: [
      { name: "location", type: "string", location: "path", required: false, example: "Bengaluru" },
      { name: "format", type: "string", location: "query", required: false, defaultValue: "j1" },
    ],
  },

  // ── Currency & Finance ──────────────────────────────────────────────────
  {
    id: "api_frankfurter",
    name: "Frankfurter Currency API",
    description: "Open-source foreign exchange rates API published by the European Central Bank.",
    category: "Currency Exchange",
    url: "https://api.frankfurter.app/latest",
    documentationUrl: "https://www.frankfurter.app/docs/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["currency.convert", "forex.rates", "finance.lookup"],
    reliability: 0.97,
    latencyMs: 160,
    parameters: [
      { name: "from", type: "string", location: "query", required: false, example: "USD" },
      { name: "to", type: "string", location: "query", required: false, example: "INR" },
      { name: "amount", type: "number", location: "query", required: false, defaultValue: 1 },
    ],
  },
  {
    id: "api_exchangerate_open",
    name: "ExchangeRate API",
    description: "Real-time exchange rates and conversion with multi-currency support.",
    category: "Currency Exchange",
    url: "https://open.er-api.com/v6/latest",
    documentationUrl: "https://www.exchangerate-api.com/docs/free",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["currency.convert", "forex.rates"],
    reliability: 0.95,
    latencyMs: 190,
    parameters: [
      { name: "base", type: "string", location: "path", required: false, example: "USD" },
    ],
  },
  {
    id: "api_coingecko",
    name: "CoinGecko Crypto Public API",
    description: "Live crypto prices, market capitalization, volume, and currency tickers.",
    category: "Cryptocurrency",
    url: "https://api.coingecko.com/api/v3/simple/price",
    documentationUrl: "https://docs.coingecko.com/v3.0.1/reference/simple-price",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["crypto.lookup", "finance.lookup", "currency.convert"],
    reliability: 0.93,
    latencyMs: 280,
    parameters: [
      { name: "ids", type: "string", location: "query", required: true, example: "bitcoin,ethereum" },
      { name: "vs_currencies", type: "string", location: "query", required: true, example: "usd,inr" },
    ],
  },

  // ── Geocoding, Geography & Maps ─────────────────────────────────────────
  {
    id: "api_nominatim",
    name: "Nominatim OpenStreetMap",
    description: "OpenStreetMap search by name and address (geocoding) and reverse geocoding.",
    category: "Geocoding",
    url: "https://nominatim.openstreetmap.org/search",
    documentationUrl: "https://nominatim.org/release-docs/latest/api/Search/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["maps.geocode", "location.lookup", "geography.coordinates"],
    reliability: 0.96,
    latencyMs: 310,
    parameters: [
      { name: "q", type: "string", location: "query", required: true, example: "Bengaluru, India" },
      { name: "format", type: "string", location: "query", required: false, defaultValue: "json" },
      { name: "limit", type: "number", location: "query", required: false, defaultValue: 3 },
    ],
  },
  {
    id: "api_rest_countries",
    name: "REST Countries",
    description: "Information about world countries including capital, borders, population, currency, and languages.",
    category: "Open Data",
    url: "https://restcountries.com/v3.1/name",
    documentationUrl: "https://restcountries.com/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["country.lookup", "geography.lookup", "language.lookup"],
    reliability: 0.96,
    latencyMs: 240,
    parameters: [
      { name: "name", type: "string", location: "path", required: true, example: "India" },
    ],
  },
  {
    id: "api_zippopotam",
    name: "Zippopotam.us",
    description: "Postal code lookup and place geocoding across 60+ countries.",
    category: "Geocoding",
    url: "https://api.zippopotam.us",
    documentationUrl: "https://zippopotam.us/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["postal.lookup", "maps.geocode"],
    reliability: 0.92,
    latencyMs: 180,
    parameters: [
      { name: "country", type: "string", location: "path", required: true, example: "us" },
      { name: "zip", type: "string", location: "path", required: true, example: "90210" },
    ],
  },

  // ── Dictionaries & Knowledge ────────────────────────────────────────────
  {
    id: "api_free_dictionary",
    name: "Free Dictionary API",
    description: "English word definitions, pronunciations, phonetics, parts of speech, and usage examples.",
    category: "Dictionaries",
    url: "https://api.dictionaryapi.dev/api/v2/entries/en",
    documentationUrl: "https://dictionaryapi.dev/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["dictionary.lookup", "word.define", "language.phonetics"],
    reliability: 0.97,
    latencyMs: 190,
    parameters: [
      { name: "word", type: "string", location: "path", required: true, example: "intelligence" },
    ],
  },
  {
    id: "api_datamuse",
    name: "Datamuse Vocabulary API",
    description: "Word-finding query engine for synonyms, antonyms, rhymes, and semantic associations.",
    category: "Dictionaries",
    url: "https://api.datamuse.com/words",
    documentationUrl: "https://www.datamuse.com/api/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["dictionary.lookup", "synonyms.lookup", "words.rhyme"],
    reliability: 0.98,
    latencyMs: 110,
    parameters: [
      { name: "ml", type: "string", location: "query", required: false, description: "Means like (synonyms)" },
      { name: "rel_rhy", type: "string", location: "query", required: false, description: "Rhymes with" },
      { name: "max", type: "number", location: "query", required: false, defaultValue: 10 },
    ],
  },
  {
    id: "api_wikipedia_rest",
    name: "Wikipedia REST API",
    description: "Structured Wikipedia summary, page content, and metadata query service.",
    category: "Books",
    url: "https://en.wikipedia.org/api/rest_v1/page/summary",
    documentationUrl: "https://en.wikipedia.org/api/rest_v1/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["knowledge.lookup", "encyclopedia.summary", "news.search"],
    reliability: 0.99,
    latencyMs: 150,
    parameters: [
      { name: "title", type: "string", location: "path", required: true, example: "Artificial_intelligence" },
    ],
  },

  // ── Science, Space & Earth ──────────────────────────────────────────────
  {
    id: "api_nasa_apod",
    name: "NASA Astronomy Picture of the Day",
    description: "Daily astronomy imagery and explanations from NASA astrophotography archives.",
    category: "Science & Math",
    url: "https://api.nasa.gov/planetary/apod",
    documentationUrl: "https://api.nasa.gov/",
    auth: { type: "apiKey", required: false, paramName: "api_key", description: "Uses DEMO_KEY by default" },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["astronomy.lookup", "image.search", "science.lookup"],
    reliability: 0.96,
    latencyMs: 320,
    parameters: [
      { name: "api_key", type: "string", location: "query", required: false, defaultValue: "DEMO_KEY" },
      { name: "date", type: "string", location: "query", required: false, example: "2026-09-01" },
    ],
  },
  {
    id: "api_open_notify_iss",
    name: "Open Notify ISS Tracker",
    description: "Current International Space Station location and astronaut manifest in space.",
    category: "Science & Math",
    url: "http://api.open-notify.org/iss-now.json",
    documentationUrl: "http://open-notify.org/Open-Notify-API/ISS-Location-Now/",
    auth: { type: "none", required: false },
    https: false,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["science.lookup", "iss.location", "astronomy.lookup"],
    reliability: 0.91,
    latencyMs: 260,
    parameters: [],
  },
  {
    id: "api_usgs_earthquakes",
    name: "USGS Earthquakes Feed",
    description: "Real-time global seismic and earthquake events from United States Geological Survey.",
    category: "Environment",
    url: "https://earthquake.usgs.gov/fdsnws/event/1/query",
    documentationUrl: "https://earthquake.usgs.gov/fdsnws/event/1/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["earthquake.lookup", "environment.lookup", "science.lookup"],
    reliability: 0.98,
    latencyMs: 290,
    parameters: [
      { name: "format", type: "string", location: "query", required: false, defaultValue: "geojson" },
      { name: "minmagnitude", type: "number", location: "query", required: false, defaultValue: 4.5 },
      { name: "limit", type: "number", location: "query", required: false, defaultValue: 10 },
    ],
  },

  // ── Books & Media ───────────────────────────────────────────────────────
  {
    id: "api_open_library",
    name: "Open Library Books API",
    description: "Global open book catalog search for authors, titles, ISBNs, and book editions.",
    category: "Books",
    url: "https://openlibrary.org/search.json",
    documentationUrl: "https://openlibrary.org/developers/api",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["books.search", "media.search", "author.lookup"],
    reliability: 0.95,
    latencyMs: 380,
    parameters: [
      { name: "q", type: "string", location: "query", required: true, example: "Artificial Intelligence" },
      { name: "limit", type: "number", location: "query", required: false, defaultValue: 5 },
    ],
  },
  {
    id: "api_tvmaze",
    name: "TVMaze Television Schedule & Shows",
    description: "Television series schedule, cast, episode guide, and streaming metadata.",
    category: "Entertainment",
    url: "https://api.tvmaze.com/search/shows",
    documentationUrl: "https://www.tvmaze.com/api",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["movies.search", "tv.lookup", "media.search"],
    reliability: 0.97,
    latencyMs: 220,
    parameters: [
      { name: "q", type: "string", location: "query", required: true, example: "Doctor Who" },
    ],
  },

  // ── Utilities & Time ────────────────────────────────────────────────────
  {
    id: "api_world_time",
    name: "World Time API",
    description: "Accurate current time, timezone offsets, daylight saving status, and unixtime.",
    category: "Calendar",
    url: "https://worldtimeapi.org/api/timezone",
    documentationUrl: "http://worldtimeapi.org/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["timezone.lookup", "calendar.lookup", "time.current"],
    reliability: 0.95,
    latencyMs: 170,
    parameters: [
      { name: "area", type: "string", location: "path", required: false, example: "Asia" },
      { name: "location", type: "string", location: "path", required: false, example: "Kolkata" },
    ],
  },
  {
    id: "api_agify",
    name: "Agify.io",
    description: "Estimates probable age of a person based on their given first name.",
    category: "Personality",
    url: "https://api.agify.io",
    documentationUrl: "https://agify.io/",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["demographics.lookup", "name.analyze"],
    reliability: 0.94,
    latencyMs: 230,
    parameters: [
      { name: "name", type: "string", location: "query", required: true, example: "Sudeep" },
    ],
  },
  {
    id: "api_hackernews",
    name: "Hacker News Firebase API",
    description: "Top stories, new items, and user profiles from Hacker News.",
    category: "News",
    url: "https://hacker-news.firebaseio.com/v0/topstories.json",
    documentationUrl: "https://github.com/HackerNews/API",
    auth: { type: "none", required: false },
    https: true,
    cors: true,
    status: "SUPPORTED",
    capabilities: ["news.search", "tech.news", "developer.lookup"],
    reliability: 0.99,
    latencyMs: 140,
    parameters: [],
  },
];

/**
 * Public API Catalog Manager maintaining in-memory indexes and IndexedDB storage.
 */
export class PublicApiCatalog {
  private apis = new Map<string, PublicApiDefinition>();
  private categoryIndex = new Map<string, Set<string>>();
  private capabilityIndex = new Map<string, Set<string>>();
  private initialized = false;

  constructor() {
    this.loadSeedCatalog();
  }

  private loadSeedCatalog(): void {
    for (const api of SEED_PUBLIC_APIS) {
      this.indexApi(api);
    }
  }

  private indexApi(api: PublicApiDefinition): void {
    this.apis.set(api.id, api);

    // Category index
    const catKey = api.category.toLowerCase().trim();
    if (!this.categoryIndex.has(catKey)) {
      this.categoryIndex.set(catKey, new Set());
    }
    this.categoryIndex.get(catKey)!.add(api.id);

    // Capability index
    for (const cap of api.capabilities) {
      const capKey = cap.toLowerCase().trim();
      if (!this.capabilityIndex.has(capKey)) {
        this.capabilityIndex.set(capKey, new Set());
      }
      this.capabilityIndex.get(capKey)!.add(api.id);
    }
  }

  /**
   * Initializes catalog from persistent storage (IndexedDB), merging with seed catalog.
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    try {
      if (typeof indexedDB !== "undefined") {
        const stored = await this.readAllFromIndexedDB();
        for (const api of stored) {
          this.indexApi(api);
        }
      }
    } catch (e) {
      console.warn("[PublicApiCatalog] IndexedDB init warning, using seed catalog:", e);
    }
  }

  getAll(): PublicApiDefinition[] {
    return Array.from(this.apis.values());
  }

  getById(id: string): PublicApiDefinition | undefined {
    return this.apis.get(id);
  }

  findByCategory(category: string): PublicApiDefinition[] {
    const ids = this.categoryIndex.get(category.toLowerCase().trim());
    if (!ids) return [];
    return Array.from(ids).map((id) => this.apis.get(id)!).filter(Boolean);
  }

  findByCapability(capabilityTag: string): PublicApiDefinition[] {
    const ids = this.capabilityIndex.get(capabilityTag.toLowerCase().trim());
    if (!ids) return [];
    return Array.from(ids).map((id) => this.apis.get(id)!).filter(Boolean);
  }

  /**
   * Search APIs by keyword against name, description, category, and capabilities.
   */
  search(query: string): PublicApiDefinition[] {
    if (!query || !query.trim()) return this.getAll();
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);

    const scored: Array<{ api: PublicApiDefinition; score: number }> = [];

    for (const api of this.apis.values()) {
      let score = 0;
      const text = `${api.name} ${api.description} ${api.category} ${api.capabilities.join(" ")}`.toLowerCase();

      for (const token of tokens) {
        if (api.name.toLowerCase().includes(token)) score += 5;
        if (api.capabilities.some((c) => c.toLowerCase().includes(token))) score += 4;
        if (api.category.toLowerCase().includes(token)) score += 3;
        if (api.description.toLowerCase().includes(token)) score += 1;
      }

      if (score > 0) {
        scored.push({ api, score });
      }
    }

    return scored.sort((a, b) => b.score - a.score).map((item) => item.api);
  }

  /**
   * Update or insert an API definition into memory and persistence.
   */
  async updateApi(api: PublicApiDefinition): Promise<void> {
    this.indexApi(api);
    try {
      if (typeof indexedDB !== "undefined") {
        await this.writeToIndexedDB(api);
      }
    } catch (e) {
      console.warn(`[PublicApiCatalog] Failed to persist API update ${api.id}:`, e);
    }
  }

  /**
   * Bulk import new or updated APIs.
   */
  async saveCatalog(apis: PublicApiDefinition[]): Promise<void> {
    for (const api of apis) {
      this.indexApi(api);
      try {
        if (typeof indexedDB !== "undefined") {
          await this.writeToIndexedDB(api);
        }
      } catch {
        /* ignore individual write failures in bulk */
      }
    }
  }

  getStats(): {
    total: number;
    supported: number;
    available: number;
    free: number;
    authenticated: number;
    degraded: number;
    unavailable: number;
  } {
    let supported = 0;
    let available = 0;
    let free = 0;
    let authenticated = 0;
    let degraded = 0;
    let unavailable = 0;

    for (const api of this.apis.values()) {
      if (api.status === "SUPPORTED" || api.status === "SUPPORTED_WITH_CREDENTIALS") supported++;
      if (api.status === "SUPPORTED") available++;
      if (!api.auth.required || api.auth.type === "none") free++;
      if (api.auth.required && api.auth.type !== "none") authenticated++;
      if (api.status === "AUTH_REQUIRED") degraded++;
      if (api.status === "UNAVAILABLE" || api.status === "BLOCKED") unavailable++;
    }

    return {
      total: this.apis.size,
      supported,
      available,
      free,
      authenticated,
      degraded,
      unavailable,
    };
  }

  // ── IndexedDB Helpers ─────────────────────────────────────────────────────

  private openDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(CATALOG_DB_NAME, CATALOG_DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = (e.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(CATALOG_STORE_NAME)) {
          db.createObjectStore(CATALOG_STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private async writeToIndexedDB(api: PublicApiDefinition): Promise<void> {
    const db = await this.openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CATALOG_STORE_NAME, "readwrite");
      tx.objectStore(CATALOG_STORE_NAME).put(api);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private async readAllFromIndexedDB(): Promise<PublicApiDefinition[]> {
    const db = await this.openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CATALOG_STORE_NAME, "readonly");
      const req = tx.objectStore(CATALOG_STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result as PublicApiDefinition[]);
      req.onerror = () => reject(req.error);
    });
  }
}

export const apiCatalog = new PublicApiCatalog();
