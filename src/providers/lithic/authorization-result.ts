import { z } from "zod";
import { lithicRequest } from "./client";

export type LithicAuthorizationResult =
  | { ok: true; declined: boolean; result: string }
  | { ok: false; reason: "missing_key" | "http_error" | "malformed" };

const transactionBody = z.object({
  status: z.string().min(1),
  result: z.string().min(1),
});

export function parseLithicAuthorizationResult(
  body: unknown,
): { declined: boolean; result: string } | null {
  const parsed = transactionBody.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  return {
    declined:
      parsed.data.status === "DECLINED" || parsed.data.result !== "APPROVED",
    result: parsed.data.result,
  };
}

export async function readLithicAuthorizationResult(
  token: string,
): Promise<LithicAuthorizationResult> {
  const response = await lithicRequest(
    "GET",
    `/v1/transactions/${encodeURIComponent(token)}`,
  );
  if (!response.ok) {
    return { ok: false, reason: response.reason };
  }
  const parsed = parseLithicAuthorizationResult(response.body);
  if (parsed === null) {
    return { ok: false, reason: "malformed" };
  }
  return { ok: true, ...parsed };
}
