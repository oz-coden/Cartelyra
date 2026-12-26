import type { CampusData, NavNode, RouteFilterType, RouteResult } from "../types/campus";
import { RoutePolicy, type RouteObjective, type SearchCost, type Traversal } from "./RoutePolicy.js";
import { RouteBuilder } from "./RouteBuilder.js";

import { MinHeap } from "./MinHeap.js";

interface Label {
  id: string;
  cost: SearchCost;
  order: number;
  previous?: { from: Label; link: Traversal };
  settled: boolean;
}

/** One resumable Dijkstra search over the immutable campus graph. */
class Search {
  private labels = new Map<string, Label>();
  private open: MinHeap<Label>;
  constructor(
    readonly key: string,
    startId: string,
    private compare: (a: SearchCost, b: SearchCost) => number,
    private extend: (cost: SearchCost, link: Traversal) => SearchCost | null,
  ) {
    this.open = new MinHeap((a, b) => (compare(a.cost, b.cost) || a.order - b.order) < 0);
    const first = { id: startId, cost: { stairs: 0, vertical: 0, floorDetours: 0, boundaries: 0, cost: 0 },
      order: 0, settled: false };
    this.labels.set(startId, first);
    this.open.push(first);
  }

  settle(goal: string, adjacency: Map<string, Traversal[]>): Label | undefined {
    while (!this.labels.get(goal)?.settled) {
      const current = this.open.pop();
      if (!current) return;
      // A decrease in cost adds a new entry. Ignore the old one when it reaches the top.
      if (current !== this.labels.get(current.id)) continue;
      current.settled = true;
      // Expand the goal too, so a subsequent query can continue through this vertex.
      for (const link of adjacency.get(current.id)!) {
        const old = this.labels.get(link.targetId);
        if (old?.settled) continue;
        const cost = this.extend(current.cost, link);
        if (!cost || (old && this.compare(cost, old.cost) >= 0)) continue;
        const next = { id: link.targetId, cost, order: old?.order ?? this.labels.size,
          previous: { from: current, link }, settled: false };
        this.labels.set(next.id, next);
        this.open.push(next);
      }
    }
    return this.labels.get(goal);
  }
}

export class RoutePlanner {
  private search?: Search;
  private nodes = new Map<string, NavNode>();
  private adjacency = new Map<string, Traversal[]>();
  private policy: RoutePolicy;
  private builder: RouteBuilder;
  constructor(data: CampusData) {
    this.policy = new RoutePolicy(data);
    this.builder = new RouteBuilder(data);
    for (const node of data.navigation.nodes) {
      if (this.nodes.has(node.id)) throw new Error(`Duplicate navigation node: ${node.id}`);
      this.nodes.set(node.id, node); this.adjacency.set(node.id, []);
    }
    for (const edge of data.navigation.edges) {
      const a = this.nodes.get(edge.from), b = this.nodes.get(edge.to);
      if (!a || !b) throw new Error(`Unknown edge endpoint: ${edge.from} -> ${edge.to}`);
      const link = this.policy.traversal(edge, a, b);
      if (edge.blocked) continue;
      this.adjacency.get(a.id)!.push(link);
      if (edge.bidirectional !== false) this.adjacency.get(b.id)!.push({ ...link, targetId: a.id, reversed: true });
    }
  }
  public getNode(id: string) { return this.nodes.get(id); }
  public getAllNodes() { return [...this.nodes.values()]; }
  public findPath(startId: string, goalId: string, filter: RouteFilterType = "shortest", allowInferred = true, objective: RouteObjective = "standard"): RouteResult | null {
    const start = this.nodes.get(startId), goal = this.nodes.get(goalId);
    if (!start || !goal) return null;
    const key = this.policy.searchKey(start, goal, filter, allowInferred, objective);
    if (this.search?.key !== key) {
      const detours = this.policy.floorDetourCounter(start, goal);
      this.search = new Search(key, startId, this.policy.comparator(start, goal, objective), (cost, link) => {
        if (!this.policy.permitted(link.edge, filter, allowInferred)) return null;
        return {
          stairs: cost.stairs + Number(link.edge.type === "stairs"),
          vertical: cost.vertical + link.floorChanges + link.unmeasuredVertical,
          floorDetours: cost.floorDetours + detours(link),
          boundaries: cost.boundaries + link.boundaryChanges,
          cost: cost.cost + this.policy.cost(link, filter, start, goal),
        };
      });
    }
    const result = this.search.settle(goalId, this.adjacency);
    if (!result) return null;
    const path = [goal], links: Traversal[] = [];
    for (let label = result; label.previous; label = label.previous.from) {
      links.push(label.previous.link);
      path.push(this.nodes.get(label.previous.from.id)!);
    }
    return this.builder.build(path.reverse(), links.reverse(), result.cost.cost);
  }
}
