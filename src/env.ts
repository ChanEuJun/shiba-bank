import { z } from "zod";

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
  SESSION_SECRET: z.string().min(32).optional(),
  DEMO_OWNER_PASSWORD: z.string().min(8).optional(),
  DEMO_OPS_PASSWORD: z.string().min(8).optional(),
});

const developmentDefaults = {
  SESSION_SECRET: "development-only-session-secret-not-for-production",
  DEMO_OWNER_PASSWORD: "development-owner-password",
  DEMO_OPS_PASSWORD: "development-ops-password",
};

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid environment: ${names}`);
    }
    cached =
      process.env.NODE_ENV === "production"
        ? parsed.data
        : withDevelopmentDefaults(parsed.data);
  }
  return cached;
}

function withDevelopmentDefaults(values: Env): Env {
  return {
    ...values,
    SESSION_SECRET: values.SESSION_SECRET ?? developmentDefaults.SESSION_SECRET,
    DEMO_OWNER_PASSWORD:
      values.DEMO_OWNER_PASSWORD ?? developmentDefaults.DEMO_OWNER_PASSWORD,
    DEMO_OPS_PASSWORD:
      values.DEMO_OPS_PASSWORD ?? developmentDefaults.DEMO_OPS_PASSWORD,
  };
}

export function requiredInProduction(
  name: "SESSION_SECRET" | "DEMO_OWNER_PASSWORD" | "DEMO_OPS_PASSWORD",
): string {
  const value = env()[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}
