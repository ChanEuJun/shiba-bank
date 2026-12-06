import { z } from "zod";
import { CLOCK_DIRECTIONS, durationSeconds } from "@/core/clock";
import { MAX_AMOUNT } from "@/core/money";
import type { SimFailure } from "@/db/sim";

const amount = z
  .number()
  .int()
  .positive()
  .max(Number(MAX_AMOUNT))
  .transform((value) => BigInt(value));
const currency = z.literal("USD").optional();
const authorizationToken = z.string().min(1).max(100);
const businessId = z.string().regex(/^[0-9]{1,18}$/);
const days = z.number().int().min(0).max(3650).default(0);

export const createBusinessBody = z.strictObject({
  name: z.string().trim().min(1).max(80),
  amount,
  currency,
});

export const authoriseBody = z.strictObject({ amount, currency });

export const cardFollowUpBody = z.strictObject({
  authorizationToken,
  amount,
  currency,
});

export const moveClockBody = z
  .strictObject({
    direction: z.enum(CLOCK_DIRECTIONS).default("forward"),
    days,
    hours: z.number().int().min(0).max(87_600).default(0),
    minutes: z.number().int().min(0).max(5_256_000).default(0),
  })
  .transform((value, ctx) => {
    const result = durationSeconds(value);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", message: result.reason });
      return z.NEVER;
    }
    return { seconds: result.seconds, direction: value.direction };
  });

export const resendBody = z.strictObject({
  eventId: z.string().min(1).max(200),
});

const STATUS: Record<SimFailure, number> = {
  business_not_found: 404,
  authorisation_not_found: 404,
  event_not_found: 404,
  not_a_test_business: 409,
  dropped_payload_missing: 404,
  before_real_time: 409,
};

export function invalid(): Response {
  return Response.json({ error: "invalid_request" }, { status: 400 });
}

export function respond(
  result: { ok: true } | { ok: false; reason: SimFailure },
): Response {
  if (result.ok) {
    return Response.json(result, { status: 200 });
  }
  return Response.json(
    { error: result.reason },
    { status: STATUS[result.reason] },
  );
}

export async function readBody<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<{ ok: true; data: z.output<S> } | { ok: false }> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return { ok: false };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false };
}

export async function runForBusiness<S extends z.ZodType>(
  request: Request,
  params: Promise<{ businessId: string }>,
  schema: S,
  run: (
    businessId: string,
    body: z.output<S>,
  ) => Promise<{ ok: true } | { ok: false; reason: SimFailure }>,
): Promise<Response> {
  const id = businessId.safeParse((await params).businessId);
  const body = await readBody(request, schema);
  if (!id.success || !body.ok) {
    return invalid();
  }
  return respond(await run(id.data, body.data));
}

export async function readForBusiness(
  params: Promise<{ businessId: string }>,
  run: (
    businessId: string,
  ) => Promise<{ ok: true } | { ok: false; reason: SimFailure }>,
): Promise<Response> {
  const id = businessId.safeParse((await params).businessId);
  if (!id.success) {
    return invalid();
  }
  return respond(await run(id.data));
}
