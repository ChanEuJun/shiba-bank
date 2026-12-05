import { scryptSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { absentUserHash, hashPassword, verifyPassword } from "@/auth/password";

function stored(cost: number, salt: Buffer, password: string): string {
  const key = scryptSync(password, salt, 32, { N: cost });
  return `scrypt$${cost}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

describe("password hashing", () => {
  it("accepts the password it hashed and rejects another", async () => {
    const hash = await hashPassword("correct horse");
    expect(await verifyPassword("correct horse", hash)).toBe(true);
    expect(await verifyPassword("correct horse ", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("salts every hash, so two hashes of one password differ", async () => {
    const [a, b] = await Promise.all([
      hashPassword("same"),
      hashPassword("same"),
    ]);
    expect(a).not.toBe(b);
    expect(await verifyPassword("same", a ?? "")).toBe(true);
    expect(await verifyPassword("same", b ?? "")).toBe(true);
  });

  it("stores scheme, cost, a 16-byte salt and a 32-byte key", async () => {
    const [scheme, cost, salt, key, ...rest] = (await hashPassword("x")).split(
      "$",
    );
    expect(scheme).toBe("scrypt");
    expect(cost).toBe("16384");
    expect(Buffer.from(salt ?? "", "base64url")).toHaveLength(16);
    expect(Buffer.from(key ?? "", "base64url")).toHaveLength(32);
    expect(rest).toEqual([]);
  });

  it("verifies a hash made with the smallest accepted cost", async () => {
    const hash = stored(2, Buffer.from("saltsaltsaltsalt"), "pw");
    expect(await verifyPassword("pw", hash)).toBe(true);
    expect(await verifyPassword("other", hash)).toBe(false);
  });

  it("rejects a stored string with an empty salt even when its key matches", async () => {
    const key = scryptSync("pw", Buffer.alloc(0), 32, { N: 2 });
    const emptySalt = `scrypt$2$$${key.toString("base64url")}`;
    expect(await verifyPassword("pw", emptySalt)).toBe(false);
  });

  it("rejects a key of the wrong length and a prefixed string", async () => {
    const good = stored(2, Buffer.from("saltsaltsaltsalt"), "pw");
    const [scheme, cost, salt] = good.split("$");
    const shortKey = Buffer.alloc(16).toString("base64url");
    expect(
      await verifyPassword("pw", [scheme, cost, salt, shortKey].join("$")),
    ).toBe(false);
    expect(await verifyPassword("pw", `x${good}`)).toBe(false);
  });

  it("returns false instead of throwing for a cost that scrypt cannot run", async () => {
    const good = stored(2, Buffer.from("saltsaltsaltsalt"), "pw");
    const [scheme, , salt, key] = good.split("$");
    for (const cost of [
      "3",
      "6",
      "24",
      "16385",
      "32768",
      "4294967296",
      "99999999999999999999",
    ])
      expect(
        await verifyPassword("pw", [scheme, cost, salt, key].join("$")),
      ).toBe(false);
  });

  it("rejects stored strings that are not well formed", async () => {
    const good = stored(2, Buffer.from("saltsaltsaltsalt"), "pw");
    const [scheme, cost, salt, key] = good.split("$");
    const malformed = [
      "",
      "pw",
      good.replace("scrypt", "bcrypt"),
      `${good}$extra`,
      [scheme, cost, salt].join("$"),
      [scheme, "1", salt, key].join("$"),
      [scheme, "0", salt, key].join("$"),
      [scheme, "-4", salt, key].join("$"),
      [scheme, "2.5", salt, key].join("$"),
      [scheme, "abc", salt, key].join("$"),
      [scheme, cost, salt, "!!!"].join("$"),
      [scheme, cost, "!!!", key].join("$"),
      [scheme, cost, salt, ""].join("$"),
    ];
    for (const value of malformed)
      expect(await verifyPassword("pw", value)).toBe(false);
  });

  it("gives an absent user a real scrypt hash that no other password matches", async () => {
    const hash = await absentUserHash;
    expect(hash.startsWith("scrypt$16384$")).toBe(true);
    expect(hash.split("$")).toHaveLength(4);
    expect(await verifyPassword("no such user", hash)).toBe(true);
    expect(await verifyPassword("anything else", hash)).toBe(false);
  });
});
