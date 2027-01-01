import { pool } from "./db";
import { closeQueue, getCheckQueue } from "./queue";
import {
  applySchedule,
  removeSchedule,
  scheduleMonitor,
  syncSchedules,
  unscheduleMonitor,
  scheduleRetention
} from "./scheduler";

const base = 900_000_000 + Math.floor(Math.random() * 1_000_000);
const monitorId = base;
const applyId = base + 1;
const orphanId = base + 2;

const syncEmail = `sync-${Date.now()}@test.com`;
let activeId = 0;
let pausedId = 0;

async function scheduleKeys(): Promise<string[]> {
  const all = await getCheckQueue().getJobSchedulers(0, -1);
  return all.map((s) => String(s.key));
}

async function countFor(id: number): Promise<number> {
  return (await scheduleKeys()).filter((k) => k === `monitor:${id}`).length;
}

async function insertMonitor(userId: number, isActive: boolean): Promise<number> {
  const slug = Math.random().toString(16).slice(2, 14);
  const { rows } = await pool.query(
    `insert into monitors (user_id, name, url, interval_seconds, slug, is_active)
     values ($1, 'Sync test', 'https://example.com', 60, $2, $3) returning id`,
    [userId, slug, isActive]
  );
  return Number(rows[0].id);
}

beforeAll(async () => {
  const user = await pool.query(
    "insert into users (email, password_hash) values ($1, 'x') returning id",
    [syncEmail]
  );
  const userId = Number(user.rows[0].id);
  activeId = await insertMonitor(userId, true);
  pausedId = await insertMonitor(userId, false);
});

afterAll(async () => {
  await getCheckQueue().removeJobScheduler("retention");
  for (const id of [monitorId, applyId, orphanId, activeId, pausedId]) {
    await unscheduleMonitor(id);
  }
  await pool.query("delete from users where email = $1", [syncEmail]);
  await closeQueue();
  await pool.end();
});

describe("scheduleMonitor", () => {
  test("scheduling the same monitor repeatedly keeps a single schedule", async () => {
    await scheduleMonitor(monitorId, 60);
    await scheduleMonitor(monitorId, 60);
    await scheduleMonitor(monitorId, 120); // changed interval
    expect(await countFor(monitorId)).toBe(1);
  });

  test("unscheduling removes the schedule", async () => {
    await scheduleMonitor(monitorId, 60);
    await unscheduleMonitor(monitorId);
    expect(await countFor(monitorId)).toBe(0);
  });
});

describe("applySchedule and removeSchedule", () => {
  test("a schedule follows the monitor's active flag", async () => {
    await applySchedule({ id: applyId, interval_seconds: 60, is_active: true });
    expect(await countFor(applyId)).toBe(1);

    await applySchedule({ id: applyId, interval_seconds: 60, is_active: false });
    expect(await countFor(applyId)).toBe(0);
  });

  test("removeSchedule removes an existing schedule", async () => {
    await scheduleMonitor(applyId, 60);
    await removeSchedule(applyId);
    expect(await countFor(applyId)).toBe(0);
  });

  test("a Redis failure does not break saving or deleting a monitor", async () => {
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const queue = getCheckQueue();
    const upsert = jest
      .spyOn(queue, "upsertJobScheduler")
      .mockRejectedValueOnce(new Error("redis down"));
    const remove = jest
      .spyOn(queue, "removeJobScheduler")
      .mockRejectedValueOnce(new Error("redis down"));

    await expect(
      applySchedule({ id: applyId, interval_seconds: 60, is_active: true })
    ).resolves.toBeUndefined();
    await expect(removeSchedule(applyId)).resolves.toBeUndefined();
    expect(errorLog).toHaveBeenCalledTimes(2);

    upsert.mockRestore();
    remove.mockRestore();
    errorLog.mockRestore();
  });
});

describe("syncSchedules", () => {
  test("repairs Redis so it matches the database", async () => {
    // Redis wrongly has a schedule for a paused monitor and for one that no longer
    // exists, and is missing the schedule for the active monitor.
    await scheduleMonitor(pausedId, 60);
    await scheduleMonitor(orphanId, 60);
    expect(await countFor(activeId)).toBe(0);

    await syncSchedules();

    expect(await countFor(activeId)).toBe(1);
    expect(await countFor(pausedId)).toBe(0);
    expect(await countFor(orphanId)).toBe(0);
  });

  test("is idempotent", async () => {
    await syncSchedules();
    await syncSchedules();
    expect(await countFor(activeId)).toBe(1);
  });
});

describe("retention schedule", () => {
  test("is created once and survives a sync", async () => {
    await scheduleRetention();
    await scheduleRetention();
    await syncSchedules();
    const keys = await scheduleKeys();
    expect(keys.filter((k) => k === "retention")).toHaveLength(1);
  });
});