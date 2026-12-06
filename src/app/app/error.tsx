"use client";

export default function OwnerError({ reset }: { reset: () => void }) {
  return (
    <section
      role="alert"
      className="mx-auto mt-16 flex max-w-md flex-col items-center gap-4 rounded-[20px] border border-border bg-surface p-8 text-center"
    >
      <h1 className="text-[20px] font-semibold">Something went wrong</h1>
      <p className="text-ink-muted">
        We could not show your balance. Please try again.
      </p>
      <button
        type="button"
        onClick={reset}
        className="h-11 rounded-full bg-button px-5 text-[14px] font-medium text-white hover:bg-button-hover"
      >
        Try again
      </button>
    </section>
  );
}
