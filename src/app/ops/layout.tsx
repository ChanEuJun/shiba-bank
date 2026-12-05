import { Suspense } from "react";
import { Shell } from "../_components/shell";

const nav = [
  { label: "Home", href: "/ops" },
  { label: "Timeline", href: null },
  { label: "Events", href: null },
  { label: "Scenario runner", href: null },
] as const;

export default function OpsLayout({ children }: LayoutProps<"/ops">) {
  return (
    <Shell area="ops" nav={nav}>
      <Suspense fallback={null}>{children}</Suspense>
    </Shell>
  );
}
