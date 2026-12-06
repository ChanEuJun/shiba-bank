import { env } from "@/env";

const SANDBOX = "https://sandbox.lithic.com";
const PRODUCTION = "https://api.lithic.com";

export type LithicHttpResult =
  | { ok: true; status: number; body: unknown }
  | {
      ok: false;
      reason: "missing_key" | "http_error";
      status?: number;
      body?: unknown;
    };

export function lithicConfigured(): boolean {
  return env().LITHIC_API_KEY !== undefined;
}

export function lithicIsSandbox(): boolean {
  return process.env.LITHIC_ENV !== "production";
}

function baseUrl(): string {
  return lithicIsSandbox() ? SANDBOX : PRODUCTION;
}

export async function lithicRequest(
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
): Promise<LithicHttpResult> {
  const key = env().LITHIC_API_KEY;
  if (key === undefined) {
    return { ok: false, reason: "missing_key" };
  }
  const headers: Record<string, string> = {
    Authorization: key,
    Accept: "application/json",
  };
  let payload: string | undefined;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${baseUrl()}${path}`, {
    method,
    headers,
    body: payload,
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text !== "") {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (response.status >= 400) {
    return {
      ok: false,
      reason: "http_error",
      status: response.status,
      body: parsed,
    };
  }
  return { ok: true, status: response.status, body: parsed };
}
