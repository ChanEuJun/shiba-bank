import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentSession } from "@/auth/session";
import { homeFor } from "@/core/session";

async function Form({ searchParams }: PageProps<"/sign-up">) {
  const session = await currentSession();
  if (session) redirect(homeFor(session.role));
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : undefined;
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 p-8">
      <h1 className="text-[28px] font-semibold">Open a business account</h1>
      <p className="rounded border border-border bg-surface px-4 py-3 text-[13px] text-ink">
        Identity verification is skipped for this demo and labelled{" "}
        <span className="font-medium">SIMULATED</span>. No KYB documents are
        collected.
      </p>
      <form
        action="/api/sign-up"
        method="post"
        className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-6"
      >
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Business name
          <input
            name="name"
            type="text"
            autoComplete="organization"
            required
            className="rounded border border-border-strong px-3 py-2 text-[14px] text-ink"
          />
        </label>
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
            autoComplete="new-password"
            required
            className="rounded border border-border-strong px-3 py-2 text-[14px] text-ink"
          />
        </label>
        {error === "handle_taken" ? (
          <p role="alert" className="text-[13px] text-problem">
            That handle is already taken.
          </p>
        ) : null}
        {error === "invalid" ? (
          <p role="alert" className="text-[13px] text-problem">
            Enter a business name, handle and password.
          </p>
        ) : null}
        <button
          type="submit"
          className="rounded bg-button px-3 py-2 text-[14px] font-medium text-white hover:bg-button-hover"
        >
          Open account
        </button>
      </form>
      <p className="text-[13px] text-ink-subtle">
        Already have an account?{" "}
        <Link href="/sign-in" className="text-link">
          Sign in
        </Link>
      </p>
    </main>
  );
}

export default function SignUpPage(props: PageProps<"/sign-up">) {
  return (
    <Suspense fallback={null}>
      <Form {...props} />
    </Suspense>
  );
}
