/** The state graph: surfaces and the actions that connect them (PRD 6, 9.6). */

import type { Action, Surface } from "@gremlin/core";

export interface GraphEdge {
  from: string; // surface id
  actionId: string;
  actionLabel: string;
  to: string; // surface id
  stepId: string;
  /** The full action, kept so the path can be replayed */
  action?: Action;
  /** Set when a replay along this edge landed somewhere else */
  stale?: boolean;
}

export interface SurfaceNode {
  id: string;
  fingerprint: string;
  depth: number;
  label?: string;
  visitCount: number;
  url: string;
  summary: string;
  /** Labels of the actions enumerated on this screen, tried or not (for the mission map) */
  controls?: string[];
}

export interface GraphData {
  nodes: SurfaceNode[];
  edges: GraphEdge[];
}

export class StateGraph {
  private nodes = new Map<string, SurfaceNode>();
  private edges: GraphEdge[] = [];
  private outEdges = new Map<string, GraphEdge[]>();

  addNode(surface: Surface, depth: number, url: string): SurfaceNode {
    const existing = this.nodes.get(surface.id);
    if (existing) {
      existing.visitCount++;
      return existing;
    }
    const node: SurfaceNode = {
      id: surface.id,
      fingerprint: surface.fingerprint,
      depth,
      label: surface.label,
      visitCount: 1,
      url,
      summary: surface.summary.slice(0, 200),
    };
    this.nodes.set(surface.id, node);
    return node;
  }

  addEdge(edge: GraphEdge): void {
    this.edges.push(edge);
    const list = this.outEdges.get(edge.from) ?? [];
    list.push(edge);
    this.outEdges.set(edge.from, list);
  }

  node(id: string): SurfaceNode | undefined {
    return this.nodes.get(id);
  }

  nodesList(): SurfaceNode[] {
    return [...this.nodes.values()];
  }

  edgesFrom(id: string): GraphEdge[] {
    return this.outEdges.get(id) ?? [];
  }

  hasEdge(from: string, actionId: string): boolean {
    return this.edgesFrom(from).some((e) => e.actionId === actionId);
  }

  /** Shortest action sequence from the start surface to a target surface (BFS). */
  pathTo(targetId: string, startId = "s1"): GraphEdge[] | null {
    if (startId === targetId) return [];
    const queue: string[] = [startId];
    const prev = new Map<string, GraphEdge>();
    const visited = new Set([startId]);
    while (queue.length) {
      const current = queue.shift()!;
      for (const edge of this.edgesFrom(current)) {
        if (visited.has(edge.to)) continue;
        visited.add(edge.to);
        prev.set(edge.to, edge);
        if (edge.to === targetId) {
          const path: GraphEdge[] = [];
          let cursor = targetId;
          while (cursor !== startId) {
            const e = prev.get(cursor);
            if (!e) return null;
            path.unshift(e);
            cursor = e.from;
          }
          return path;
        }
        queue.push(edge.to);
      }
    }
    return null;
  }

  data(): GraphData {
    return { nodes: this.nodesList(), edges: this.edges };
  }
}
