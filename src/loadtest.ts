import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { processCheck } from "./checkProcessor";
import { pool } from "./db";
import { checkUrl } from "./fetcher";
import type { CheckOptions } from "./fetcher";
import { isBlockedIp } from "./ssrf";
import { percentile } from "./stats";

// Usage: npx tsx src/loadtest.ts [monitors] [concurrency levels] [seconds per level]
// Example: npx tsx src/loadtest.ts 300 5,10,20,40 20
const monitorCount = Number(process.argv[2] ?? 300);
const levels = (process.argv[3] ?? "5,10,20,40").split(",").map(Number);
const seconds = Number(process.argv[4] ?? 20);

// Fake DNS so checks hit the local target server, with every other SSRF rule still on.
const deps = {
  resolve: async (host: string) => {
    if (host === "public.test") return [{ address: "127.0.0.1", family: 4 }];
    throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  },
  isBlocked: (ip: string) => ip !== "127.0.0.1" && isBlockedIp(ip),
};
const check = (url: string, options?: CheckOptions) => checkUrl(url, options, deps);



function startTarget() {
  const server = createServer((req, res) => {
    if (req.url === "/fast") {
      res.writeHead(200).end("ok");
    } else if (req.url === "/flaky") {
      // 30% failures, so some monitors really go down and recover under load.
      setTimeout(() => res.writeHead(Math.random() < 0.3 ? 500 : 200).end("x"), 50);
    } else {
      // Normal: a response in 50 to 300 ms
      setTimeout(() => res.writeHead(200).end("ok"), 50 + Math.random() * 250);
    }
  });
  return new Promise<{ server: typeof server; port: number }>((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, port: (server.address() as AddressInfo).port })
    );
  });
}

async function runLevel(ids: number[], concurrency: number) {
  const latencies: number[] = [];
  let completed = 0;
  let skipped = 0;
  let failures = 0;
  let maxWaiting = 0;
  let cursor = 0;

  const started = performance.now();
  const endAt = started + seconds * 1000;
  const sampler = setInterval(() => {
    maxWaiting = Math.max(maxWaiting, pool.waitingCount);
  }, 200);

  async function worker() {
    while (performance.now() < endAt) {
      const id = ids[cursor++ % ids.length] as number;
      const t0 = performance.now();
      try {
        const result = await processCheck(id, { check });
        if (result.skipped) skipped++;
        else {
          completed++;
          latencies.push(performance.now() - t0);
        }
      } catch {
        failures++;
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  clearInterval(sampler);

  const elapsed = (performance.now() - started) / 1000;
  latencies.sort((a, b) => a - b);
  return {
    concurrency,
    completed,
    skipped,
    failures,
    perSecond: completed / elapsed,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
    maxWaiting,
  };
}

async function main() {
  if (monitorCount < Math.max(...levels) * 2) {
    throw new Error("Use at least twice as many monitors as the highest concurrency level.");
  }

  const email = `load-${Date.now()}@test.com`;
  const { server, port } = await startTarget();
  const user = await pool.query(
    "insert into users (email, password_hash) values ($1, 'x') returning id",
    [email]
  );
  const userId = String(user.rows[0].id);

  try {
    const inserted = await pool.query(
      `insert into monitors (user_id, name, url, interval_seconds, slug, is_active)
       select $1::bigint, 'load-' || g,
              $2::text || case when g % 10 = 0 then '/flaky'
                               when g % 5 = 0 then '/fast'
                               else '/normal' end,
              60, substr(md5(random()::text || g::text), 1, 12), true
       from generate_series(1, $3::int) g
       returning id`,
      [userId, `http://public.test:${port}`, monitorCount]
    );
    const ids = inserted.rows.map((r) => Number(r.id));

    for (let i = 0; i < 5; i++) await pool.query("select 1"); // warm up connections

    console.log(`monitors: ${monitorCount}, pool max: ${process.env.PG_POOL_MAX ?? 10}, ${seconds}s per level`);
    console.log("target: 70% /normal (50-300 ms), 20% /fast, 10% /flaky (30% errors)\n");
    console.log("concurrency | checks/s | p50 ms | p95 ms | p99 ms | max waiting | errors");

    let totalCompleted = 0;
    for (const level of levels) {
      const r = await runLevel(ids, level);
        if (r.completed === 0) {
            throw new Error(
                `No checks completed (skipped ${r.skipped}, failed ${r.failures}). Are the monitors active?`
            );
        }
      totalCompleted += r.completed;
      console.log(
        `${String(r.concurrency).padStart(11)} | ${r.perSecond.toFixed(1).padStart(8)} | ` +
          `${r.p50.toFixed(0).padStart(6)} | ${r.p95.toFixed(0).padStart(6)} | ` +
          `${r.p99.toFixed(0).padStart(6)} | ${String(r.maxWaiting).padStart(11)} | ` +
          `${r.failures + r.skipped}`
      );
    }

    // Correctness under load
    const stored = await pool.query(
      "select count(*) as n from checks where monitor_id = any($1::bigint[])",
      [ids]
    );
    const inconsistent = await pool.query(
      `select count(*) as n from monitors m
       where m.id = any($1::bigint[])
         and ((m.state = 'down') <>
              exists (select 1 from incidents i
                      where i.monitor_id = m.id and i.resolved_at is null))`,
      [ids]
    );
    const incidents = await pool.query(
      "select count(*) as n from incidents where monitor_id = any($1::bigint[])",
      [ids]
    );
    console.log("\ncorrectness");
    console.log(`  checks run: ${totalCompleted}, checks stored: ${stored.rows[0].n}`);
    console.log(`  incidents opened: ${incidents.rows[0].n}`);
    console.log(`  monitors whose state disagrees with their open incident: ${inconsistent.rows[0].n}`);
  } finally {
    await pool.query("delete from users where email = $1", [email]); // cascades
    server.closeAllConnections();
    server.close();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});