import { buildApp } from "./app";
import { config } from "./config";
import { pool } from "./db";
import { closeQueue } from "./queue";

const server = buildApp().listen(config.port, () => {
  console.log(`API listening on :${config.port}`);
});

function shutdown() {
  console.log("Shutting down API...");
  // Stop taking new requests, let current ones finish, then close connections.
  server.close(async () => {
    await closeQueue();
    await pool.end();
    process.exit(0);
  });
  // Safety net if something hangs.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);