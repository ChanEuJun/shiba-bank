import { describe, expect, it } from "vitest";
import { parseLithicAuthorizationResult } from "@/providers/lithic/authorization-result";

describe("parseLithicAuthorizationResult", () => {
  it("reads an approved authorisation as not declined", () => {
    expect(
      parseLithicAuthorizationResult({ status: "PENDING", result: "APPROVED" }),
    ).toEqual({ declined: false, result: "APPROVED" });
  });

  it("reads a declined status with its result code", () => {
    expect(
      parseLithicAuthorizationResult({
        status: "DECLINED",
        result: "INSUFFICIENT_FUNDS",
      }),
    ).toEqual({ declined: true, result: "INSUFFICIENT_FUNDS" });
  });

  it("treats any result other than APPROVED as declined", () => {
    expect(
      parseLithicAuthorizationResult({
        status: "PENDING",
        result: "CARD_PAUSED",
      }),
    ).toEqual({ declined: true, result: "CARD_PAUSED" });
  });

  it("refuses a body without status or result", () => {
    expect(parseLithicAuthorizationResult({ status: "PENDING" })).toBeNull();
    expect(parseLithicAuthorizationResult({ result: "APPROVED" })).toBeNull();
    expect(parseLithicAuthorizationResult(null)).toBeNull();
  });
});
