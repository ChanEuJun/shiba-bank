import { pool } from "@/db/client";

export async function GET() {
  const { rows } = await pool().query("SELECT now() AS db_time");
  return Response.json({ ok: true, dbTime: rows[0].db_time });
}
