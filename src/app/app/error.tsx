"use client";

export default function OwnerError({ reset }: { reset: () => void }) {
  return (
    <section role="alert" className="flex flex-col gap-4">
      <p>We could not show your balance. Please try again.</p>
      <button
        type="button"
        onClick={reset}
        className="w-fit rounded bg-button px-3 py-2 text-[14px] font-medium text-white hover:bg-button-hover"
      >
        Try again
      </button>
    </section>
  );
}
