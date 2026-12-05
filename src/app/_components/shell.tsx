import type { ReactNode } from "react";

export type NavItem = { label: string; href: string | null };

export function Shell({
  area,
  nav,
  children,
}: {
  area: "owner" | "ops";
  nav: readonly NavItem[];
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-8 border-b border-border bg-surface px-8 py-3">
        <div className="flex items-center gap-3">
          {area === "ops" ? (
            <span className="rounded bg-dark px-2 py-0.5 text-[13px] font-medium text-white">
              Ops
            </span>
          ) : null}
          <span className="text-[16px] font-semibold tracking-tight">
            Shiba Bank
          </span>
        </div>
        <nav className="flex flex-1 gap-6 text-[14px]">
          {nav.map((item) =>
            item.href ? (
              <a key={item.label} href={item.href} className="text-ink">
                {item.label}
              </a>
            ) : (
              <span
                key={item.label}
                aria-disabled="true"
                className="text-ink-disabled"
              >
                {item.label}
              </span>
            ),
          )}
        </nav>
        <form action="/api/sign-out" method="post">
          <button
            type="submit"
            className="rounded border border-border-strong px-3 py-1 text-[13px] hover:bg-surface-group"
          >
            Sign out
          </button>
        </form>
      </header>
      <main
        className={
          area === "owner" ? "mx-auto w-full max-w-3xl p-12" : "w-full p-6"
        }
      >
        {children}
      </main>
    </div>
  );
}
