import { pool } from "./db";
import { runRetention } from "./retention";

const email = `ret-${Date.now()}@test.com`;
let userId = 0;

async function newMonitor(): Promise<number> {
  const slug = Math.random().toString(16).slice(2, 14);
  const { rows } = await pool.query(
    `insert into monitors (user_id, name, url, interval_seconds, slug, is_active)
     values ($1, 'Retention test', 'https://example.com', 60, $2, false) returning id`,
    [userId, slug]
  );
  return Number(rows[0].id);
}

// Inserts a check `daysAgo` days back, at a fixed minute inside that hour.
async function addCheck(id: number, daysAgo: number, ok: boolean, ms: number, minute = 10) {
  await pool.query(
    `insert into checks (monitor_id, status_code, response_ms, ok, error, checked_at)
     values ($1, $2, $3, $4, $5,
       date_trunc('hour', now() - make_interval(days => $6::int), 'UTC')
         + make_interval(mins => $7::int))`,
    [id, ok ? 200 : null, ms, ok, ok ? null : "timeout", daysAgo, minute]
  );
}

async function rawCount(id: number): Promise<number> {
  const { rows } = await pool.query("select count(*) as n from checks where monitor_id = $1", [id]);
  return Number(rows[0].n);
}

async function rollupsOf(id: number) {
  const { rows } = await pool.query(
    "select total, ok_count, ok_ms_sum from check_rollups where monitor_id = $1 order by hour",
    [id]
  );
  return rows.map((r) => ({
    total: Number(r.total),
    ok: Number(r.ok_count),
    ms: Number(r.ok_ms_sum),
  }));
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

test("rolls old checks into an hourly summary and deletes only those", async () => {
  const id = await newMonitor();
  await addCheck(id, 20, true, 100, 10);
  await addCheck(id, 20, true, 200, 20);
  await addCheck(id, 20, true, 300, 30);
  await addCheck(id, 20, false, 50, 40);
  await addCheck(id, 13, true, 120); // inside the window: kept
  await addCheck(id, 1, true, 130); // inside the window: kept

  const result = await runRetention({ rawDays: 14, monitorIds: [id] });
  expect(result.skipped).toBe(false);
  expect(result.deletedChecks).toBe(4);
  expect(await rawCount(id)).toBe(2);
  expect(await rollupsOf(id)).toEqual([{ total: 4, ok: 3, ms: 600 }]);
});

test("running it again changes nothing", async () => {
  const id = await newMonitor();
  await addCheck(id, 20, true, 100);
  await addCheck(id, 20, false, 50, 20);

  await runRetention({ rawDays: 14, monitorIds: [id] });
  const again = await runRetention({ rawDays: 14, monitorIds: [id] });

  expect(again.skipped).toBe(false); // the lock was released after the first run
  expect(again.deletedChecks).toBe(0);
  expect(await rollupsOf(id)).toEqual([{ total: 2, ok: 1, ms: 100 }]);
});

test("late rows for an already summarised hour are added to it", async () => {
  const id = await newMonitor();
  await addCheck(id, 20, true, 100, 10);
  await addCheck(id, 20, true, 200, 20);
  await runRetention({ rawDays: 14, monitorIds: [id] });

  await addCheck(id, 20, true, 400, 50);
  await runRetention({ rawDays: 14, monitorIds: [id] });

  expect(await rollupsOf(id)).toEqual([{ total: 3, ok: 3, ms: 700 }]);
});

test("small batches give the same totals", async () => {
  const id = await newMonitor();
  for (let i = 0; i < 5; i++) await addCheck(id, 20, true, 100, 10 + i);

  const result = await runRetention({ rawDays: 14, batchSize: 2, monitorIds: [id] });
  expect(result.deletedChecks).toBe(5);
  expect(result.batches).toBe(3); // 2 + 2 + 1
  expect(await rollupsOf(id)).toEqual([{ total: 5, ok: 5, ms: 500 }]);
});

test("monitors outside the run are left alone", async () => {
  const mine = await newMonitor();
  const other = await newMonitor();
  await addCheck(mine, 20, true, 100);
  await addCheck(other, 20, true, 100);

  await runRetention({ rawDays: 14, monitorIds: [mine] });

  expect(await rawCount(mine)).toBe(0);
  expect(await rawCount(other)).toBe(1);
  expect(await rollupsOf(other)).toEqual([]);
});

test("old summaries are removed after the rollup window", async () => {
  const id = await newMonitor();
  await pool.query(
    `insert into check_rollups (monitor_id, hour, total, ok_count, ok_ms_sum) values
       ($1, now() - interval '500 days', 10, 9, 900),
       ($1, now() - interval '100 days', 10, 9, 900)`,
    [id]
  );

  const result = await runRetention({ rollupDays: 400, monitorIds: [id] });
  expect(result.deletedRollups).toBe(1);
  expect(await rollupsOf(id)).toHaveLength(1);
});

test("two runs at the same time never count a row twice", async () => {
  const id = await newMonitor();
  await pool.query(
    `insert into checks (monitor_id, status_code, response_ms, ok, checked_at)
     select $1, 200, 100, true,
            date_trunc('hour', now() - interval '20 days', 'UTC') + make_interval(secs => g)
     from generate_series(1, 40) g`,
    [id]
  );

  const results = await Promise.all([
    runRetention({ rawDays: 14, batchSize: 5, monitorIds: [id] }),
    runRetention({ rawDays: 14, batchSize: 5, monitorIds: [id] }),
  ]);

  expect(results.some((r) => !r.skipped)).toBe(true);
  expect(await rawCount(id)).toBe(0);
  expect(await rollupsOf(id)).toEqual([{ total: 40, ok: 40, ms: 4000 }]);
});

test("rejects invalid settings", async () => {
  await expect(runRetention({ rawDays: 0 })).rejects.toThrow("rawDays");
  await expect(runRetention({ rawDays: 1.5 })).rejects.toThrow("rawDays");
  await expect(runRetention({ batchSize: -1 })).rejects.toThrow("batchSize");
});