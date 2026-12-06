import { requireRoleForRequest } from "@/auth/session";
import { runRecon } from "@/db/recon";

export async function POST(request: Request) {
  const access = requireRoleForRequest(request, "ops");
  if (!access.ok) return access.response;
  const result = await runRecon();
  return Response.json({
    ok: true,
    runId: result.runId,
    status: result.status,
    counts: result.counts,
    breaks: result.breaks,
  });
}
