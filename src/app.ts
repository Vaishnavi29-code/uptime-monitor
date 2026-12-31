import path from "node:path";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { pool } from "./db";
import { authRouter } from "./routes/auth";
import { monitorsRouter } from "./routes/monitors";
import { statusRouter } from "./routes/status";

export interface AppOptions {
  /** Max auth requests per 15 minutes per IP. 0 disables the limiter. */
  authRateLimitMax?: number;
  /** Max public status requests per minute per IP. 0 disables the limiter. */
  statusRateLimitMax?: number;
}

const PUBLIC_DIR = path.join(__dirname, "..", "public");

export function buildApp(options: AppOptions = {}) {
  const app = express();
  app.use(helmet());
  app.use(express.json({ limit: "10kb" }));

  // Disabled under Jest by default, so tests that make many requests aren't blocked.
  const inTest = process.env.NODE_ENV === "test";
  const authLimit = options.authRateLimitMax ?? (inTest ? 0 : 20);
  const statusLimit = options.statusRateLimitMax ?? (inTest ? 0 : 120);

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
  if (statusLimit > 0) {
    app.use(
      "/status",
      rateLimit({
        windowMs: 60 * 1000,
        limit: statusLimit,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: "Too many requests, slow down" },
      })
    );
  }

  app.use("/auth", authRouter);
  app.use("/monitors", monitorsRouter);
  app.use("/status", statusRouter);

  // The public page: one HTML file and its script, served from ./public
  app.get("/s/:slug", (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, "status.html"));
  });
  app.use("/assets", express.static(PUBLIC_DIR, { index: false }));

  app.get("/", (_req, res) => {
    res.redirect("/app/");
  });
  app.use("/app", express.static(path.join(PUBLIC_DIR, "app")));
  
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