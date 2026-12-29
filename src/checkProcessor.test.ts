import { processCheck } from "./checkProcessor";
import { pool } from "./db";

const email = `proc-${Date.now()}@test.com`;
let userId = 0;

async function createMonitor(isActive = true): Promise<number> {
  const slug = Math.random().toString(16).slice(2, 14);
  const { rows } = await pool.query(
    `insert into monitors (user_id, name, url, interval_seconds, slug, is_active)
     values ($1, 'Test', 'https://example.com', 60, $2, $3) returning id`,
    [userId, slug, isActive]
  );
  return rows[0].id as number;
}

const fakeCheck = (statusCode: number | null, error: string | null = null) =>
  jest.fn().mockResolvedValue({
    statusCode,
    responseMs: 42,
    finalUrl: "https://example.com/",
    error,
  });

beforeAll(async () => {
  const { rows } = await pool.query(
    "insert into users (email, password_hash) values ($1, 'x') returning id",
    [email]
  );
  userId = rows[0].id as number;
});

afterAll(async () => {
  await pool.query("delete from users where id = $1", [userId]);
  await pool.end();
});

test("stores a successful check", async () => {
  const id = await createMonitor();
  const result = await processCheck(id, { check: fakeCheck(200) });
  expect(result).toEqual({ skipped: false, ok: true });

  const { rows } = await pool.query("select * from checks where monitor_id = $1", [id]);
  expect(rows).toHaveLength(1);
  expect(rows[0].ok).toBe(true);
  expect(rows[0].status_code).toBe(200);
  expect(rows[0].response_ms).toBe(42);
  expect(rows[0].error).toBeNull();
});

test("marks an unexpected status code as not ok", async () => {
  const id = await createMonitor();
  const result = await processCheck(id, { check: fakeCheck(500) });
  expect(result.ok).toBe(false);

  const { rows } = await pool.query("select * from checks where monitor_id = $1", [id]);
  expect(rows[0].error).toBe("unexpected_status");
});

test("stores connection-level failures", async () => {
  const id = await createMonitor();
  const result = await processCheck(id, { check: fakeCheck(null, "timeout") });
  expect(result.ok).toBe(false);

  const { rows } = await pool.query("select * from checks where monitor_id = $1", [id]);
  expect(rows[0].status_code).toBeNull();
  expect(rows[0].error).toBe("timeout");
});

test("skips paused monitors", async () => {
  const id = await createMonitor(false);
  const check = fakeCheck(200);
  const result = await processCheck(id, { check });
  expect(result.skipped).toBe(true);
  expect(check).not.toHaveBeenCalled();
});

test("skips monitors that no longer exist", async () => {
  const check = fakeCheck(200);
  const result = await processCheck(999_999_999, { check });
  expect(result.skipped).toBe(true);
  expect(check).not.toHaveBeenCalled();
});


test("skips cleanly when the monitor is deleted while its check is running", async () => {
  const id = await createMonitor();
  const check = jest.fn().mockImplementation(async () => {
    await pool.query("delete from monitors where id = $1", [id]);
    return { statusCode: 200, responseMs: 5, finalUrl: "https://example.com/", error: null };
  });

  const result = await processCheck(id, { check });
  expect(result.skipped).toBe(true);

  const { rows } = await pool.query("select 1 from checks where monitor_id = $1", [id]);
  expect(rows).toHaveLength(0);
});