import Image from "next/image";
import type { ReactNode } from "react";
import { Icon } from "./icons";
import { type NavItem, NavLinks } from "./nav-links";

const ROLE_WORDS = {
  owner: { title: "Business owner", density: "comfortable" },
  ops: { title: "Ops reviewer", density: "compact" },
} as const;

export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <Image
      src="/brand/shiba-mascot.png"
      alt=""
      width={size}
      height={size}
      priority
    />
  );
}

export function Shell({
  area,
  nav,
  children,
}: {
  area: "owner" | "ops";
  nav: readonly NavItem[];
  children: ReactNode;
}) {
  const role = ROLE_WORDS[area];
  const root = area === "owner" ? "/app" : "/ops";
  return (
    <div data-density={role.density} className="flex min-h-[calc(100vh-18px)]">
      <aside className="sticky top-[18px] flex h-[calc(100vh-18px)] w-[248px] shrink-0 flex-col border-r border-border bg-surface px-4 py-5">
        <a href={root} className="mb-8 flex items-center gap-2.5 px-2">
          <BrandMark size={34} />
          <span className="flex flex-col leading-tight">
            <span className="text-[16px] font-semibold tracking-tight">
              Shiba
            </span>
            {area === "ops" ? (
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emphasis">
                Ops console
              </span>
            ) : null}
          </span>
        </a>
        <nav aria-label="Main" className="flex-1">
          <NavLinks items={nav} roots={[root]} />
        </nav>
        <div className="flex items-center gap-3 rounded-2xl bg-surface-muted px-3 py-3">
          <span
            aria-hidden="true"
            className={`flex size-9 items-center justify-center rounded-full text-[13px] font-semibold ${
              area === "ops"
                ? "bg-dark text-white"
                : "bg-accent-soft text-emphasis"
            }`}
          >
            {area === "ops" ? "OP" : "BO"}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[13px] font-medium">
              {role.title}
            </span>
            <span className="text-[12px] text-ink-subtle">Sandbox</span>
          </span>
          <form action="/api/sign-out" method="post">
            <button
              type="submit"
              title="Sign out"
              className="flex size-8 items-center justify-center rounded-full text-ink-muted hover:bg-surface-group hover:text-ink"
            >
              <Icon name="signOut" size={17} />
              <span className="sr-only">Sign out</span>
            </button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-10 py-8">
        <div
          className={
            area === "owner" ? "mx-auto max-w-[1180px]" : "max-w-[1480px]"
          }
        >
          {children}
        </div>
      </main>
    </div>
  );
}
