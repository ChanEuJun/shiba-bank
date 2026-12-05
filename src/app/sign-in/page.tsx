import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentSession } from "@/auth/session";
import { homeFor } from "@/core/session";

async function Form({ searchParams }: PageProps<"/sign-in">) {
  const session = await currentSession();
  if (session) redirect(homeFor(session.role));
  const failed = (await searchParams).error !== undefined;
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 p-8">
      <h1 className="text-[28px] font-semibold">Sign in to Shiba Bank</h1>
      <form
        action="/api/sign-in"
        method="post"
        className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-6"
      >
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Handle
          <input
            name="handle"
            type="text"
            autoComplete="username"
            required
            className="rounded border border-border-strong px-3 py-2 text-[14px] text-ink"
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className="rounded border border-border-strong px-3 py-2 text-[14px] text-ink"
          />
        </label>
        {failed ? (
          <p role="alert" className="text-[13px] text-problem">
            That handle and password do not match.
          </p>
        ) : null}
        <button
          type="submit"
          className="rounded bg-button px-3 py-2 text-[14px] font-medium text-white hover:bg-button-hover"
        >
          Sign in
        </button>
      </form>
      <p className="text-[13px] text-ink-subtle">
        Sandbox only: fictional business, no real money.{" "}
        <a href="/sign-up" className="text-link">
          Open a business account
        </a>
      </p>
    </main>
  );
}

export default function SignInPage(props: PageProps<"/sign-in">) {
  return (
    <Suspense fallback={null}>
      <Form {...props} />
    </Suspense>
  );
}
