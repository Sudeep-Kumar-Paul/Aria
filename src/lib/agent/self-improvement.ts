/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface ImprovementProposal {
  id: string;
  title: string;
  category: "skill_proposal" | "heuristic_update" | "config_optimization" | "memory_correction";
  description: string;
  rationale: string;
  evidence: string[];
  riskClass: "low" | "medium" | "high";
  requiresUserApproval: boolean;
  status: "proposed" | "approved" | "rejected" | "applied" | "reverted";
  createdAt: number;
}

/**
 * Safe Self-Improvement Engine.
 * Manages improvement proposals with strict boundaries preventing unauthorized security modifications.
 */
export class SelfImprovementEngine {
  private proposals: ImprovementProposal[] = [];

  propose(
    title: string,
    category: ImprovementProposal["category"],
    description: string,
    rationale: string,
    evidence: string[] = [],
    riskClass: ImprovementProposal["riskClass"] = "low"
  ): ImprovementProposal {
    const proposal: ImprovementProposal = {
      id: `prop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      category,
      description,
      rationale,
      evidence,
      riskClass,
      requiresUserApproval: riskClass !== "low" || category === "config_optimization",
      status: "proposed",
      createdAt: Date.now(),
    };

    this.proposals.unshift(proposal);
    return proposal;
  }

  approveProposal(id: string): boolean {
    const p = this.proposals.find((prop) => prop.id === id);
    if (!p) return false;
    p.status = "approved";
    return true;
  }

  rejectProposal(id: string): boolean {
    const p = this.proposals.find((prop) => prop.id === id);
    if (!p) return false;
    p.status = "rejected";
    return true;
  }

  getProposals(): ImprovementProposal[] {
    return [...this.proposals];
  }
}

export const selfImprovementEngine = new SelfImprovementEngine();
