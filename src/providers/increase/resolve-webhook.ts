import { z } from "zod";
import { env } from "@/env";
import { fetchIncreaseJson } from "./client";

const eventEnvelope = z.object({
  category: z.string().min(1),
  created_at: z.string().min(1),
  associated_object_id: z.string().min(1),
  associated_object_type: z.string().min(1).optional(),
  data: z.unknown().optional(),
});

function hasInlineData(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null) return false;
  if (!("data" in payload)) return false;
  const data = payload.data;
  return typeof data === "object" && data !== null;
}

export async function resolveIncreaseWebhookPayload(
  payload: unknown,
): Promise<unknown> {
  if (hasInlineData(payload)) {
    return payload;
  }
  if (env().INCREASE_API_KEY === undefined) {
    return payload;
  }
  const parsed = eventEnvelope.safeParse(payload);
  if (!parsed.success) {
    return payload;
  }
  const event = parsed.data;
  const objectType =
    event.associated_object_type ??
    (event.category.startsWith("transaction.")
      ? "transaction"
      : event.category.startsWith("ach_transfer.")
        ? "ach_transfer"
        : event.category.startsWith("inbound_ach_transfer.")
          ? "inbound_ach_transfer"
          : null);
  if (objectType === "transaction") {
    const object = await fetchIncreaseJson(
      "GET",
      `/transactions/${event.associated_object_id}`,
    );
    return {
      category: event.category,
      created_at: event.created_at,
      associated_object_id: event.associated_object_id,
      data: object,
    };
  }
  if (objectType === "ach_transfer") {
    const object = await fetchIncreaseJson(
      "GET",
      `/ach_transfers/${event.associated_object_id}`,
    );
    return {
      category: event.category,
      created_at: event.created_at,
      associated_object_id: event.associated_object_id,
      data: object,
    };
  }
  return payload;
}
