import { z } from "zod";
import { lithicConfigured, lithicRequest } from "./client";

export type IssuedLithicCard = {
  lastFour: string;
  providerToken: string;
};

export type RenameLithicCardResult =
  | { ok: true }
  | { ok: false; reason: "missing_key" | "http_error" };

export const LITHIC_MEMO_MAX = 255;

const cardResponse = z.object({
  token: z.string().min(1),
  last_four: z.string().length(4),
});

export function lithicCardMemo(name: string): string {
  return name.trim().slice(0, LITHIC_MEMO_MAX);
}

export async function issueLithicCard(input: {
  businessId: string;
  name: string;
}): Promise<IssuedLithicCard | null> {
  if (!lithicConfigured()) {
    return null;
  }
  const created = await lithicRequest("POST", "/v1/cards", {
    type: "VIRTUAL",
    memo: lithicCardMemo(input.name),
  });
  if (!created.ok) {
    return null;
  }
  const parsed = cardResponse.safeParse(created.body);
  if (!parsed.success) {
    return null;
  }
  return {
    lastFour: parsed.data.last_four,
    providerToken: parsed.data.token,
  };
}

export async function renameLithicCard(
  token: string,
  name: string,
): Promise<RenameLithicCardResult> {
  const result = await lithicRequest(
    "PATCH",
    `/v1/cards/${encodeURIComponent(token)}`,
    { memo: lithicCardMemo(name) },
  );
  if (!result.ok) {
    return { ok: false, reason: result.reason };
  }
  return { ok: true };
}
