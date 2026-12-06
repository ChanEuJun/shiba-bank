import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentSession } from "@/auth/session";
import { homeFor } from "@/core/session";
import { AuthField, AuthFrame } from "../_components/auth-frame";
import { BUTTON_PRIMARY, FIELD, Notice } from "../_components/ui";

async function Form({ searchParams }: PageProps<"/sign-in">) {
  const session = await currentSession();
  if (session) redirect(homeFor(session.role));
  const failed = (await searchParams).error !== undefined;
  return (
    <AuthFrame
      title="Welcome back"
      subtitle="Sign in to Shiba."
      footer={
        <>
          New here?{" "}
          <a href="/sign-up" className="font-medium text-link">
            Open a business account
          </a>
        </>
      }
    >
      <form action="/api/sign-in" method="post" className="flex flex-col gap-4">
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
            autoComplete="current-password"
            required
            className={FIELD}
          />
        </AuthField>
        {failed ? (
          <Notice tone="problem">That handle and password do not match.</Notice>
        ) : null}
        <button type="submit" className={`${BUTTON_PRIMARY} mt-2`}>
          Sign in
        </button>
      </form>
    </AuthFrame>
  );
}

export default function SignInPage(props: PageProps<"/sign-in">) {
  return (
    <Suspense fallback={null}>
      <Form {...props} />
    </Suspense>
  );
}
