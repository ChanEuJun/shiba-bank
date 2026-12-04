import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { pool } from "@/db/client";

describe("append-only evidence tables", () => {
  afterAll(() => pool().end());

  it("refuses UPDATE and DELETE on webhook_deliveries", async () => {
    const id = `test_${randomUUID()}`;
    const { rows } = await pool().query(
      "INSERT INTO webhook_deliveries (provider, channel, event_id, outcome) VALUES ('test','webhook',$1,'accepted') RETURNING id",
      [id],
    );
    await expect(
      pool().query(
        "UPDATE webhook_deliveries SET outcome='duplicate' WHERE id=$1",
        [rows[0].id],
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool().query("DELETE FROM webhook_deliveries WHERE id=$1", [rows[0].id]),
    ).rejects.toThrow(/append-only/);
  });

  it("stores each (provider, event_id) once", async () => {
    const id = `test_${randomUUID()}`;
    const insert = () =>
      pool().query(
        "INSERT INTO provider_events (provider, event_id, event_type, payload, payload_sha256) VALUES ('test',$1,'t','{}','x') ON CONFLICT DO NOTHING",
        [id],
      );
    expect((await insert()).rowCount).toBe(1);
    expect((await insert()).rowCount).toBe(0);
  });
});
