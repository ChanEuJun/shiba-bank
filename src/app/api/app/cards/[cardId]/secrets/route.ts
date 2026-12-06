import { requireRoleForRequest } from "@/auth/session";
import { scopedTo } from "@/db/scoped";
import { readLithicCardSecrets } from "@/providers/lithic/card-secrets";
import { lithicIsSandbox } from "@/providers/lithic/client";

const NO_STORE = { "Cache-Control": "no-store, private" };

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export async function GET(
  request: Request,
  ctx: RouteContext<"/api/app/cards/[cardId]/secrets">,
) {
  const access = requireRoleForRequest(request, "owner");
  if (!access.ok) return access.response;
  if (!lithicIsSandbox()) return json({ error: "not_sandbox" }, 403);
  const { cardId } = await ctx.params;
  const token = await scopedTo(access.session).cardToken(cardId);
  if (token === null) return json({ error: "not_found" }, 404);
  const read = await readLithicCardSecrets(token);
  if (!read.ok) {
    return json(
      { error: read.reason },
      read.reason === "not_sandbox" ? 403 : 502,
    );
  }
  return json(
    {
      pan: read.secrets.pan,
      cvv: read.secrets.cvv,
      expMonth: read.secrets.expMonth,
      expYear: read.secrets.expYear,
    },
    200,
  );
}
