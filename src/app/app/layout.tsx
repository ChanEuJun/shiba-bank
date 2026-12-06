import { Suspense } from "react";
import type { NavItem } from "../_components/nav-links";
import { Shell } from "../_components/shell";

const nav: readonly NavItem[] = [
  { label: "Home", href: "/app", icon: "home" },
  { label: "Payments", href: "/app/payments", icon: "send" },
  { label: "Cards", href: "/app/cards", icon: "card" },
  { label: "Activity", href: "/app/activity", icon: "activity" },
  { label: "Balance", href: "/app/balance", icon: "scale" },
  { label: "Account details", href: "/app/account", icon: "account" },
];

export default function OwnerLayout({ children }: LayoutProps<"/app">) {
  return (
    <Shell area="owner" nav={nav}>
      <Suspense fallback={null}>{children}</Suspense>
    </Shell>
  );
}
