/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EpistemicStatus } from "./entities";

/**
 * Standard relationship predicates connecting entities.
 */
export type RelationPredicate =
  | "owns"               // e.g. Person -> Device
  | "works_on"           // e.g. Person -> Project
  | "prefers"            // e.g. Person -> Preference
  | "uses"               // e.g. Person -> Application
  | "contains"           // e.g. Project -> File
  | "depends_on"         // e.g. Task -> Task / Application -> File
  | "blocked_by"         // e.g. Task -> Condition / Permission
  | "located_at"         // e.g. File -> Device / Person -> Location
  | "communicates_with"  // e.g. Device -> Device / Person -> Person
  | "causes"             // e.g. Action -> Event
  | "provides"           // e.g. API -> Capability
  | "requires"           // e.g. API -> Credential
  | "implements"         // e.g. Tool -> Capability
  | "replaced_by"        // e.g. Degraded API -> Alternative API
  | "validated_by"       // e.g. Capability -> Prober / Test
  | "discovered_from";   // e.g. API -> Catalog

/**
 * Explicit directed graph relation edge.
 */
export interface WorldRelation {
  id: string;
  sourceId: string;
  predicate: RelationPredicate;
  targetId: string;
  confidence: number;
  epistemicStatus: EpistemicStatus;
  metadata?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

/**
 * In-memory Relational Graph Index providing bidirectional lookups and graph traversal.
 */
export class RelationshipGraph {
  private relations = new Map<string, WorldRelation>();
  private sourceIndex = new Map<string, Set<string>>(); // sourceId -> relationIds
  private targetIndex = new Map<string, Set<string>>(); // targetId -> relationIds

  add(relation: WorldRelation): void {
    this.relations.set(relation.id, relation);

    if (!this.sourceIndex.has(relation.sourceId)) {
      this.sourceIndex.set(relation.sourceId, new Set());
    }
    this.sourceIndex.get(relation.sourceId)!.add(relation.id);

    if (!this.targetIndex.has(relation.targetId)) {
      this.targetIndex.set(relation.targetId, new Set());
    }
    this.targetIndex.get(relation.targetId)!.add(relation.id);
  }

  remove(id: string): boolean {
    const rel = this.relations.get(id);
    if (!rel) return false;

    this.sourceIndex.get(rel.sourceId)?.delete(id);
    this.targetIndex.get(rel.targetId)?.delete(id);
    this.relations.delete(id);
    return true;
  }

  get(id: string): WorldRelation | undefined {
    return this.relations.get(id);
  }

  getOutgoing(sourceId: string, predicate?: RelationPredicate): WorldRelation[] {
    const relIds = this.sourceIndex.get(sourceId);
    if (!relIds) return [];

    const results: WorldRelation[] = [];
    for (const id of relIds) {
      const rel = this.relations.get(id);
      if (rel && (!predicate || rel.predicate === predicate)) {
        results.push(rel);
      }
    }
    return results;
  }

  getIncoming(targetId: string, predicate?: RelationPredicate): WorldRelation[] {
    const relIds = this.targetIndex.get(targetId);
    if (!relIds) return [];

    const results: WorldRelation[] = [];
    for (const id of relIds) {
      const rel = this.relations.get(id);
      if (rel && (!predicate || rel.predicate === predicate)) {
        results.push(rel);
      }
    }
    return results;
  }

  getAll(): WorldRelation[] {
    return Array.from(this.relations.values());
  }

  clear(): void {
    this.relations.clear();
    this.sourceIndex.clear();
    this.targetIndex.clear();
  }

  /**
   * Traverse transitive dependencies (e.g. Task A depends on B which depends on C).
   */
  getTransitiveClosure(startId: string, predicate: RelationPredicate, maxDepth = 10): string[] {
    const visited = new Set<string>();
    const queue: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }];

    while (queue.length > 0) {
      const { id, depth } = queue.shift()!;
      if (depth >= maxDepth) continue;

      const outgoing = this.getOutgoing(id, predicate);
      for (const rel of outgoing) {
        if (!visited.has(rel.targetId)) {
          visited.add(rel.targetId);
          queue.push({ id: rel.targetId, depth: depth + 1 });
        }
      }
    }

    return Array.from(visited);
  }
}
