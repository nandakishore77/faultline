import { Queue, QueueEvents, Worker } from "bullmq";
import IORedis from "ioredis";
import { executeProbeJob } from "../services/chaosExecutor.js";
import { normalizeServiceUrl } from "../utils/urls.js";

const QUEUE_NAME = "faultline-chaos-jobs";

export function getChaosWorkerUrls() {
  const rawList = process.env.CHAOS_ENGINE_URLS || process.env.CHAOS_ENGINE_URL || "http://127.0.0.1:8000";
  const urls = rawList
    .split(",")
    .map((u) => normalizeServiceUrl(u))
    .filter(Boolean);
  return urls.length > 0 ? urls : ["http://127.0.0.1:8000"];
}

let rrCursor = 0;
export function pickNextChaosWorker() {
  const urls = getChaosWorkerUrls();
  const chosen = urls[rrCursor % urls.length];
  rrCursor = (rrCursor + 1) % urls.length;
  return chosen;
}

// Local fallback worker pool state (used when REDIS_URL is not configured)
const localStats = {
  waiting: 0,
  active: 0,
  completed: 0,
  failed: 0,
  recentJobs: [],
};

const MAX_LOCAL_CONCURRENCY = 4;
const pendingLocalQueue = [];
let activeLocalCount = 0;

function recordLocalHistory(entry) {
  localStats.recentJobs.unshift(entry);
  if (localStats.recentJobs.length > 15) localStats.recentJobs.pop();
}

function pumpLocalQueue(io) {
  while (activeLocalCount < MAX_LOCAL_CONCURRENCY && pendingLocalQueue.length > 0) {
    const task = pendingLocalQueue.shift();
    localStats.waiting = pendingLocalQueue.length;
    activeLocalCount += 1;
    localStats.active = activeLocalCount;

    const workerUrl = pickNextChaosWorker();
    const startedAt = new Date().toISOString();

    executeProbeJob({
      runMongoId: task.payload.runMongoId,
      projectId: task.payload.projectId,
      workerUrl,
      probePayload: task.payload.probePayload,
      io,
    })
      .then((res) => {
        localStats.completed += 1;
        recordLocalHistory({
          jobId: task.jobId,
          runCode: task.payload.probePayload.runCode,
          workerUrl,
          state: "completed",
          startedAt,
          finishedAt: new Date().toISOString(),
        });
        task.resolve(res);
      })
      .catch((err) => {
        localStats.failed += 1;
        recordLocalHistory({
          jobId: task.jobId,
          runCode: task.payload.probePayload.runCode,
          workerUrl,
          state: "failed",
          error: err.message,
          startedAt,
          finishedAt: new Date().toISOString(),
        });
        task.reject(err);
      })
      .finally(() => {
        activeLocalCount -= 1;
        localStats.active = activeLocalCount;
        pumpLocalQueue(io);
      });
  }
}

// Optional BullMQ + Redis wiring
let redisConn = null;
let bullQueue = null;
let bullEvents = null;
let embeddedWorker = null;

export function initChaosQueue(io) {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    return { mode: "local-worker-pool" };
  }

  redisConn = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  bullQueue = new Queue(QUEUE_NAME, { connection: redisConn });
  bullEvents = new QueueEvents(QUEUE_NAME, { connection: redisConn.duplicate() });

  if (process.env.EMBEDDED_QUEUE_WORKER !== "false") {
    embeddedWorker = new Worker(
      QUEUE_NAME,
      async (job) => {
        const workerUrl = pickNextChaosWorker();
        return executeProbeJob({
          runMongoId: job.data.runMongoId,
          projectId: job.data.projectId,
          workerUrl,
          probePayload: job.data.probePayload,
          io,
        });
      },
      {
        connection: redisConn.duplicate(),
        concurrency: Number(process.env.QUEUE_CONCURRENCY || 4),
      }
    );
  }

  return { mode: "bullmq-redis" };
}

export async function enqueueChaosProbeJob(payload, io) {
  if (bullQueue && bullEvents) {
    const job = await bullQueue.add("chaos-probe", payload, {
      attempts: 2,
      backoff: { type: "exponential", delay: 500 },
      removeOnComplete: 50,
      removeOnFail: 50,
    });
    return {
      jobId: job.id,
      queueMode: "bullmq-redis",
      waitForResult: () => job.waitUntilFinished(bullEvents, 35000),
    };
  }

  const jobId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const waitPromise = new Promise((resolve, reject) => {
    pendingLocalQueue.push({ jobId, payload, resolve, reject });
    localStats.waiting = pendingLocalQueue.length;
    pumpLocalQueue(io);
  });

  return {
    jobId,
    queueMode: "local-worker-pool",
    waitForResult: () => waitPromise,
  };
}

export async function getQueueStatus() {
  const workerUrls = getChaosWorkerUrls();
  const workerHealth = await Promise.all(
    workerUrls.map(async (url, idx) => {
      try {
        const resp = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
        const body = resp.ok ? await resp.json() : {};
        return {
          name: `chaos-worker-${idx + 1}`,
          url,
          online: resp.ok,
          workerId: body.workerId || `worker-${idx + 1}`,
          version: body.version || "3.0.0",
        };
      } catch {
        return {
          name: `chaos-worker-${idx + 1}`,
          url,
          online: false,
          workerId: "offline",
        };
      }
    })
  );

  if (bullQueue) {
    const counts = await bullQueue.getJobCounts("waiting", "active", "completed", "failed");
    const jobs = await bullQueue.getJobs(["completed", "failed", "active", "waiting"], 0, 10, false);
    return {
      mode: "bullmq-redis",
      queueName: QUEUE_NAME,
      counts,
      workers: workerHealth,
      recentJobs: jobs.map((j) => ({
        jobId: j.id,
        runCode: j.data?.probePayload?.runCode,
        state: j.finishedOn ? (j.failedReason ? "failed" : "completed") : j.processedOn ? "active" : "waiting",
      })),
    };
  }

  return {
    mode: "local-worker-pool",
    queueName: QUEUE_NAME,
    counts: {
      waiting: localStats.waiting,
      active: localStats.active,
      completed: localStats.completed,
      failed: localStats.failed,
    },
    workers: workerHealth,
    recentJobs: localStats.recentJobs,
  };
}

export async function closeChaosQueue() {
  if (embeddedWorker) await embeddedWorker.close();
  if (bullEvents) await bullEvents.close();
  if (bullQueue) await bullQueue.close();
  if (redisConn) await redisConn.quit();
}
