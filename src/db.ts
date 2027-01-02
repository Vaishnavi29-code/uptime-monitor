import { Pool } from "pg";
import { config } from "./config";

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: Number(process.env.PG_POOL_MAX ?? 10),
  idleTimeoutMillis: 30_000,
});

// Neon closes idle connections. Without this handler, that error would crash the process.
pool.on("error", (err) => {
  console.error("Unexpected database pool error", err);
});