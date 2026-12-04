export type TransferDirection = "outbound_payment" | "funding_pull";

export type TransferState =
  | "created"
  | "held_for_review"
  | "submitted"
  | "settled"
  | "returned"
  | "failed"
  | "cancelled";

export type AchEntryKind =
  | "ach_pull_settled"
  | "ach_pull_returned"
  | "ach_out_submitted"
  | "ach_out_returned";

export type TransferEffect =
  | { type: "post_entry"; entryKind: AchEntryKind }
  | { type: "place_hold" }
  | { type: "release_hold" };

export type TransitionStep = {
  from: TransferState;
  to: TransferState;
  inferred: boolean;
};

export type TransitionResult =
  | {
      ok: true;
      outcome: "moved";
      steps: TransitionStep[];
      effects: TransferEffect[];
    }
  | { ok: true; outcome: "unchanged"; steps: []; effects: [] }
  | { ok: true; outcome: "stale"; steps: []; effects: [] }
  | { ok: false; reason: "not_allowed" | "review_not_for_pulls" };

type Edge = {
  from: TransferState;
  to: TransferState;
  outbound: TransferEffect[] | null;
  pull: TransferEffect[] | null;
};

const releaseHold: TransferEffect = { type: "release_hold" };

function post(entryKind: AchEntryKind): TransferEffect {
  return { type: "post_entry", entryKind };
}

const EDGES: readonly Edge[] = [
  { from: "created", to: "held_for_review", outbound: [], pull: null },
  {
    from: "created",
    to: "submitted",
    outbound: [releaseHold, post("ach_out_submitted")],
    pull: [],
  },
  { from: "created", to: "failed", outbound: [releaseHold], pull: [] },
  {
    from: "held_for_review",
    to: "submitted",
    outbound: [releaseHold, post("ach_out_submitted")],
    pull: null,
  },
  {
    from: "held_for_review",
    to: "cancelled",
    outbound: [releaseHold],
    pull: null,
  },
  {
    from: "submitted",
    to: "settled",
    outbound: [],
    pull: [post("ach_pull_settled")],
  },
  {
    from: "submitted",
    to: "returned",
    outbound: [post("ach_out_returned")],
    pull: [],
  },
  {
    from: "settled",
    to: "returned",
    outbound: [post("ach_out_returned")],
    pull: [post("ach_pull_returned")],
  },
];

const TERMINAL_STATES: readonly TransferState[] = [
  "returned",
  "failed",
  "cancelled",
];

export function isTerminal(state: TransferState): boolean {
  return TERMINAL_STATES.includes(state);
}

export function effectsOnCreate(
  direction: TransferDirection,
): TransferEffect[] {
  switch (direction) {
    case "outbound_payment":
      return [{ type: "place_hold" }];
    case "funding_pull":
      return [];
    default: {
      const unreachable: never = direction;
      return unreachable;
    }
  }
}

function edgeEffects(
  edge: Edge,
  direction: TransferDirection,
): TransferEffect[] | null {
  switch (direction) {
    case "outbound_payment":
      return edge.outbound;
    case "funding_pull":
      return edge.pull;
    default: {
      const unreachable: never = direction;
      return unreachable;
    }
  }
}

function shortestPath(
  direction: TransferDirection,
  from: TransferState,
  to: TransferState,
): Edge[] | null {
  const queue: { state: TransferState; path: Edge[] }[] = [
    { state: from, path: [] },
  ];
  const seen = new Set<TransferState>([from]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const edge of EDGES) {
      if (edge.from !== next.state || edgeEffects(edge, direction) === null) {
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

export function transition(
  direction: TransferDirection,
  from: TransferState,
  to: TransferState,
): TransitionResult {
  if (
    direction === "funding_pull" &&
    (from === "held_for_review" || to === "held_for_review")
  ) {
    return { ok: false, reason: "review_not_for_pulls" };
  }
  if (from === to) {
    return { ok: true, outcome: "unchanged", steps: [], effects: [] };
  }
  const path = shortestPath(direction, from, to);
  if (path !== null) {
    return {
      ok: true,
      outcome: "moved",
      steps: path.map((edge, index) => ({
        from: edge.from,
        to: edge.to,
        inferred: index < path.length - 1,
      })),
      effects: path.flatMap((edge) => edgeEffects(edge, direction) ?? []),
    };
  }
  if (shortestPath(direction, to, from) !== null) {
    return { ok: true, outcome: "stale", steps: [], effects: [] };
  }
  return { ok: false, reason: "not_allowed" };
}
