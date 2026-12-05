import { config } from "dotenv";

config({ path: ".env", quiet: true });
const url = process.env.TEST_DATABASE_URL;
if (!url)
  throw new Error(
    "TEST_DATABASE_URL is not set (CI: Postgres service; local: pnpm test:db)",
  );
process.env.DATABASE_URL = url;
