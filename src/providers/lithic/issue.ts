import { z } from "zod";
import { lithicConfigured, lithicRequest } from "./client";

export type IssuedLithicCard = {
  lastFour: string;
  providerToken: string;
};

const cardResponse = z.object({
  token: z.string().min(1),
  last_four: z.string().length(4),
});

export async function issueLithicCard(
  businessId: string,
): Promise<IssuedLithicCard | null> {
  if (!lithicConfigured()) {
    return null;
  }
  const created = await lithicRequest("POST", "/v1/cards", {
    type: "VIRTUAL",
    memo: `shiba:${businessId}`,
  });
  if (!created.ok) {
    return null;
  }
  const parsed = cardResponse.safeParse(created.body);
  if (!parsed.success) {
    return null;
  }
  return {
    lastFour: parsed.data.last_four,
    providerToken: parsed.data.token,
  };
}
