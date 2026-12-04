import { z } from "zod";

/** Server-only configuration, validated once. Values are never logged. */
const schema = z.object({
  DATABASE_URL: z.string().url(),
  LITHIC_API_KEY: z.string().min(1).optional(),
  LITHIC_WEBHOOK_SECRET: z.string().optional(),
  LITHIC_WEBHOOK_SECRET_PREVIOUS: z.string().optional(),
  LITHIC_ASA_SECRET: z.string().optional(),
  INCREASE_API_KEY: z.string().min(1).optional(),
  INCREASE_WEBHOOK_SECRET: z.string().optional(),
  INCREASE_WEBHOOK_SECRET_PREVIOUS: z.string().optional(),
  CRON_SECRET: z.string().min(16).optional(),
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      // Report which variables are wrong, never their values.
      const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid environment: ${names}`);
    }
    cached = parsed.data;
  }
  return cached;
}
