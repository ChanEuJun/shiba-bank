import { requireRoleForRequest } from "@/auth/session";
import { amountCentsFromForm, parseSendPayment } from "@/core/send-payment";
import { sendPayment } from "@/db/send-payment";
import { env } from "@/env";
import {
  applyOutboundSubmittedLocal,
  createOutboundCredit,
  submitOutboundCredit,
} from "@/providers/increase/outbound";

function formString(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

function redirectTo(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location },
  });
}

function isFormRequest(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";
  return (
    type.includes("application/x-www-form-urlencoded") ||
    type.includes("multipart/form-data")
  );
}

export async function POST(request: Request) {
  const access = requireRoleForRequest(request, "owner");
  if (!access.ok) return access.response;

  const asForm = isFormRequest(request);
  let amountCents: unknown;
  let payeeName: unknown;
  let routingNumber: unknown;
  let accountNumber: unknown;
  let idempotencyKey = request.headers.get("Idempotency-Key")?.trim() ?? "";

  if (asForm) {
    const form = await request.formData();
    amountCents = amountCentsFromForm({
      dollars: formString(form, "amount"),
      cents: formString(form, "amount_cents"),
    });
    payeeName = formString(form, "payee_name");
    routingNumber = formString(form, "routing_number");
    accountNumber = formString(form, "account_number");
    if (idempotencyKey.length === 0) {
      idempotencyKey = formString(form, "idempotency_key").trim();
    }
  } else {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return Response.json({ error: "invalid_json" }, { status: 400 });
    }
    amountCents = body.amountCents;
    payeeName = body.payeeName;
    routingNumber = body.routingNumber;
    accountNumber = body.accountNumber;
  }

  if (idempotencyKey.length === 0) {
    return asForm
      ? redirectTo("/app/payments?error=missing_key")
      : Response.json({ error: "missing_key" }, { status: 400 });
  }

  const parsed = parseSendPayment({
    amountCents,
    payeeName,
    routingNumber,
    accountNumber,
  });
  if (!parsed.ok) {
    return asForm
      ? redirectTo(`/app/payments?error=${parsed.reason}`)
      : Response.json({ error: parsed.reason }, { status: 400 });
  }

  if (env().INCREASE_API_KEY === undefined) {
    return asForm
      ? redirectTo("/app/payments?error=provider_unavailable")
      : Response.json({ error: "provider_unavailable" }, { status: 503 });
  }

  const outcome = await sendPayment(
    {
      businessId: access.session.businessId,
      idempotencyKey,
      request: parsed.request,
      now: new Date(),
    },
    { createOutboundCredit },
  );

  if (!outcome.ok) {
    return asForm
      ? redirectTo(`/app/payments?error=${outcome.reason}`)
      : Response.json(
          { error: outcome.reason, detail: outcome.detail },
          { status: outcome.status },
        );
  }

  if (!outcome.replayed) {
    try {
      await submitOutboundCredit(outcome.body.providerTransferId);
    } catch {
      return asForm
        ? redirectTo("/app?payment=pending")
        : Response.json(outcome.body, { status: outcome.status });
    }
    await applyOutboundSubmittedLocal({
      businessId: access.session.businessId,
      providerTransferId: outcome.body.providerTransferId,
      amountCents: BigInt(outcome.body.amountCents),
    });
    outcome.body = { ...outcome.body, state: "submitted" };
  }

  return asForm
    ? redirectTo("/app?payment=sent")
    : Response.json(outcome.body, { status: outcome.status });
}
