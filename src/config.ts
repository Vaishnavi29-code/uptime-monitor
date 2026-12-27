
import "dotenv/config";

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? "",
  jwtSecret: process.env.JWT_SECRET ?? "",
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
};

if (!config.jwtSecret) {
  throw new Error("JWT_SECRET is not set");
}