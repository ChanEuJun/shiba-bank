import { createHash, randomUUID } from "node:crypto";
import type { IncomingEvent, NormalisedEvent } from "@/core/events";
import { encodeEvent } from "@/db/event-codec";

export const FAKE_PROVIDER = "fake";

export function fakeEventId(): string {
  return `fake_${randomUUID()}`;
}

export function fakeDelivery(
  eventId: string,
  event: NormalisedEvent,
): IncomingEvent {
  const payloadSha256 = createHash("sha256")
    .update(JSON.stringify(encodeEvent(event)))
    .digest("hex");
  return { provider: FAKE_PROVIDER, eventId, payloadSha256, event };
}
