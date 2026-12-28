import { pool } from "./db";
import { checkUrl } from "./fetcher";
import { nextState } from "./incidents";
import type { MonitorState } from "./incidents";

export interface ProcessDeps {
  check?: typeof checkUrl;
  failureThreshold?: number;
}

export async function processCheck(
  monitorId: number,
  deps: ProcessDeps = {}
): Promise<{ skipped: boolean; ok?: boolean }> {
  const { rows } = await pool.query(
    "select url, expected_status, timeout_ms, is_active from monitors where id = $1",
    [monitorId]
  );
  const monitor = rows[0];
  // Deleted or paused since the job was queued: do nothing.
  if (!monitor || !monitor.is_active) return { skipped: true };

  // The slow network call happens BEFORE any transaction is opened.
  const result = await (deps.check ?? checkUrl)(monitor.url as string, {
    timeoutMs: monitor.timeout_ms as number,
  });

  const ok =
    result.error === null && result.statusCode === monitor.expected_status;
  const error = result.error ?? (ok ? null : "unexpected_status");

  const client = await pool.connect();
  try {
    await client.query("begin");

    // Lock this monitor's row so concurrent workers handle it one at a time.
    const locked = await client.query(
      "select state, consecutive_failures from monitors where id = $1 for update",
      [monitorId]
    );
    const current = locked.rows[0];
    if (!current) {
      // Deleted while the check was running.
      await client.query("rollback");
      return { skipped: true };
    }

    await client.query(
      `insert into checks (monitor_id, status_code, response_ms, ok, error)
       values ($1, $2, $3, $4, $5)`,
      [monitorId, result.statusCode, result.responseMs, ok, error]
    );

    const transition = nextState(
      current.state as MonitorState,
      current.consecutive_failures as number,
      ok,
      deps.failureThreshold
    );

    if (
      transition.state !== current.state ||
      transition.consecutiveFailures !== current.consecutive_failures
    ) {
      await client.query(
        "update monitors set state = $2, consecutive_failures = $3 where id = $1",
        [monitorId, transition.state, transition.consecutiveFailures]
      );
    }

    if (transition.openIncident) {
      // The partial unique index makes a duplicate impossible even if this ran twice.
      await client.query(
        "insert into incidents (monitor_id, cause) values ($1, $2) on conflict do nothing",
        [monitorId, error]
      );
    }
    if (transition.closeIncident) {
      await client.query(
        "update incidents set resolved_at = now() where monitor_id = $1 and resolved_at is null",
        [monitorId]
      );
    }

    await client.query("commit");
    return { skipped: false, ok };
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}