import { processCheck } from "./checkProcessor";
import { pool } from "./db";

const email = `inc-${Date.now()}@test.com`;
let userId = 0;

async function createMonitor(state = "up", failures = 0): Promise<number> {
  const slug = Math.random().toString(16).slice(2, 14);
  const { rows } = await pool.query(
    `insert into monitors
       (user_id, name, url, interval_seconds, slug, state, consecutive_failures)
     values ($1, 'Test', 'https://example.com', 60, $2, $3, $4) returning id`,
    [userId, slug, state, failures]
  );
  return rows[0].id as number;
}

const failing = () =>
  jest.fn().mockResolvedValue({
    statusCode: null,
    responseMs: 10,
    finalUrl: "https://example.com/",
    error: "timeout",
  });

const passing = () =>
  jest.fn().mockResolvedValue({
    statusCode: 200,
    responseMs: 10,
    finalUrl: "https://example.com/",
    error: null,
  });

async function run(id: number, check: ReturnType<typeof jest.fn>, times: number) {
  for (let i = 0; i < times; i++) {
    await processCheck(id, { check: check as never });
  }
}

async function monitorRow(id: number) {
  const { rows } = await pool.query(
    "select state, consecutive_failures from monitors where id = $1",
    [id]
  );
  return rows[0];
}

async function incidents(id: number) {
  const { rows } = await pool.query(
    "select * from incidents where monitor_id = $1 order by started_at, id",
    [id]
  );
  return rows;
}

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

test("failures below the threshold open no incident", async () => {
  const id = await createMonitor();
  await run(id, failing(), 2);
  expect((await monitorRow(id)).state).toBe("up");
  expect((await monitorRow(id)).consecutive_failures).toBe(2);
  expect(await incidents(id)).toHaveLength(0);
});

test("the third consecutive failure opens one incident with the cause", async () => {
  const id = await createMonitor();
  await run(id, failing(), 3);
  expect((await monitorRow(id)).state).toBe("down");
  const list = await incidents(id);
  expect(list).toHaveLength(1);
  expect(list[0].resolved_at).toBeNull();
  expect(list[0].cause).toBe("timeout");
});

test("more failures while down do not open another incident", async () => {
  const id = await createMonitor();
  await run(id, failing(), 6);
  expect(await incidents(id)).toHaveLength(1);
  expect((await monitorRow(id)).consecutive_failures).toBe(6);
});

test("a success closes the incident and resets the counter", async () => {
  const id = await createMonitor();
  await run(id, failing(), 3);
  await run(id, passing(), 1);
  const row = await monitorRow(id);
  expect(row.state).toBe("up");
  expect(row.consecutive_failures).toBe(0);
  const list = await incidents(id);
  expect(list).toHaveLength(1);
  expect(list[0].resolved_at).not.toBeNull();
});

test("a later outage opens a second incident", async () => {
  const id = await createMonitor();
  await run(id, failing(), 3);
  await run(id, passing(), 1);
  await run(id, failing(), 3);
  const list = await incidents(id);
  expect(list).toHaveLength(2);
  expect(list[0].resolved_at).not.toBeNull();
  expect(list[1].resolved_at).toBeNull();
});

test("an intermittent failure never opens an incident", async () => {
  const id = await createMonitor();
  await run(id, failing(), 2);
  await run(id, passing(), 1);
  await run(id, failing(), 2);
  expect(await incidents(id)).toHaveLength(0);
  expect((await monitorRow(id)).state).toBe("up");
});

test("concurrent workers open only one incident", async () => {
  // Two failures already; five more workers fail at the same moment.
  const id = await createMonitor("up", 2);
  const check = failing();
  await Promise.all(
    Array.from({ length: 5 }, () => processCheck(id, { check: check as never }))
  );
  expect(await incidents(id)).toHaveLength(1);
  const row = await monitorRow(id);
  expect(row.state).toBe("down");
  expect(row.consecutive_failures).toBe(7);
});