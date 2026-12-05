import { Suspense } from "react";
import { Shell } from "../_components/shell";

const nav = [
  { label: "Home", href: "/app" },
  { label: "Send", href: "/app/payments" },
  { label: "Activity", href: "/app#activity" },
] as const;

export default function OwnerLayout({ children }: LayoutProps<"/app">) {
  return (
    <Shell area="owner" nav={nav}>
      <Suspense fallback={null}>{children}</Suspense>
    </Shell>
  );
}
