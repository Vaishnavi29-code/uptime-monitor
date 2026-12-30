import crypto from "node:crypto";
import request from "supertest";
import { buildApp } from "./app";
import { pool } from "./db";

const app = buildApp();
const email = `status-${Date.now()}@test.com`;
let userId = 0;

const newSlug = () => crypto.randomBytes(6).toString("hex");

async function createMonitor(opts: { isPublic: boolean; state?: string; name?: string }) {
  const slug = newSlug();
  const { rows } = await pool.query(
    `insert into monitors (user_id, name, url, interval_seconds, slug, is_public, state)
     values ($1, $2, 'https://secret-target.example.com', 60, $3, $4, $5) returning id`,
    [userId, opts.name ?? "Demo", slug, opts.isPublic, opts.state ?? "up"]
  );
  return { id: Number(rows[0].id), slug };
}

beforeAll(async () => {
  const { rows } = await pool.query(
    "insert into users (email, password_hash) values ($1, 'x') returning id",
    [email]
  );
  userId = Number(rows[0].id);
});

afterAll(async () => {
  await pool.query("delete from users where id = $1", [userId]);
  await pool.end();
});

test("returns uptime, response times and incidents for a public monitor", async () => {
  const { id, slug } = await createMonitor({ isPublic: true, state: "down", name: "My App" });

  await pool.query(
    `insert into checks (monitor_id, status_code, response_ms, ok, error, checked_at) values
       ($1, 200, 100, true, null, now() - interval '1 hour'),
       ($1, 200, 200, true, null, now() - interval '2 hours'),
       ($1, 200, 300, true, null, now() - interval '3 hours'),
       ($1, null, 50, false, 'timeout', now() - interval '4 hours'),
       ($1, null, 50, false, 'timeout', now() - interval '3 days')`,
    [id]
  );
  await pool.query(
    `insert into incidents (monitor_id, started_at, resolved_at, cause) values
       ($1, now() - interval '5 hours', now() - interval '4 hours', 'timeout'),
       ($1, now() - interval '10 minutes', null, 'unexpected_status')`,
    [id]
  );

  const res = await request(app).get(`/status/${slug}`);
  expect(res.status).toBe(200);
  expect(res.body.name).toBe("My App");
  expect(res.body.state).toBe("down");
  expect(res.body.paused).toBe(false);

  // 24h: 3 of 4 succeeded. 7d: 3 of 5 succeeded.
  expect(res.body.uptime.last_24h).toBe(75);
  expect(res.body.uptime.last_7d).toBe(60);

  // Hourly averages of successful checks, oldest first.
  expect(res.body.response_times.map((p: { avg_ms: number }) => p.avg_ms)).toEqual([300, 200, 100]);

  // Newest first: the open incident, then the resolved one.
  expect(res.body.incidents).toHaveLength(2);
  expect(res.body.incidents[0].resolved_at).toBeNull();
  expect(res.body.incidents[0].cause).toBe("unexpected_status");
  expect(res.body.incidents[1].resolved_at).not.toBeNull();
});

test("a monitor with no checks reports no data instead of failing", async () => {
  const { slug } = await createMonitor({ isPublic: true, state: "unknown" });
  const res = await request(app).get(`/status/${slug}`);
  expect(res.status).toBe(200);
  expect(res.body.uptime).toEqual({ last_24h: null, last_7d: null });
  expect(res.body.response_times).toEqual([]);
  expect(res.body.incidents).toEqual([]);
  expect(res.body.last_checked).toBeNull();
});

test("does not expose internal fields", async () => {
  const { slug } = await createMonitor({ isPublic: true });
  const res = await request(app).get(`/status/${slug}`);
  for (const key of ["id", "url", "user_id", "slug", "expected_status", "timeout_ms"]) {
    expect(res.body).not.toHaveProperty(key);
  }
  expect(JSON.stringify(res.body)).not.toContain("secret-target");
});

test("private, unknown and malformed slugs all look the same", async () => {
  const { slug: privateSlug } = await createMonitor({ isPublic: false });
  const priv = await request(app).get(`/status/${privateSlug}`);
  const unknown = await request(app).get(`/status/${newSlug()}`);
  const malformed = await request(app).get("/status/not-a-slug");

  expect(priv.status).toBe(404);
  expect(unknown.status).toBe(404);
  expect(malformed.status).toBe(404);
  expect(priv.body).toEqual(unknown.body);
});

test("paused monitors are marked as paused", async () => {
  const { id, slug } = await createMonitor({ isPublic: true });
  await pool.query("update monitors set is_active = false where id = $1", [id]);
  const res = await request(app).get(`/status/${slug}`);
  expect(res.body.paused).toBe(true);
});

test("responses are cacheable for a short time", async () => {
  const { slug } = await createMonitor({ isPublic: true });
  const res = await request(app).get(`/status/${slug}`);
  expect(res.headers["cache-control"]).toContain("max-age=30");
});

test("the public page and its script are served", async () => {
  const page = await request(app).get(`/s/${newSlug()}`);
  expect(page.status).toBe(200);
  expect(page.headers["content-type"]).toContain("text/html");
  expect(page.text).toContain("/assets/status.js");

  const script = await request(app).get("/assets/status.js");
  expect(script.status).toBe(200);
  expect(script.headers["content-type"]).toContain("javascript");
  // Server data must only ever be written with textContent.
  expect(script.text).not.toContain("innerHTML");
});

test("the static route cannot be used to read other files", async () => {
  const res = await request(app).get("/assets/%2e%2e/package.json");
  expect([400, 403, 404]).toContain(res.status);
  expect(res.text).not.toContain('"scripts"');
});

test("the rate limiter protects the public endpoint", async () => {
  const limited = buildApp({ statusRateLimitMax: 3 });
  const statuses: number[] = [];
  for (let i = 0; i < 4; i++) {
    statuses.push((await request(limited).get("/status/not-a-slug")).status);
  }
  expect(statuses).toEqual([404, 404, 404, 429]);
});