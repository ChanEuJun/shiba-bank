"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Icon, type IconName } from "./icons";

export type NavItem = { label: string; href: string; icon: IconName };

function isActive(pathname: string, href: string, roots: readonly string[]) {
  if (roots.includes(href)) {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

type NavProps = { items: readonly NavItem[]; roots: readonly string[] };

export function NavLinks(props: NavProps) {
  return (
    <Suspense fallback={<NavList {...props} pathname="" />}>
      <CurrentNavList {...props} />
    </Suspense>
  );
}

function CurrentNavList(props: NavProps) {
  return <NavList {...props} pathname={usePathname()} />;
}

function NavList({ items, roots, pathname }: NavProps & { pathname: string }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => {
        const active = isActive(pathname, item.href, roots);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`flex h-10 items-center gap-3 rounded-full px-4 text-[14px] font-medium transition-colors ${
                active
                  ? "bg-button text-white"
                  : "text-ink-muted hover:bg-surface-group hover:text-ink"
              }`}
            >
              <Icon name={item.icon} size={18} />
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
