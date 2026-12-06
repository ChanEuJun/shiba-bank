import { Suspense } from "react";
import type { NavItem } from "../_components/nav-links";
import { Shell } from "../_components/shell";

const nav: readonly NavItem[] = [
  { label: "Overview", href: "/ops", icon: "overview" },
  { label: "Event inbox", href: "/ops/events", icon: "inbox" },
  { label: "Reconciliation", href: "/ops/breaks", icon: "scale" },
  { label: "Account timeline", href: "/ops/timeline", icon: "timeline" },
  { label: "Scenario runner", href: "/ops/scenario", icon: "play" },
];

export default function OpsLayout({ children }: LayoutProps<"/ops">) {
  return (
    <Shell area="ops" nav={nav}>
      <Suspense fallback={null}>{children}</Suspense>
    </Shell>
  );
}
