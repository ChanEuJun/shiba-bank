import {
  clearedSessionCookie,
  sessionCookie,
  sessionSecret,
} from "@/auth/session";
import { homeFor, signSession } from "@/core/session";
import { type OpenBusinessRails, openBusiness } from "@/db/open-business";
import { env } from "@/env";
import { createIncreaseAccount } from "@/providers/increase/client";
import { issueLithicCard } from "@/providers/lithic/issue";

function redirectTo(location: string, cookie: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Set-Cookie": cookie },
  });
}

function formString(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

function rails(): OpenBusinessRails {
  const out: OpenBusinessRails = {
    issueLithicCard,
  };
  if (env().INCREASE_API_KEY !== undefined) {
    out.createIncreaseAccount = createIncreaseAccount;
  }
  return out;
}

export async function POST(request: Request) {
  const form = await request.formData();
  const result = await openBusiness(
    {
      name: formString(form, "name"),
      handle: formString(form, "handle"),
      password: formString(form, "password"),
    },
    rails(),
  );
  if (!result.ok) {
    const error = result.reason === "handle_taken" ? "handle_taken" : "invalid";
    return redirectTo(`/sign-up?error=${error}`, clearedSessionCookie());
  }
  const token = signSession(
    {
      userId: result.userId,
      role: "owner",
      businessId: result.businessId,
    },
    sessionSecret(),
    Date.now(),
  );
  return redirectTo(homeFor("owner"), sessionCookie(token));
}
