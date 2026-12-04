import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  increaseKey,
  lithicKey,
  verifyStandardWebhook,
} from "@/core/webhook-signature";

const vector = {
  secret: "whsec_aDeFC3Zn55XB3PDD2zF0JP9cyrDHdV/18VOmkTcuyto=",
  id: "65a9dad4-1b60-4686-83fd-65b25078a4b4",
  timestamp: "1698031907",
  body: '{"acquirer_fee":0,"amount":2000,"authorization_amount":2000}',
  signature: "v1,OGBiqPtc/O2sWacUsuS4pvTdfFBv6dqxYX/4UFzrbGk=",
};

const base = {
  id: vector.id,
  timestamp: vector.timestamp,
  signature: vector.signature,
  body: vector.body,
  keys: [lithicKey(vector.secret)],
  nowSeconds: 1698031907,
};

describe("verifyStandardWebhook", () => {
  it("accepts Lithic's published test vector", () => {
    expect(verifyStandardWebhook(base)).toEqual({ ok: true });
  });
  it("rejects a tampered body", () => {
    expect(
      verifyStandardWebhook({
        ...base,
        body: base.body.replace("2000", "9000"),
      }),
    ).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
  it("rejects a replay outside the 5-minute window", () => {
    expect(
      verifyStandardWebhook({ ...base, nowSeconds: 1698031907 + 301 }),
    ).toEqual({
      ok: false,
      reason: "stale",
    });
  });
  it("rejects missing headers and missing keys", () => {
    expect(verifyStandardWebhook({ ...base, signature: null }).ok).toBe(false);
    expect(verifyStandardWebhook({ ...base, keys: [] })).toEqual({
      ok: false,
      reason: "no_keys",
    });
  });
  it("accepts the previous secret during rotation, among several signatures", () => {
    const keys = [
      lithicKey("whsec_bmV3LXNlY3JldC1rZXktMzItYnl0ZXMtbG9uZyEh"),
      lithicKey(vector.secret),
    ];
    expect(
      verifyStandardWebhook({
        ...base,
        keys,
        signature: `v1,AAAA ${vector.signature}`,
      }),
    ).toEqual({ ok: true });
  });
  it("verifies Increase-style UTF-8 shared secrets", () => {
    const key = increaseKey("shared-secret");
    const sig = createHmac("sha256", key)
      .update(`evt_1.100.{}`)
      .digest("base64");
    expect(
      verifyStandardWebhook({
        id: "evt_1",
        timestamp: "100",
        signature: `v1,${sig}`,
        body: "{}",
        keys: [key],
        nowSeconds: 100,
      }),
    ).toEqual({ ok: true });
  });
  it("rejects a missing id, a missing timestamp and a missing signature separately", () => {
    for (const missing of ["id", "timestamp", "signature"] as const) {
      expect(verifyStandardWebhook({ ...base, [missing]: null })).toEqual({
        ok: false,
        reason: "missing_headers",
      });
    }
  });
  it("accepts a timestamp exactly at the tolerance in either direction and rejects one second beyond", () => {
    const ts = Number(base.timestamp);
    for (const nowSeconds of [ts + 300, ts - 300]) {
      expect(verifyStandardWebhook({ ...base, nowSeconds })).toEqual({
        ok: true,
      });
    }
    for (const nowSeconds of [ts + 301, ts - 301]) {
      expect(verifyStandardWebhook({ ...base, nowSeconds })).toEqual({
        ok: false,
        reason: "stale",
      });
    }
  });
  it("rejects a non-integer timestamp", () => {
    expect(
      verifyStandardWebhook({ ...base, timestamp: "1698031907.5" }),
    ).toEqual({ ok: false, reason: "stale" });
  });
  it("checks only v1 entries among several space-separated signatures", () => {
    const b64 = vector.signature.slice(3);
    expect(
      verifyStandardWebhook({
        ...base,
        signature: `v2,${b64} v1,AAAA ${vector.signature} v0,${b64}`,
      }),
    ).toEqual({ ok: true });
    expect(
      verifyStandardWebhook({
        ...base,
        signature: `v2,${b64} v0,${b64} ${b64}`,
      }),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });
  it("strips only a leading whsec_ prefix from a Lithic secret", () => {
    expect(Buffer.from(lithicKey("AAAAwhsec_AAAA")).toString("base64")).toBe(
      Buffer.from("AAAAwhsec_AAAA", "base64").toString("base64"),
    );
    expect(lithicKey("whsec_AAAA")).toEqual(lithicKey("AAAA"));
  });
});
