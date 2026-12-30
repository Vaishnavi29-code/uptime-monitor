import { Router } from "express";
import { pool } from "../db";

export const statusRouter = Router();

// Slugs are 12 hex characters. Anything else cannot exist, so skip the database.
const SLUG = /^[a-f0-9]{12}$/;

function pct(ok: number, total: number): number | null {
  return total === 0 ? null : Math.round((ok / total) * 10000) / 100;
}

statusRouter.get("/:slug", async (req, res) => {
  const slug = String(req.params.slug);
  if (!SLUG.test(slug)) {
    return res.status(404).json({ error: "Not found" });
  }

  const found = await pool.query(
    "select id, name, state, is_active from monitors where slug = $1 and is_public",
    [slug]
  );
  const monitor = found.rows[0];
  // Private and unknown monitors look identical on purpose.
  if (!monitor) {
    return res.status(404).json({ error: "Not found" });
  }
  const id = monitor.id as string;

  const [counts, hourly, incidents] = await Promise.all([
    pool.query(
      `select
         count(*) filter (where checked_at > now() - interval '24 hours') as total_24h,
         count(*) filter (where ok and checked_at > now() - interval '24 hours') as ok_24h,
         count(*) as total_7d,
         count(*) filter (where ok) as ok_7d,
         max(checked_at) as last_checked
       from checks
       where monitor_id = $1 and checked_at > now() - interval '7 days'`,
      [id]
    ),
    pool.query(
      `select date_trunc('hour', checked_at) as hour,
              round(avg(response_ms))::int as avg_ms
       from checks
       where monitor_id = $1 and ok and checked_at > now() - interval '24 hours'
       group by 1 order by 1`,
      [id]
    ),
    pool.query(
      `select started_at, resolved_at, cause
       from incidents where monitor_id = $1
       order by started_at desc limit 10`,
      [id]
    ),
  ]);

  const c = counts.rows[0];
  res.set("Cache-Control", "public, max-age=30");
  return res.json({
    name: monitor.name,
    state: monitor.state,
    paused: !monitor.is_active,
    last_checked: c.last_checked,
    uptime: {
      last_24h: pct(Number(c.ok_24h), Number(c.total_24h)),
      last_7d: pct(Number(c.ok_7d), Number(c.total_7d)),
    },
    response_times: hourly.rows,
    incidents: incidents.rows,
  });
});