import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentSession } from "@/auth/session";
import { homeFor } from "@/core/session";
import { AuthField, AuthFrame } from "../_components/auth-frame";
import { BUTTON_PRIMARY, FIELD, Notice } from "../_components/ui";

async function Form({ searchParams }: PageProps<"/sign-up">) {
  const session = await currentSession();
  if (session) redirect(homeFor(session.role));
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : undefined;
  return (
    <AuthFrame
      title="Open a business account"
      subtitle="Your account opens at $0.00."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/sign-in" className="font-medium text-link">
            Sign in
          </Link>
        </>
      }
    >
      <Notice tone="neutral">
        Identity verification is skipped for this demo and labelled{" "}
        <span className="font-semibold">SIMULATED</span>. No KYB documents are
        collected.
      </Notice>
      <form action="/api/sign-up" method="post" className="flex flex-col gap-4">
        <AuthField label="Business name" htmlFor="name">
          <input
            id="name"
            name="name"
            type="text"
            autoComplete="organization"
            required
            className={FIELD}
          />
        </AuthField>
        <AuthField label="Handle" htmlFor="handle">
          <input
            id="handle"
            name="handle"
            type="text"
            autoComplete="username"
            required
            className={FIELD}
          />
        </AuthField>
        <AuthField label="Password" htmlFor="password">
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            className={FIELD}
          />
        </AuthField>
        {error === "handle_taken" ? (
          <Notice tone="problem">That handle is already taken.</Notice>
        ) : null}
        {error === "invalid" ? (
          <Notice tone="problem">
            Enter a business name, handle and password.
          </Notice>
        ) : null}
        <button type="submit" className={`${BUTTON_PRIMARY} mt-2`}>
          Open account
        </button>
      </form>
    </AuthFrame>
  );
}

export default function SignUpPage(props: PageProps<"/sign-up">) {
  return (
    <Suspense fallback={null}>
      <Form {...props} />
    </Suspense>
  );
}
