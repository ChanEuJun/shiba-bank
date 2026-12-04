export type Edge<S extends string, E> = {
  from: S;
  to: S;
  effects: readonly E[];
};

export type Step<S extends string> = {
  from: S;
  to: S;
  inferred: boolean;
};

export type GraphTransition<S extends string, E> =
  | { ok: true; outcome: "moved"; steps: Step<S>[]; effects: E[] }
  | { ok: true; outcome: "unchanged" | "stale"; steps: []; effects: [] }
  | { ok: false; reason: "not_allowed" };

function shortestPath<S extends string, E>(
  edges: readonly Edge<S, E>[],
  from: S,
  to: S,
): Edge<S, E>[] | null {
  const queue: { state: S; path: Edge<S, E>[] }[] = [{ state: from, path: [] }];
  const seen = new Set<S>([from]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const edge of edges) {
      if (edge.from !== next.state) {
        continue;
      }
      const path = [...next.path, edge];
      if (edge.to === to) {
        return path;
      }
      if (!seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push({ state: edge.to, path });
      }
    }
  }
  return null;
}

export function transition<S extends string, E>(
  edges: readonly Edge<S, E>[],
  from: S,
  to: S,
): GraphTransition<S, E> {
  const direct = edges.find((edge) => edge.from === from && edge.to === to);
  if (direct !== undefined) {
    return {
      ok: true,
      outcome: "moved",
      steps: [{ from, to, inferred: false }],
      effects: [...direct.effects],
    };
  }
  if (from === to) {
    return { ok: true, outcome: "unchanged", steps: [], effects: [] };
  }
  const path = shortestPath(edges, from, to);
  if (path !== null) {
    return {
      ok: true,
      outcome: "moved",
      steps: path.map((edge, index) => ({
        from: edge.from,
        to: edge.to,
        inferred: index < path.length - 1,
      })),
      effects: path.flatMap((edge) => edge.effects),
    };
  }
  if (shortestPath(edges, to, from) !== null) {
    return { ok: true, outcome: "stale", steps: [], effects: [] };
  }
  return { ok: false, reason: "not_allowed" };
}
