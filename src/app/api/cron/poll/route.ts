import { env } from "@/env";
import { pollProviders } from "@/providers/poll";

function authorised(request: Request): boolean {
  const secret = env().CRON_SECRET;
  if (secret === undefined) {
    return false;
  }
  const header = request.headers.get("authorization");
  return header === `Bearer ${secret}`;
}

export async function POST(request: Request) {
  if (!authorised(request)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const results = await pollProviders(new Date());
  return Response.json({ ok: true, results });
}

export async function GET(request: Request) {
  return POST(request);
}
