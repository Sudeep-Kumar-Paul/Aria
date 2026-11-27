/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Entity categories in the ARIA World Model.
 */
export type EntityCategory =
  | "person"
  | "device"
  | "application"
  | "file"
  | "project"
  | "location"
  | "task"
  | "goal"
  | "event"
  | "environment"
  | "capability"
  | "provider"
  | "api"
  | "endpoint"
  | "credential"
  | "skill"
  | "tool";

/**
 * Epistemic confidence status for any entity or statement.
 */
export type EpistemicStatus =
  | "FACT"        // Directly observed or verified
  | "INFERENCE"   // Logically deduced from known facts
  | "ASSUMPTION"  // Pragmatic working default
  | "HYPOTHESIS"  // Candidate explanation under evaluation
  | "UNKNOWN";    // Explicitly recognized as missing knowledge

/**
 * Base World Model Entity representing physical, digital, or conceptual things.
 */
export interface WorldEntity {
  id: string;
  name: string;
  category: EntityCategory;
  epistemicStatus: EpistemicStatus;
  confidence: number; // 0.0 to 1.0
  source: string; // Provenance: "user", "os", "filesystem", "inference", etc.
  attributes: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  expiresAt?: number; // Optional TTL for transient entities
}

// ── Specific Entity Interfaces ──────────────────────────────────────────────

export interface PersonEntity extends WorldEntity {
  category: "person";
  attributes: {
    preferredName?: string;
    language?: string;
    gender?: "male" | "female";
    email?: string;
    phone?: string;
    isPrimaryUser?: boolean;
    role?: string;
  };
}

export interface DeviceEntity extends WorldEntity {
  category: "device";
  attributes: {
    platform: "windows" | "android" | "web" | "other";
    hostname?: string;
    ipAddress?: string;
    isCurrentDevice?: boolean;
    isOnline?: boolean;
    batteryLevel?: number;
    screenResolution?: string;
  };
}

export interface ApplicationEntity extends WorldEntity {
  category: "application";
  attributes: {
    processName: string;
    executablePath?: string;
    windowTitle?: string;
    isRunning?: boolean;
    isFocused?: boolean;
    category?: "editor" | "browser" | "communication" | "media" | "utility" | "system";
  };
}

export interface FileEntity extends WorldEntity {
  category: "file";
  attributes: {
    path: string;
    filename: string;
    extension?: string;
    sizeBytes?: number;
    mimeType?: string;
    isCode?: boolean;
    riskLevel?: "public" | "normal" | "private" | "sensitive" | "critical";
  };
}

export interface ProjectEntity extends WorldEntity {
  category: "project";
  attributes: {
    rootPath?: string;
    description?: string;
    activeTechnologies?: string[];
    primaryGoal?: string;
    deadline?: string;
  };
}

export interface EnvironmentEntity extends WorldEntity {
  category: "environment";
  attributes: {
    activeWindowApp?: string;
    activeWindowTitle?: string;
    userActivityState?: "active" | "focused" | "busy" | "idle" | "away";
    networkStatus?: "online" | "offline" | "limited";
    ambientAudioEnergy?: number;
  };
}
