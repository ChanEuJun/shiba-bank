import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Edge, transition } from "@/core/state-graph";

type S = "a" | "b" | "c" | "d" | "e";
const STATES: S[] = ["a", "b", "c", "d", "e"];

const edges: Edge<S, string>[] = [
  { from: "a", to: "b", effects: ["ab"] },
  { from: "b", to: "c", effects: ["bc1", "bc2"] },
  { from: "a", to: "c", effects: ["ac"] },
  { from: "c", to: "c", effects: ["cc"] },
  { from: "c", to: "d", effects: ["cd"] },
];

function distance(graph: Edge<S, string>[], from: S, to: S): number | null {
  const dist = new Map<S, number>([[from, 0]]);
  const queue: S[] = [from];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const base = dist.get(next) ?? 0;
    for (const edge of graph) {
      if (edge.from === next && !dist.has(edge.to)) {
        dist.set(edge.to, base + 1);
        queue.push(edge.to);
      }
    }
  }
  return dist.get(to) ?? null;
}

describe("state graph", () => {
  it("moves along a direct edge with one real step", () => {
    expect(transition(edges, "a", "b")).toEqual({
      ok: true,
      outcome: "moved",
      steps: [{ from: "a", to: "b", inferred: false }],
      effects: ["ab"],
    });
  });

  it("prefers the direct edge over a longer path", () => {
    const result = transition(edges, "a", "c");
    expect(result).toMatchObject({ outcome: "moved", effects: ["ac"] });
  });

  it("treats a self-edge as a real move", () => {
    expect(transition(edges, "c", "c")).toEqual({
      ok: true,
      outcome: "moved",
      steps: [{ from: "c", to: "c", inferred: false }],
      effects: ["cc"],
    });
  });

  it("is unchanged for the same state without a self-edge", () => {
    expect(transition(edges, "a", "a")).toEqual({
      ok: true,
      outcome: "unchanged",
      steps: [],
      effects: [],
    });
  });

  it("catches up along the shortest path with inferred steps", () => {
    expect(transition(edges, "b", "d")).toEqual({
      ok: true,
      outcome: "moved",
      steps: [
        { from: "b", to: "c", inferred: true },
        { from: "c", to: "d", inferred: false },
      ],
      effects: ["bc1", "bc2", "cd"],
    });
  });

  it("skips self-edges when walking a catch-up path", () => {
    const result = transition(edges, "a", "d");
    expect(result).toMatchObject({
      outcome: "moved",
      effects: ["ac", "cd"],
    });
  });

  it("is stale when the current state is reachable from the target", () => {
    expect(transition(edges, "d", "a")).toEqual({
      ok: true,
      outcome: "stale",
      steps: [],
      effects: [],
    });
  });

  it("is not allowed when neither direction is reachable", () => {
    expect(transition(edges, "a", "e")).toEqual({
      ok: false,
      reason: "not_allowed",
    });
  });

  it("chooses the shorter path even when a longer one is listed first", () => {
    const longFirst: Edge<S, string>[] = [
      { from: "a", to: "b", effects: ["long1"] },
      { from: "b", to: "c", effects: ["long2"] },
      { from: "c", to: "d", effects: ["long3"] },
      { from: "a", to: "e", effects: ["short1"] },
      { from: "e", to: "d", effects: ["short2"] },
    ];
    expect(transition(longFirst, "a", "d")).toMatchObject({
      outcome: "moved",
      effects: ["short1", "short2"],
    });
  });

  it("breaks ties by edge order", () => {
    const tied: Edge<S, string>[] = [
      { from: "a", to: "b", effects: ["first"] },
      { from: "a", to: "c", effects: ["second"] },
      { from: "b", to: "d", effects: [] },
      { from: "c", to: "d", effects: [] },
    ];
    expect(transition(tied, "a", "d")).toMatchObject({
      effects: ["first"],
    });
  });

  it("holds its invariants for any graph and any pair of states", () => {
    const stateArb = fc.constantFrom(...STATES);
    const edgeArb = fc.record({
      from: stateArb,
      to: stateArb,
      effects: fc.array(fc.string(), { maxLength: 2 }),
    });
    fc.assert(
      fc.property(
        fc.array(edgeArb, { maxLength: 12 }),
        stateArb,
        stateArb,
        (graph, from, to) => {
          const result = transition(graph, from, to);
          if (!result.ok) {
            return;
          }
          if (result.outcome !== "moved") {
            expect(result.steps).toEqual([]);
            expect(result.effects).toEqual([]);
            return;
          }
          expect(result.steps.length).toBeGreaterThan(0);
          const direct = graph.some((e) => e.from === from && e.to === to);
          if (!direct) {
            expect(result.steps.length).toBe(distance(graph, from, to));
          }
          result.steps.forEach((step, index) => {
            expect(step.inferred).toBe(index < result.steps.length - 1);
            expect(
              graph.some((e) => e.from === step.from && e.to === step.to),
            ).toBe(true);
            const previous = result.steps[index - 1];
            if (previous !== undefined) {
              expect(previous.to).toBe(step.from);
            }
          });
          expect(result.steps[0]?.from).toBe(from);
          expect(result.steps[result.steps.length - 1]?.to).toBe(to);
        },
      ),
    );
  });
});
