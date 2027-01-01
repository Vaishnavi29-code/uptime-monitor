import { pool } from "./db";
import { runRetention } from "./retention";

// Usage: npm run retention -- [rawDays] [batchSize]
// Warning: this affects EVERY monitor in the database.
async function main() {
  const rawDays = process.argv[2] ? Number(process.argv[2]) : undefined;
  const batchSize = process.argv[3] ? Number(process.argv[3]) : undefined;
  console.log(await runRetention({ rawDays, batchSize }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());