import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  issueLithicCard,
  LITHIC_MEMO_MAX,
  lithicCardMemo,
  renameLithicCard,
} from "@/providers/lithic/issue";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5432/unit");
  vi.stubEnv("LITHIC_API_KEY", "unit-key");
  vi.stubEnv("LITHIC_ENV", "sandbox");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function sentBody(): unknown {
  const init = fetchMock.mock.calls[0]?.[1];
  return JSON.parse(String(init?.body));
}

describe("lithicCardMemo", () => {
  it("trims the business name", () => {
    expect(lithicCardMemo("  Mochi Bakery  ")).toBe("Mochi Bakery");
  });

  it("keeps a name of exactly the limit and cuts a longer one to the limit", () => {
    expect(lithicCardMemo("a".repeat(LITHIC_MEMO_MAX))).toHaveLength(255);
    expect(lithicCardMemo("b".repeat(LITHIC_MEMO_MAX + 1))).toBe(
      "b".repeat(255),
    );
  });
});

describe("issueLithicCard", () => {
  it("creates a virtual card whose memo is the business name", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ token: "card_new", last_four: "4242" })),
    );
    const issued = await issueLithicCard({
      businessId: "7",
      name: " Mochi Bakery ",
    });
    expect(issued).toEqual({ lastFour: "4242", providerToken: "card_new" });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://sandbox.lithic.com/v1/cards");
    expect(init.method).toBe("POST");
    expect(sentBody()).toEqual({ type: "VIRTUAL", memo: "Mochi Bakery" });
  });

  it("returns null when Lithic refuses", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));
    expect(await issueLithicCard({ businessId: "7", name: "X" })).toBeNull();
  });
});

describe("renameLithicCard", () => {
  it("patches the card memo to the business name", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ memo: "A" })));
    expect(await renameLithicCard("card_x", " Mochi ")).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://sandbox.lithic.com/v1/cards/card_x");
    expect(init.method).toBe("PATCH");
    expect(sentBody()).toEqual({ memo: "Mochi" });
  });

  it("reports an HTTP error", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    expect(await renameLithicCard("card_x", "Mochi")).toEqual({
      ok: false,
      reason: "http_error",
    });
  });
});
