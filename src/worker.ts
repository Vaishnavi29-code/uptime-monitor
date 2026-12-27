import { Worker } from "bullmq";
import { processCheck } from "./checkProcessor";
import { pool } from "./db";
import { CHECK_QUEUE, closeQueue, createConnection } from "./queue";
import { syncSchedules } from "./scheduler";

async function main() {
  const connection = createConnection();

  const worker = new Worker(
    CHECK_QUEUE,
    async (job) => processCheck(job.data.monitorId as number),
    { connection, concurrency: 5 }
  );

  worker.on("failed", (job, err) => {
    console.error(`Job ${job?.id} failed: ${err.message}`);
  });
  worker.on("error", (err) => console.error("Worker error", err));

  await syncSchedules();
  console.log("Worker running");

  const shutdown = async () => {
    console.log("Shutting down...");
    await worker.close();
    await closeQueue();
    await connection.quit();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});