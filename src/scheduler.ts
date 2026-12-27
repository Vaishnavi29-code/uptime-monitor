import { pool } from "./db";
import { getCheckQueue } from "./queue";

const schedulerId = (monitorId: number) => `monitor:${monitorId}`;

export async function scheduleMonitor(
  monitorId: number,
  intervalSeconds: number
): Promise<void> {
  // Same id every time: saving again updates the schedule, never duplicates it.
  await getCheckQueue().upsertJobScheduler(
    schedulerId(monitorId),
    { every: intervalSeconds * 1000 },
    {
      name: "check",
      data: { monitorId },
      opts: {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    }
  );
}

export async function unscheduleMonitor(monitorId: number): Promise<void> {
  await getCheckQueue().removeJobScheduler(schedulerId(monitorId));
}

interface ScheduledMonitor {
  id: number;
  interval_seconds: number;
  is_active: boolean;
}

// Used by the API routes. A Redis hiccup must not break saving a monitor;
// syncSchedules() repairs any gap when the worker starts.
export async function applySchedule(monitor: ScheduledMonitor): Promise<void> {
  try {
    if (monitor.is_active) {
      await scheduleMonitor(monitor.id, monitor.interval_seconds);
    } else {
      await unscheduleMonitor(monitor.id);
    }
  } catch (err) {
    console.error(`Could not update schedule for monitor ${monitor.id}`, err);
  }
}

export async function removeSchedule(monitorId: number): Promise<void> {
  try {
    await unscheduleMonitor(monitorId);
  } catch (err) {
    console.error(`Could not remove schedule for monitor ${monitorId}`, err);
  }
}

/** Make Redis match the database: add missing schedules, drop orphaned ones. */
export async function syncSchedules(): Promise<void> {
  const { rows } = await pool.query(
    "select id, interval_seconds from monitors where is_active"
  );
  const wanted = new Set<string>();
  for (const row of rows) {
    wanted.add(schedulerId(row.id as number));
    await scheduleMonitor(row.id as number, row.interval_seconds as number);
  }

  const queue = getCheckQueue();
  const existing = await queue.getJobSchedulers(0, -1);
  for (const scheduler of existing) {
    if (scheduler.key && !wanted.has(scheduler.key)) {
      await queue.removeJobScheduler(scheduler.key);
    }
  }
}