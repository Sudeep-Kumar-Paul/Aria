/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { securityEngine } from "./security";

export interface DeliberationState {
  id: string;
  goal: string;
  assumptions: string[];
  knownFacts: string[];
  unknowns: string[];
  hypotheses: string[];
  constraints: string[];
  candidatePlans: string[];
  selectedPlan?: string;
  observations: string[];
  evidenceIds: string[];
  confidence: number;
  riskAssessment: string;
  outcome?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * Structured Multi-Step Reasoning State Manager.
 * Maintains internal reasoning deliberation state without leaking private chain-of-thought
 * and scrubbed of any secrets.
 */
export class ReasoningStateManager {
  private activeStates = new Map<string, DeliberationState>();

  createState(goal: string): DeliberationState {
    const id = `delib_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanGoal = securityEngine.scrubSecrets(goal);

    const state: DeliberationState = {
      id,
      goal: cleanGoal,
      assumptions: [],
      knownFacts: [],
      unknowns: [],
      hypotheses: [],
      constraints: [],
      candidatePlans: [],
      observations: [],
      evidenceIds: [],
      confidence: 0.5,
      riskAssessment: "normal",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.activeStates.set(id, state);
    return state;
  }

  updateState(id: string, updates: Partial<DeliberationState>): DeliberationState | undefined {
    const current = this.activeStates.get(id);
    if (!current) return undefined;

    const sanitizedUpdates: Partial<DeliberationState> = { ...updates };
    if (sanitizedUpdates.goal) sanitizedUpdates.goal = securityEngine.scrubSecrets(sanitizedUpdates.goal);
    if (sanitizedUpdates.outcome) sanitizedUpdates.outcome = securityEngine.scrubSecrets(sanitizedUpdates.outcome);

    const updated: DeliberationState = {
      ...current,
      ...sanitizedUpdates,
      updatedAt: Date.now(),
    };

    this.activeStates.set(id, updated);
    return updated;
  }

  getState(id: string): DeliberationState | undefined {
    return this.activeStates.get(id);
  }

  getRecentStates(limit = 10): DeliberationState[] {
    return Array.from(this.activeStates.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }
}

export const reasoningStateManager = new ReasoningStateManager();
