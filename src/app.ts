import express from "express";
import type { NextFunction, Request, Response } from "express";
import { pool } from "./db";
import { authRouter } from "./routes/auth";
import { monitorsRouter } from "./routes/monitors";

export function buildApp() {
  const app = express();
  app.use(express.json());

  app.get("/health", async (_req, res) => {
    try {
      await pool.query("select 1");
      res.json({ status: "ok", db: "up" });
    } catch {
      res.status(503).json({ status: "degraded", db: "down" });
    }
  });

  app.use("/auth", authRouter);
  app.use("/monitors", monitorsRouter);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}