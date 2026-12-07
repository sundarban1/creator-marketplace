import { Queue, type DefaultJobOptions } from 'bullmq';
import IORedis from 'ioredis';
import { env } from './env';
import { logger } from './logger';

// BullMQ job queues, running on the durable non-evicting queue Redis
// (REDIS_QUEUE_URL / kolab-queue). Entirely optional: when the URL is unset,
// getPushQueue() returns null, every enqueue helper returns false, and the
// caller does the work inline exactly as it does today.
//
// BullMQ requires its own ioredis connection (not the shared node-redis client
// in config/redis.ts) with `maxRetriesPerRequest: null` — a hard requirement
// for the blocking commands workers issue. Queue and Worker each get their own.

/** A fresh ioredis connection for BullMQ, or null when REDIS_QUEUE_URL is unset. */
export function createQueueConnection(): IORedis | null {
  if (!env.REDIS_QUEUE_URL) return null;
  const conn = new IORedis(env.REDIS_QUEUE_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
  conn.on('error', (err) => logger.warn({ err: err.message }, 'BullMQ Redis connection error'));
  return conn;
}

export const QUEUE_NAMES = {
  push: 'push-notifications',
  // Bulk Messaging — one queue per stage so a slow/failing provider on one
  // channel never backs up the others. Jobs carry only ids; recipient and
  // delivery state lives in Postgres (modules/bulk-messaging).
  bulkPrepare: 'bulk-prepare',
  bulkEmail: 'bulk-email',
  bulkSms: 'bulk-sms',
  bulkWebhooks: 'bulk-webhooks',
  // Jobs that exhausted their retries, kept for inspection/replay.
  bulkDeadLetter: 'bulk-dead-letter',
} as const;

export type BulkQueueName = 'bulkPrepare' | 'bulkEmail' | 'bulkSms' | 'bulkWebhooks' | 'bulkDeadLetter';

let pushQueue: Queue | null = null;
const bulkQueues = new Map<BulkQueueName, Queue>();

const BULK_JOB_DEFAULTS: Record<BulkQueueName, DefaultJobOptions> = {
  bulkPrepare: { attempts: 5, backoff: { type: 'exponential', delay: 15_000 }, removeOnComplete: { count: 500 }, removeOnFail: { count: 1000 } },
  bulkEmail: { attempts: 3, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: { count: 1000 }, removeOnFail: { count: 1000 } },
  bulkSms: { attempts: 3, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: { count: 1000 }, removeOnFail: { count: 1000 } },
  bulkWebhooks: { attempts: 8, backoff: { type: 'exponential', delay: 5_000 }, removeOnComplete: { count: 2000 }, removeOnFail: { count: 2000 } },
  // Bounded: the newest 5000 dead jobs (and 30 days) are kept.
  bulkDeadLetter: { attempts: 1, removeOnComplete: { count: 5000, age: 30 * 86_400 }, removeOnFail: { count: 5000, age: 30 * 86_400 } },
};

/** Lazily-created Bulk Messaging queue. Null when REDIS_QUEUE_URL is unset. */
export function getBulkQueue(name: BulkQueueName): Queue | null {
  if (!env.REDIS_QUEUE_URL) return null;
  const existing = bulkQueues.get(name);
  if (existing) return existing;
  const connection = createQueueConnection();
  if (!connection) return null;
  const q = new Queue(QUEUE_NAMES[name], { connection, defaultJobOptions: BULK_JOB_DEFAULTS[name] });
  bulkQueues.set(name, q);
  return q;
}

/** Lazily-created push-notification queue. Null when REDIS_QUEUE_URL is unset. */
export function getPushQueue(): Queue | null {
  if (!env.REDIS_QUEUE_URL) return null;
  if (pushQueue) return pushQueue;
  const connection = createQueueConnection();
  if (!connection) return null;
  pushQueue = new Queue(QUEUE_NAMES.push, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 500 },
    },
  });
  return pushQueue;
}

/** Close queue resources on shutdown. Safe to call when nothing was created. */
export async function closeQueues(): Promise<void> {
  if (pushQueue) {
    await pushQueue.close().catch(() => {});
    pushQueue = null;
  }
  await Promise.all([...bulkQueues.values()].map((q) => q.close().catch(() => {})));
  bulkQueues.clear();
}
