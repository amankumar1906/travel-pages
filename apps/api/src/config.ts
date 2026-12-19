import { z } from "zod";

const flag = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

const schema = z.object({
  /** Interface to listen on. Use 0.0.0.0 inside a container. */
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string({ error: "is required, for example postgres://user:password@localhost:5432/itinerary" })
    .regex(/^postgres(ql)?:\/\//, "must start with postgres://"),
  /** Managed databases such as Azure Database for PostgreSQL need `require`. */
  DATABASE_SSL: z.enum(["disable", "require"]).default("disable"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  /** Apply pending migrations before the server starts listening. */
  MIGRATE_ON_START: flag.default(true),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
});

export type Config = z.infer<typeof schema>;

/** Read settings from the environment, failing with every problem at once. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const problems = result.error.issues
    .map((issue) => `  ${issue.path.join(".")} ${issue.message}`)
    .join("\n");
  throw new Error(`Invalid configuration:\n${problems}`);
}
