import { pool } from "./db";
import { checkUrl } from "./fetcher";

export interface ProcessDeps {
  check?: typeof checkUrl;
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

  const result = await (deps.check ?? checkUrl)(monitor.url as string, {
    timeoutMs: monitor.timeout_ms as number,
  });

  const ok =
    result.error === null && result.statusCode === monitor.expected_status;
  const error = result.error ?? (ok ? null : "unexpected_status");

  try {
    await pool.query(
      `insert into checks (monitor_id, status_code, response_ms, ok, error)
       values ($1, $2, $3, $4, $5)`,
      [monitorId, result.statusCode, result.responseMs, ok, error]
    );
  } catch (err) {
    // Monitor was deleted while the check was running.
    if ((err as { code?: string }).code === "23503") return { skipped: true };
    throw err;
  }
  return { skipped: false, ok };
}