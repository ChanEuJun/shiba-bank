import { createHmac, timingSafeEqual } from "node:crypto";

export type VerifyInput = {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  keys: Uint8Array[];
  nowSeconds: number;
  toleranceSeconds?: number;
};

export type VerifyResult =
  | { ok: true }
  | {
      ok: false;
      reason: "missing_headers" | "stale" | "bad_signature" | "no_keys";
    };

export function verifyStandardWebhook(input: VerifyInput): VerifyResult {
  const { id, timestamp, signature, body, keys, nowSeconds } = input;
  const tolerance = input.toleranceSeconds ?? 300;
  if (keys.length === 0) return { ok: false, reason: "no_keys" };
  if (!id || !timestamp || !signature)
    return { ok: false, reason: "missing_headers" };
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowSeconds - ts) > tolerance) {
    return { ok: false, reason: "stale" };
  }
  const content = `${id}.${timestamp}.${body}`;
  const presented = signature
    .split(" ")
    .filter((s) => s.startsWith("v1,"))
    .map((s) => Buffer.from(s.slice(3), "base64"));

  for (const key of keys) {
    const expected = createHmac("sha256", key).update(content).digest();
    for (const sig of presented) {
      if (sig.length === expected.length && timingSafeEqual(sig, expected))
        return { ok: true };
    }
  }
  return { ok: false, reason: "bad_signature" };
}

export function lithicKey(secret: string): Uint8Array {
  return Buffer.from(secret.replace(/^whsec_/, ""), "base64");
}

export function increaseKey(secret: string): Uint8Array {
  return Buffer.from(secret, "utf8");
}
