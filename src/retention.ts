import { config } from "./config";
import { pool } from "./db";

export interface RetentionOptions {
  rawDays?: number;
  rollupDays?: number;
  batchSize?: number;
  /** Limit the run to these monitors (used by tests and manual runs). */
  monitorIds?: number[];
}

export interface RetentionResult {
  skipped: boolean;
  deletedChecks: number;
  deletedRollups: number;
  batches: number;
}

// Any constant works, as long as only this job uses it.
const LOCK_KEY = 727001;

// One statement per batch: the rows deleted from checks are the same rows that
// are added to the hourly summaries, so nothing can be lost or counted twice.
const ROLL_UP_AND_DELETE = `
  with doomed as (
    delete from checks
    where id in (
      select id from checks
      where checked_at < now() - make_interval(days => $1::int)
        and ($3::bigint[] is null or monitor_id = any($3::bigint[]))
      limit $2::int
    )
    returning monitor_id, checked_at, ok, response_ms
  ), rolled as (
    insert into check_rollups (monitor_id, hour, total, ok_count, ok_ms_sum)
    select monitor_id,
           date_trunc('hour', checked_at, 'UTC'),
           count(*),
           count(*) filter (where ok),
           coalesce(sum(response_ms) filter (where ok), 0)
    from doomed
    group by 1, 2
    on conflict (monitor_id, hour) do update set
      total = check_rollups.total + excluded.total,
      ok_count = check_rollups.ok_count + excluded.ok_count,
      ok_ms_sum = check_rollups.ok_ms_sum + excluded.ok_ms_sum
    returning 1
  )
  select (select count(*) from doomed)::int as deleted
`;

function positiveInt(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a whole number of at least 1`);
  }
  return value;
}

export async function runRetention(opts: RetentionOptions = {}): Promise<RetentionResult> {
  const rawDays = positiveInt("rawDays", opts.rawDays ?? config.retentionRawDays);
  const rollupDays = positiveInt("rollupDays", opts.rollupDays ?? config.retentionRollupDays);
  const batchSize = positiveInt("batchSize", opts.batchSize ?? 5000);
  const monitorIds = opts.monitorIds ?? null;

  // The lock belongs to this connection, so use one client for the whole run.
  const client = await pool.connect();
  try {
    const lock = await client.query("select pg_try_advisory_lock($1) as acquired", [LOCK_KEY]);
    if (!lock.rows[0].acquired) {
      return { skipped: true, deletedChecks: 0, deletedRollups: 0, batches: 0 };
    }

    try {
      let deletedChecks = 0;
      let batches = 0;

      for (;;) {
        await client.query("begin");
        let deleted: number;
        try {
          const res = await client.query(ROLL_UP_AND_DELETE, [rawDays, batchSize, monitorIds]);
          deleted = Number(res.rows[0].deleted);
          await client.query("commit");
        } catch (err) {
          await client.query("rollback").catch(() => undefined);
          throw err;
        }
        batches++;
        deletedChecks += deleted;
        if (deleted < batchSize) break;
      }

      const old = await client.query(
        `delete from check_rollups
         where hour < now() - make_interval(days => $1::int)
           and ($2::bigint[] is null or monitor_id = any($2::bigint[]))`,
        [rollupDays, monitorIds]
      );

      return { skipped: false, deletedChecks, deletedRollups: old.rowCount ?? 0, batches };
    } finally {
      await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
    }
  } finally {
    client.release();
  }
}