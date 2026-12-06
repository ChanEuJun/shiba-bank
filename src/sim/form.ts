import { z } from "zod";
import { CLOCK_DIRECTIONS, durationSeconds } from "@/core/clock";
import { parseUsd } from "@/core/money";

const businessId = z
  .string()
  .regex(/^[0-9]{1,18}$/, { error: "invalid_business" });

const dollars = z
  .string()
  .trim()
  .max(24, { error: "amount_invalid_format" })
  .transform((value, ctx) => {
    const parsed = parseUsd(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: `amount_${parsed.reason}` });
      return z.NEVER;
    }
    return parsed.cents;
  });

const authorizationToken = z
  .string()
  .min(1, { error: "invalid_authorisation" })
  .max(100, { error: "invalid_authorisation" });

const eventId = z
  .string()
  .min(1, { error: "invalid_event" })
  .max(200, { error: "invalid_event" });

const wholeNumber = z
  .string()
  .regex(/^[0-9]{0,7}$/, { error: "invalid_duration" })
  .transform((value) => Number(value === "" ? "0" : value));

export const createBusinessForm = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1, { error: "invalid_business_details" })
    .max(80, { error: "invalid_business_details" }),
  amount: dollars,
});

export const authoriseForm = z.strictObject({ businessId, amount: dollars });

export const cardFollowUpForm = z.strictObject({
  businessId,
  authorizationToken,
  amount: dollars,
});

export const moveClockForm = z
  .strictObject({
    businessId,
    direction: z.enum(CLOCK_DIRECTIONS, { error: "invalid_direction" }),
    days: wholeNumber,
    hours: wholeNumber,
    minutes: wholeNumber,
  })
  .transform((value, ctx) => {
    const result = durationSeconds(value);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", message: result.reason });
      return z.NEVER;
    }
    return {
      businessId: value.businessId,
      seconds: result.seconds,
      direction: value.direction,
    };
  });

export const resendForm = z.strictObject({ businessId, eventId });

export type FormResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: string };

export function parseForm<S extends z.ZodType>(
  schema: S,
  form: FormData,
): FormResult<z.output<S>> {
  const fields: Record<string, FormDataEntryValue> = {};
  for (const [key, value] of form.entries()) {
    if (!key.startsWith("$ACTION")) {
      fields[key] = value;
    }
  }
  const parsed = schema.safeParse(fields);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }
  return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid" };
}
