import "dotenv/config";
import mongoose from "mongoose";
import IORedis from "ioredis";
import { Worker } from "bullmq";
import { executeProbeJob } from "./services/chaosExecutor.js";
import { pickNextChaosWorker } from "./queue/chaosQueue.js";

const MONGODB_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/faultline";
const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
const CONCURRENCY = Number(process.env.QUEUE_CONCURRENCY || 4);

async function startWorker() {
  await mongoose.connect(MONGODB_URI);
  const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });

  const worker = new Worker(
    "faultline-chaos-jobs",
    async (job) => {
      const workerUrl = pickNextChaosWorker();
      console.log(`[Worker] Executing ${job.data?.probePayload?.runCode} via ${workerUrl}`);
      return executeProbeJob({
        runMongoId: job.data.runMongoId,
        projectId: job.data.projectId,
        workerUrl,
        probePayload: job.data.probePayload,
        io: null,
      });
    },
    { connection, concurrency: CONCURRENCY }
  );

  worker.on("completed", (job) => {
    console.log(`[Worker] Completed job #${job.id}`);
  });
  worker.on("failed", (job, err) => {
    console.error(`[Worker] Job #${job?.id} failed:`, err.message);
  });

  console.log(`FaultLine BullMQ worker listening (concurrency=${CONCURRENCY})`);
}

startWorker().catch((err) => {
  console.error("Worker startup error:", err);
  process.exit(1);
});
