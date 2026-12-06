import { config } from "dotenv";
import { Pool } from "pg";
import { renameLithicCard } from "../src/providers/lithic/issue";

config({ path: ".env", quiet: true });

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const dryRun = process.argv.includes("--dry-run");

const pool = new Pool({ connectionString: url, max: 1 });
try {
  const { rows } = await pool.query<{
    provider_token: string;
    last_four: string;
    name: string;
  }>(
    `SELECT c.provider_token, c.last_four, b.name
     FROM cards c
     JOIN businesses b ON b.id = c.business_id
     WHERE c.provider = 'lithic'
     ORDER BY c.id`,
  );
  console.log(`${rows.length} lithic cards${dryRun ? " (dry run)" : ""}`);
  let renamed = 0;
  let failed = 0;
  for (const row of rows) {
    if (dryRun) {
      console.log(`would rename card ending ${row.last_four}`);
      continue;
    }
    const result = await renameLithicCard(row.provider_token, row.name);
    if (result.ok) {
      renamed++;
      console.log(`renamed card ending ${row.last_four}`);
    } else {
      failed++;
      console.log(`failed card ending ${row.last_four} (${result.reason})`);
    }
  }
  if (!dryRun) console.log(`${renamed} renamed, ${failed} failed`);
} finally {
  await pool.end();
}
