import { closeQueue, getCheckQueue } from "./queue";
import { scheduleMonitor, unscheduleMonitor } from "./scheduler";

const monitorId = 900_000_000 + Math.floor(Math.random() * 1_000_000);
const key = `monitor:${monitorId}`;

async function countSchedulers(): Promise<number> {
  const all = await getCheckQueue().getJobSchedulers(0, -1);
  return all.filter((s) => s.key === key).length;
}

afterAll(async () => {
  await unscheduleMonitor(monitorId);
  await closeQueue();
});

test("scheduling the same monitor repeatedly keeps a single schedule", async () => {
  await scheduleMonitor(monitorId, 60);
  await scheduleMonitor(monitorId, 60);
  await scheduleMonitor(monitorId, 120); // changed interval
  expect(await countSchedulers()).toBe(1);
});

test("unscheduling removes the schedule", async () => {
  await scheduleMonitor(monitorId, 60);
  await unscheduleMonitor(monitorId);
  expect(await countSchedulers()).toBe(0);
});