import { z } from "zod";
import { lithicIsSandbox, lithicRequest } from "./client";

export type LithicCardSecrets = {
  pan: string;
  cvv: string;
  expMonth: string;
  expYear: string;
};

export type LithicCardSecretsResult =
  | { ok: true; secrets: LithicCardSecrets }
  | {
      ok: false;
      reason: "missing_key" | "not_sandbox" | "http_error" | "malformed";
    };

const secretsBody = z.object({
  pan: z.string().regex(/^\d{12,19}$/),
  cvv: z.string().regex(/^\d{3,4}$/),
  exp_month: z.string().regex(/^(0[1-9]|1[0-2])$/),
  exp_year: z.string().regex(/^\d{4}$/),
});

export function parseLithicCardSecrets(
  body: unknown,
): LithicCardSecrets | null {
  const parsed = secretsBody.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  return {
    pan: parsed.data.pan,
    cvv: parsed.data.cvv,
    expMonth: parsed.data.exp_month,
    expYear: parsed.data.exp_year,
  };
}

export async function readLithicCardSecrets(
  token: string,
): Promise<LithicCardSecretsResult> {
  if (!lithicIsSandbox()) {
    return { ok: false, reason: "not_sandbox" };
  }
  const result = await lithicRequest(
    "GET",
    `/v1/cards/${encodeURIComponent(token)}`,
  );
  if (!result.ok) {
    return { ok: false, reason: result.reason };
  }
  const secrets = parseLithicCardSecrets(result.body);
  if (secrets === null) {
    return { ok: false, reason: "malformed" };
  }
  return { ok: true, secrets };
}
