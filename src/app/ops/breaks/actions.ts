"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/auth/session";
import { runRecon } from "@/db/recon";
import { replayDropped } from "@/db/sim";

export async function runReconAction(): Promise<void> {
  await requireRole("ops");
  const result = await runRecon();
  redirect(
    `/ops/breaks?message=recon_${result.status}_${result.counts.breaksFound}_found_${result.counts.breaksNew}_new`,
  );
}

export async function replayBreakAction(form: FormData): Promise<void> {
  const session = await requireRole("ops");
  const businessId = form.get("businessId");
  const eventId = form.get("eventId");
  if (
    typeof businessId !== "string" ||
    typeof eventId !== "string" ||
    !/^[0-9]{1,18}$/.test(businessId) ||
    eventId.length === 0
  ) {
    redirect("/ops/breaks?error=invalid_replay");
  }
  const result = await replayDropped({
    businessId,
    eventId,
    actorUserId: session.userId,
  });
  if (!result.ok) {
    redirect(`/ops/breaks?error=${result.reason}`);
  }
  redirect(`/ops/breaks?message=replayed_${result.outcome}`);
}
