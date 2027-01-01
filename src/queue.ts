import { Queue } from "bullmq";
import IORedis from "ioredis";
import { config } from "./config";

export const CHECK_QUEUE = "monitor-checks";
export const RETENTION_JOB = "retention";

// BullMQ workers need maxRetriesPerRequest: null on their Redis connection.
export function createConnection(): IORedis {
  return new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
}

let connection: IORedis | undefined;
let queue: Queue | undefined;

// Created lazily, so importing this file never opens a connection.
export function getCheckQueue(): Queue {
  if (!queue) {
    connection = createConnection();
    queue = new Queue(CHECK_QUEUE, { connection });
  }
  return queue;
}

export async function closeQueue(): Promise<void> {
  await queue?.close();
  await connection?.quit();
  queue = undefined;
  connection = undefined;
}