/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// ─── Public API Status & Classification ─────────────────────────────────────

export type ApiStatus =
  | "SUPPORTED"
  | "SUPPORTED_WITH_CREDENTIALS"
  | "BROWSER_ONLY"
  | "AUTH_REQUIRED"
  | "UNSUPPORTED"
  | "UNAVAILABLE"
  | "BLOCKED";

export type ApiAuthType =
  | "none"
  | "apiKey"
  | "bearer"
  | "oauth"
  | "basic"
  | "unknown";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";

export type RiskLevel = "read" | "low" | "medium" | "high" | "critical";

export type AutonomyLevelRequired = "L0" | "L1" | "L2" | "L3" | "L4";

// ─── Endpoints & Parameters ─────────────────────────────────────────────────

export interface ApiParameter {
  name: string;
  type: "string" | "number" | "boolean" | "array" | "object";
  location: "query" | "path" | "header" | "body";
  required: boolean;
  description?: string;
  defaultValue?: unknown;
  example?: unknown;
}

export interface ApiEndpoint {
  path: string;
  method: HttpMethod;
  description?: string;
  parameters: ApiParameter[];
  responseType?: "json" | "text" | "xml" | "binary";
  produces?: string[];
  safeReadOnly?: boolean;
}

export interface RateLimitInfo {
  requestsPerMinute?: number;
  requestsPerHour?: number;
  requestsPerDay?: number;
  currentUsage?: number;
  resetTimeMs?: number;
}

// ─── Public API Definition ──────────────────────────────────────────────────

export interface PublicApiDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  url: string;
  documentationUrl?: string;

  auth: {
    type: ApiAuthType;
    required: boolean;
    headerName?: string;
    paramName?: string;
    description?: string;
  };

  https: boolean;
  cors: boolean | "unknown";

  status: ApiStatus;

  parameters?: ApiParameter[];
  endpoints?: ApiEndpoint[];

  rateLimit?: RateLimitInfo;

  lastChecked?: number;
  lastSuccessfulCall?: number;

  reliability?: number; // 0.0 to 1.0
  latencyMs?: number;

  capabilities: string[]; // e.g. ["weather.lookup", "temperature.current"]
  tags?: string[];
  version?: string;
}

// ─── Dynamic Capability Ontology ────────────────────────────────────────────

export interface CapabilityInput {
  name: string;
  type: "string" | "number" | "boolean" | "array" | "object";
  required: boolean;
  description: string;
}

export interface CapabilityOutput {
  name: string;
  type: "string" | "number" | "boolean" | "array" | "object";
  description: string;
}

export interface Capability {
  id: string;
  name: string;
  description: string;

  inputs: CapabilityInput[];
  outputs: CapabilityOutput[];

  prerequisites: string[];

  riskLevel: RiskLevel;
  autonomyLevelRequired: AutonomyLevelRequired;

  providers: string[]; // List of API IDs that can provide this capability

  reliability: number; // 0.0 to 1.0
  averageLatencyMs?: number;
  tags?: string[];
}

// ─── Operational Execution & Evaluation Types ───────────────────────────────

export interface ApiExecutionOptions {
  method?: HttpMethod;
  endpointPath?: string;
  params?: Record<string, unknown>;
  headers?: Record<string, string>;
  timeoutMs?: number;
  allowCache?: boolean;
  forceRefresh?: boolean;
  correlationId?: string;
}

export interface ApiExecutionResult {
  success: boolean;
  apiId: string;
  capability?: string;
  data?: unknown;
  rawText?: string;
  error?: string;
  statusCode?: number;
  latencyMs: number;
  fromCache?: boolean;
  freshness: "fresh" | "stale" | "expired" | "unknown";
  timestamp: number;
}

export interface ApiEvaluationScore {
  apiId: string;
  score: number; // Composite 0..1
  relevance: number;
  reliability: number;
  availability: number;
  security: number;
  freshness: number;
  latencyScore: number;
  costScore: number;
  authConvenience: number;
  rationale: string;
}

export interface ApiHealthReport {
  apiId: string;
  status: ApiStatus;
  isHealthy: boolean;
  lastChecked: number;
  latencyMs: number;
  httpStatus?: number;
  consecutiveFailures: number;
  error?: string;
}

export interface ApiProbeResult {
  apiId: string;
  success: boolean;
  endpointTested: string;
  statusCode: number;
  latencyMs: number;
  responseType: string;
  sampleDataPreview?: string;
  detectedPromptInjection: boolean;
  error?: string;
}

export interface ApiVerificationResult {
  isValid: boolean;
  sanitizedData: unknown;
  isContradictionDetected: boolean;
  contradictionDetails?: string;
  securityViolations: string[];
  freshness: "fresh" | "stale" | "expired" | "unknown";
}
