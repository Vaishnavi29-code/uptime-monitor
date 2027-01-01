import { Client } from "pg";
import { config } from "./config";

interface PlanNode {
  "Node Type": string;
  "Index Name"?: string;
  Plans?: PlanNode[];
}

interface Explained {
  Plan: PlanNode;
  "Execution Time": number;
}

function scans(node: PlanNode): string[] {
  const own = node["Node Type"].includes("Scan")
    ? [`${node["Node Type"]}${node["Index Name"] ? ` (${node["Index Name"]})` : ""}`]
    : [];
  return own.concat((node.Plans ?? []).flatMap(scans));
}

// Keep these in step with the real queries in routes/monitors.ts and routes/status.ts.
function queries(id: number): Record<string, string> {
  return {
    "recent checks (API list)": `
      select id, status_code, response_ms, ok, error, checked_at
      from checks where monitor_id = ${id}
      order by checked_at desc limit 100`,
    "7-day counts (status page)": `
      select count(*) filter (where checked_at > now() - interval '24 hours') as total_24h,
             count(*) filter (where ok and checked_at > now() - interval '24 hours') as ok_24h,
             count(*) as total_7d,
             count(*) filter (where ok) as ok_7d,
             max(checked_at) as last_checked
      from checks where monitor_id = ${id} and checked_at > now() - interval '7 days'`,
    "hourly averages (status page)": `
      select date_trunc('hour', checked_at) as hour, round(avg(response_ms))::int as avg_ms
      from checks
      where monitor_id = ${id} and ok and checked_at > now() - interval '24 hours'
      group by 1 order by 1`,
  };
}

async function measure(client: Client, sql: string, runs = 7) {
  const times: number[] = [];
  let shape = "";
  for (let i = 0; i < runs; i++) {
    const res = await client.query(`explain (analyze, buffers, format json) ${sql}`);
    const plan = res.rows[0]["QUERY PLAN"][0] as Explained;
    times.push(plan["Execution Time"]);
    shape = scans(plan.Plan).join(", ");
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(runs / 2)] as number, shape };
}

async function main() {
  const client = new Client({ connectionString: config.databaseUrl });
  await client.connect();
  try {
    const mon = await client.query(
      "select id from monitors where name like 'bench-%' order by id limit 1"
    );
    if (!mon.rows[0]) throw new Error("No bench monitors found. Run the seed SQL first.");
    const id = Number(mon.rows[0].id);

    const info = await client.query(
      `select count(*)::int as n,
              pg_size_pretty(pg_total_relation_size('checks')) as size
       from checks`
    );
    console.log(`checks table: ${info.rows[0].n} rows, ${info.rows[0].size} (table + indexes)`);
    console.log(`Measuring monitor ${id}; median of 7 runs, server-side execution time\n`);

    for (const [name, sql] of Object.entries(queries(id))) {
      const withIndex = await measure(client, sql);

      let without: { median: number; shape: string };
      await client.query("begin");
      try {
        await client.query("drop index checks_monitor_checked_at_idx");
        without = await measure(client, sql);
      } finally {
        await client.query("rollback");
      }

      console.log(name);
      console.log(`  with index    : ${withIndex.median.toFixed(2)} ms   ${withIndex.shape}`);
      console.log(`  without index : ${without.median.toFixed(2)} ms   ${without.shape}\n`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});