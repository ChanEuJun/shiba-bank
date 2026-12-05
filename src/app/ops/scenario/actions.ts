"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/auth/session";
import { parseUsd } from "@/core/money";
import { armFault } from "@/db/faults";
import {
  advanceClock,
  authorise,
  clear,
  createFundedBusiness,
  resend,
  reverse,
  type SimStepResult,
} from "@/db/sim";
import {
  advanceClockForm,
  authoriseForm,
  cardFollowUpForm,
  createBusinessForm,
  parseForm,
  resendForm,
} from "@/sim/form";

const BUSINESS_ID = /^[0-9]{1,18}$/;

function rawBusiness(form: FormData): string | null {
  const id = form.get("businessId");
  return typeof id === "string" && BUSINESS_ID.test(id) ? id : null;
}

function back(businessId: string | null, query: Record<string, string>): never {
  const target =
    businessId === null ? "/ops/scenario" : `/ops/scenario/${businessId}`;
  redirect(`${target}?${new URLSearchParams(query)}`);
}

function finish(
  businessId: string,
  step: string,
  result: SimStepResult | { ok: true } | { ok: false; reason: string },
): never {
  if (!result.ok) {
    return back(businessId, { step, error: result.reason });
  }
  return back(businessId, {
    step,
    outcome: "outcome" in result ? result.outcome : "done",
  });
}

export async function createBusinessAction(form: FormData): Promise<void> {
  await requireRole("ops");
  const input = parseForm(createBusinessForm, form);
  if (!input.ok) {
    return back(null, { error: input.reason });
  }
  const created = await createFundedBusiness({
    name: input.data.name,
    amount: input.data.amount,
  });
  if (!created.ok) {
    return back(null, { error: created.reason });
  }
  return back(created.businessId, { step: "create", outcome: created.outcome });
}

export async function authoriseAction(form: FormData): Promise<void> {
  await requireRole("ops");
  const input = parseForm(authoriseForm, form);
  if (!input.ok) {
    return back(rawBusiness(form), { step: "authorise", error: input.reason });
  }
  finish(
    input.data.businessId,
    "authorise",
    await authorise({
      businessId: input.data.businessId,
      amount: input.data.amount,
    }),
  );
}

export async function clearingAction(form: FormData): Promise<void> {
  await requireRole("ops");
  const input = parseForm(cardFollowUpForm, form);
  if (!input.ok) {
    return back(rawBusiness(form), { step: "clearing", error: input.reason });
  }
  finish(input.data.businessId, "clearing", await clear(input.data));
}

export async function reversalAction(form: FormData): Promise<void> {
  await requireRole("ops");
  const input = parseForm(cardFollowUpForm, form);
  if (!input.ok) {
    return back(rawBusiness(form), { step: "reversal", error: input.reason });
  }
  finish(input.data.businessId, "reversal", await reverse(input.data));
}

export async function advanceClockAction(form: FormData): Promise<void> {
  await requireRole("ops");
  const input = parseForm(advanceClockForm, form);
  if (!input.ok) {
    return back(rawBusiness(form), { step: "advance", error: input.reason });
  }
  finish(input.data.businessId, "advance", await advanceClock(input.data));
}

export async function resendAction(form: FormData): Promise<void> {
  await requireRole("ops");
  const input = parseForm(resendForm, form);
  if (!input.ok) {
    return back(rawBusiness(form), { step: "resend", error: input.reason });
  }
  finish(input.data.businessId, "resend", await resend(input.data));
}

export async function armDropAction(form: FormData): Promise<void> {
  const session = await requireRole("ops");
  const businessId = rawBusiness(form);
  if (businessId === null) {
    return back(null, { step: "fault", error: "business_required" });
  }
  const armed = await armFault({
    businessId,
    kind: "drop_next_webhook",
    actorUserId: session.userId,
  });
  if (!armed.ok) {
    return back(businessId, { step: "fault", error: armed.reason });
  }
  return back(businessId, { step: "fault", outcome: "drop_armed" });
}

export async function armSkewAction(form: FormData): Promise<void> {
  const session = await requireRole("ops");
  const businessId = rawBusiness(form);
  if (businessId === null) {
    return back(null, { step: "fault", error: "business_required" });
  }
  const dollars = form.get("skewDollars");
  const parsed =
    typeof dollars === "string" ? parseUsd(dollars) : { ok: false as const };
  if (!parsed.ok) {
    return back(businessId, { step: "fault", error: "invalid_params" });
  }
  const skewCents = parsed.cents.toString();
  const armed = await armFault({
    businessId,
    kind: "skew_next_amount",
    params: { skewCents },
    actorUserId: session.userId,
  });
  if (!armed.ok) {
    return back(businessId, { step: "fault", error: armed.reason });
  }
  return back(businessId, { step: "fault", outcome: "skew_armed" });
}
