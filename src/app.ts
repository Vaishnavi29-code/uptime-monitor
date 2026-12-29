import express from "express";
import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { pool } from "./db";
import { authRouter } from "./routes/auth";
import { monitorsRouter } from "./routes/monitors";

export interface AppOptions {
  /** Max auth requests per 15 minutes per IP. 0 disables the limiter. */
  authRateLimitMax?: number;
}

export function buildApp(options: AppOptions = {}) {
  const app = express();
  app.use(helmet());
  app.use(express.json({ limit: "10kb" }));

  // Disabled under Jest by default, so tests that register many users aren't blocked.
  const authLimit =
    options.authRateLimitMax ?? (process.env.NODE_ENV === "test" ? 0 : 20);

  app.get("/health", async (_req, res) => {
    try {
      await pool.query("select 1");
      res.json({ status: "ok", db: "up" });
    } catch {
      res.status(503).json({ status: "degraded", db: "down" });
    }
  });

  if (authLimit > 0) {
    app.use(
      "/auth",
      rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: authLimit,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: "Too many attempts, try again later" },
      })
    );
  }

  app.use("/auth", authRouter);
  app.use("/monitors", monitorsRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const type = (err as { type?: string } | null)?.type;
    if (type === "entity.parse.failed") {
      res.status(400).json({ error: "Malformed JSON" });
      return;
    }
    if (type === "entity.too.large") {
      res.status(413).json({ error: "Request too large" });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}