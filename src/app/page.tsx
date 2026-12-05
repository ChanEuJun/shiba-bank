import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentSession } from "@/auth/session";
import { homeFor } from "@/core/session";

async function Landing() {
  const session = await currentSession();
  redirect(session ? homeFor(session.role) : "/sign-in");
  return null;
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <Landing />
    </Suspense>
  );
}
