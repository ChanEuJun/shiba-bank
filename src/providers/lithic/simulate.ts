import { lithicRequest } from "./client";

export type SimulateResult =
  | { ok: true; token: string; body: unknown }
  | {
      ok: false;
      reason: "missing_key" | "http_error" | "malformed";
      status?: number;
      body?: unknown;
    };

function tokenOf(body: unknown): string | null {
  if (
    typeof body === "object" &&
    body !== null &&
    "token" in body &&
    typeof body.token === "string" &&
    body.token.length > 0
  ) {
    return body.token;
  }
  return null;
}

function wrap(
  result: Awaited<ReturnType<typeof lithicRequest>>,
): SimulateResult {
  if (!result.ok) {
    return {
      ok: false,
      reason: result.reason,
      status: result.status,
      body: result.body,
    };
  }
  const token = tokenOf(result.body);
  if (token === null) {
    return { ok: false, reason: "malformed", body: result.body };
  }
  return { ok: true, token, body: result.body };
}

export async function simulateAuthorize(input: {
  amountCents: number;
  descriptor: string;
  pan: string;
}): Promise<SimulateResult> {
  return wrap(
    await lithicRequest("POST", "/v1/simulate/authorize", {
      amount: input.amountCents,
      descriptor: input.descriptor,
      pan: input.pan,
    }),
  );
}

export async function simulateClearing(input: {
  token: string;
  amountCents: number;
}): Promise<SimulateResult> {
  const result = await lithicRequest("POST", "/v1/simulate/clearing", {
    token: input.token,
    amount: input.amountCents,
  });
  if (!result.ok) {
    return {
      ok: false,
      reason: result.reason,
      status: result.status,
      body: result.body,
    };
  }
  return { ok: true, token: input.token, body: result.body };
}

export async function simulateReturn(input: {
  amountCents: number;
  descriptor: string;
  pan: string;
}): Promise<SimulateResult> {
  return wrap(
    await lithicRequest("POST", "/v1/simulate/return", {
      amount: input.amountCents,
      descriptor: input.descriptor,
      pan: input.pan,
    }),
  );
}

export async function simulateVoid(input: {
  token: string;
  amountCents: number;
}): Promise<SimulateResult> {
  const result = await lithicRequest("POST", "/v1/simulate/void", {
    token: input.token,
    amount: input.amountCents,
  });
  if (!result.ok) {
    return {
      ok: false,
      reason: result.reason,
      status: result.status,
      body: result.body,
    };
  }
  return { ok: true, token: input.token, body: result.body };
}

export async function resendLithicEvent(input: {
  eventToken: string;
  subscriptionToken: string;
}): Promise<SimulateResult> {
  const result = await lithicRequest(
    "POST",
    `/v1/events/${input.eventToken}/event_subscriptions/${input.subscriptionToken}/resend`,
  );
  if (!result.ok) {
    return {
      ok: false,
      reason: result.reason,
      status: result.status,
      body: result.body,
    };
  }
  return { ok: true, token: input.eventToken, body: result.body };
}
