/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type Hypothesis, bayesianUpdate } from "../world-model/hypotheses";

function hypId(): string {
  return `hyp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Abductive Hypothesis Engine.
 * Generates structured explanations when an anomalous observation or failure occurs.
 */
export class HypothesisEngine {
  private activeHypotheses = new Map<string, Hypothesis>();

  /**
   * Formulate candidate explanatory hypotheses for a failure or unexpected observation.
   */
  generateHypothesesForFailure(
    domain: "app_launch" | "file_access" | "command_exec" | "network_call" | "general",
    contextDescription: string
  ): Hypothesis[] {
    const list: Hypothesis[] = [];

    if (domain === "app_launch") {
      list.push(
        this.createHypothesis(
          "Application executable is not installed or not in PATH",
          contextDescription,
          0.35,
          [{
            testTool: "findFiles",
            testArgs: { query: contextDescription },
            expectedIfTrue: "File not found",
            expectedIfFalse: "Executable located",
            informationGainScore: 0.8,
          }]
        ),
        this.createHypothesis(
          "Application crashed during startup",
          contextDescription,
          0.25,
          [{
            testTool: "executeShellCommand",
            testArgs: { command: `tasklist /FI "IMAGENAME eq ${contextDescription}*"` },
            expectedIfTrue: "Process absent or exit code non-zero",
            expectedIfFalse: "Process active",
            informationGainScore: 0.75,
          }]
        ),
        this.createHypothesis(
          "Process or resource is locked by another instance",
          contextDescription,
          0.20,
          [{
            testTool: "executeShellCommand",
            testArgs: { command: "netstat -ano" },
            expectedIfTrue: "Port or mutex collision",
            expectedIfFalse: "Ports free",
            informationGainScore: 0.6,
          }]
        ),
        this.createHypothesis(
          "Insufficient permissions or administrator elevation required",
          contextDescription,
          0.20,
          [{
            testTool: "executeShellCommand",
            testArgs: { command: "whoami /groups" },
            expectedIfTrue: "Lacks administrative privilege",
            expectedIfFalse: "Admin token present",
            informationGainScore: 0.5,
          }]
        )
      );
    } else if (domain === "file_access") {
      list.push(
        this.createHypothesis(
          "File does not exist at specified path",
          contextDescription,
          0.50,
          [{
            testTool: "findFiles",
            testArgs: { query: contextDescription },
            expectedIfTrue: "0 results",
            expectedIfFalse: "Found match elsewhere",
            informationGainScore: 0.85,
          }]
        ),
        this.createHypothesis(
          "File is currently open and locked by another application",
          contextDescription,
          0.30,
          [{
            testTool: "executeShellCommand",
            testArgs: { command: `handle.exe ${contextDescription}` },
            expectedIfTrue: "Locking PID reported",
            expectedIfFalse: "No lock found",
            informationGainScore: 0.7,
          }]
        ),
        this.createHypothesis(
          "Permission denied on parent directory",
          contextDescription,
          0.20,
          [{
            testTool: "readLocalFile",
            testArgs: { filename: contextDescription },
            expectedIfTrue: "EACCES or Permission Denied",
            expectedIfFalse: "Read successful",
            informationGainScore: 0.6,
          }]
        )
      );
    } else {
      list.push(
        this.createHypothesis(
          "Transient system or network timing glitch",
          contextDescription,
          0.60,
          []
        ),
        this.createHypothesis(
          "Permanent resource unavailable or invalid arguments",
          contextDescription,
          0.40,
          []
        )
      );
    }

    for (const h of list) {
      this.activeHypotheses.set(h.id, h);
    }

    return list;
  }

  updateWithEvidence(
    hypothesisIds: string[],
    likelihoods: Map<string, number>
  ): Hypothesis[] {
    const subset = hypothesisIds
      .map((id) => this.activeHypotheses.get(id))
      .filter((h): h is Hypothesis => h !== undefined);

    const updated = bayesianUpdate(subset, likelihoods);
    for (const h of updated) {
      this.activeHypotheses.set(h.id, h);
    }
    return updated;
  }

  private createHypothesis(
    description: string,
    context: string,
    prior: number,
    tests: Hypothesis["candidateTests"]
  ): Hypothesis {
    return {
      id: hypId(),
      description,
      context,
      priorProbability: prior,
      posteriorProbability: prior,
      supportingEvidenceIds: [],
      refutingEvidenceIds: [],
      candidateTests: tests,
      status: "active",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  }

  getActiveHypotheses(): Hypothesis[] {
    return Array.from(this.activeHypotheses.values()).filter((h) => h.status === "active");
  }
}

export const hypothesisEngine = new HypothesisEngine();
