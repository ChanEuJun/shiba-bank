import { Suspense } from "react";
import { Shell } from "../_components/shell";

const nav = [
  { label: "Home", href: "/ops" },
  { label: "Timeline", href: "/ops/timeline" },
  { label: "Deliveries", href: "/ops/events" },
  { label: "Breaks", href: "/ops/breaks" },
  { label: "Scenario runner", href: "/ops/scenario" },
] as const;

export default function OpsLayout({ children }: LayoutProps<"/ops">) {
  return (
    <Shell area="ops" nav={nav}>
      <Suspense fallback={null}>{children}</Suspense>
    </Shell>
  );
}
