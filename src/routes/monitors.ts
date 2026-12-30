import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { pool } from "../db";
import { requireAuth } from "../auth";
import { parseTargetUrl } from "../ssrf";
import { applySchedule, removeSchedule } from "../scheduler";

export const monitorsRouter = Router();
monitorsRouter.use(requireAuth);

const MAX_MONITORS_PER_USER = 10;

const httpUrl = z
  .string()
  .max(2000)
  .refine((u) => {
    try {
      parseTargetUrl(u);
      return true;
    } catch {
      return false;
    }
  }, "URL not allowed");
  
const createSchema = z.object({
  name: z.string().min(1).max(100),
  url: httpUrl,
  interval_seconds: z.number().int().min(60).max(86400).default(300),
  expected_status: z.number().int().min(100).max(599).default(200),
  timeout_ms: z.number().int().min(1000).max(30000).default(10000),
  is_public: z.boolean().default(false),
});

const updateSchema = z
  .object({
    name: z.string().min(1).max(100),
    url: httpUrl,
    interval_seconds: z.number().int().min(60).max(86400),
    expected_status: z.number().int().min(100).max(599),
    timeout_ms: z.number().int().min(1000).max(30000),
    is_active: z.boolean(),
    is_public: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

monitorsRouter.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid input" });
  }
  const userId = res.locals.userId as number;

  const count = await pool.query(
    "select count(*)::int as n from monitors where user_id = $1",
    [userId]
  );
  if (count.rows[0].n >= MAX_MONITORS_PER_USER) {
    return res.status(403).json({ error: "Monitor limit reached" });
  }

  const d = parsed.data;
  const slug = crypto.randomBytes(6).toString("hex");
  const result = await pool.query(
    `insert into monitors
       (user_id, name, url, interval_seconds, expected_status, timeout_ms, slug, is_public)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning *`,
    [userId, d.name, d.url, d.interval_seconds, d.expected_status, d.timeout_ms, slug, d.is_public]
  );
    const monitor = result.rows[0];
    await applySchedule(monitor);
    return res.status(201).json(monitor);
});

monitorsRouter.get("/", async (_req, res) => {
  const result = await pool.query(
    "select * from monitors where user_id = $1 order by created_at desc",
    [res.locals.userId]
  );
  return res.json(result.rows);
});

monitorsRouter.patch("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "Bad id" });

  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid input" });
  }

  const entries = Object.entries(parsed.data);
  const sets = entries.map(([key], i) => `${key} = $${i + 3}`).join(", ");
  const values = entries.map(([, v]) => v);

  const result = await pool.query(
    `update monitors set ${sets} where id = $1 and user_id = $2 returning *`,
    [id, res.locals.userId, ...values]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: "Not found" });
  }
    await applySchedule(result.rows[0]);
    return res.json(result.rows[0]);
});

monitorsRouter.delete("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "Bad id" });

  const result = await pool.query(
    "delete from monitors where id = $1 and user_id = $2",
    [id, res.locals.userId]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: "Not found" });
  }
  await removeSchedule(id);
  return res.status(204).send();
});


async function ownsMonitor(id: number, userId: number): Promise<boolean> {
  const owned = await pool.query(
    "select 1 from monitors where id = $1 and user_id = $2",
    [id, userId]
  );
  return (owned.rowCount ?? 0) > 0;
}

monitorsRouter.get("/:id/incidents", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "Bad id" });
  if (!(await ownsMonitor(id, res.locals.userId as number))) {
    return res.status(404).json({ error: "Not found" });
  }
  const { rows } = await pool.query(
    `select id, started_at, resolved_at, cause
     from incidents where monitor_id = $1
     order by started_at desc limit 50`,
    [id]
  );
  return res.json(rows);
});

monitorsRouter.get("/:id/checks", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "Bad id" });
  if (!(await ownsMonitor(id, res.locals.userId as number))) {
    return res.status(404).json({ error: "Not found" });
  }
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const { rows } = await pool.query(
    `select id, status_code, response_ms, ok, error, checked_at
     from checks where monitor_id = $1
     order by checked_at desc limit $2`,
    [id, limit]
  );
  return res.json(rows);
});