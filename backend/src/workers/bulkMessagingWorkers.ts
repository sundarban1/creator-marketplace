import { Worker, type Job } from 'bullmq';
import { QUEUE_NAMES, createQueueConnection, getBulkQueue } from '../config/queue';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { reportError, LogEvent } from '../config/observability';
import prisma from '../prisma';
import { processCampaign, stopDispatching } from '../modules/bulk-messaging/dispatcher';
import { failPreparation, prepareCampaign } from '../modules/bulk-messaging/preparation';
import { processResendEvent } from '../modules/bulk-messaging/webhooks';
import { heartbeat } from '../modules/bulk-messaging/monitoring';
import { enqueueDispatch, type BulkDispatchJob, type BulkPrepareJob, type BulkWebhookJob } from '../queues/bulkMessagingQueue';
import { startBulkMessagingSweep, stopBulkMessagingSweep } from '../jobs/bulkMessagingSweep';

// Bulk Messaging workers: one BullMQ Worker per stage queue. Runs either in
// the API process (BULK_WORKER_MODE=inline) or in the standalone
// `npm run worker:bulk` process (src/bulkWorker.ts), which can be scaled to
// any number of instances — rows are claimed with SKIP LOCKED and the
// provider send rate is capped globally in Redis, so more workers add
// parallelism across campaigns without breaking rate limits or exactly-once.

const workers: Worker[] = [];
let hbTimer: NodeJS.Timeout | null = null;

const intEnv = (raw: string | undefined, fallback: number, max: number) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

async function deadLetter(queue: string, job: Job | undefined, err: Error): Promise<void> {
  if (!job) return;
  const exhausted = job.attemptsMade >= (job.opts.attempts ?? 1);
  if (!exhausted) return;
  const dlq = getBulkQueue('bulkDeadLetter');
  await dlq?.add('dead', { queue, jobId: job.id, name: job.name, data: job.data, error: err.message, failedAt: new Date().toISOString() }).catch(() => {});
  logger.error({ event: 'bulk.job.dead_letter', queue, jobId: job.id, err: err.message }, 'bulk job moved to dead-letter queue');
  if (queue === QUEUE_NAMES.bulkPrepare) await failPreparation((job.data as BulkPrepareJob).campaignId, err.message).catch(() => {});
}

function attach(worker: Worker, queue: string): Worker {
  worker.on('completed', (job) => {
    const durationMs = job.finishedOn && job.processedOn ? job.finishedOn - job.processedOn : undefined;
    logger.info({ event: LogEvent.JOB_COMPLETED, queue, jobId: job.id, attempt: job.attemptsMade, durationMs }, 'bulk job completed');
  });
  worker.on('failed', (job, err) => {
    reportError(err, { event: LogEvent.JOB_FAILED, queue, jobId: job?.id, name: job?.name, attempt: job?.attemptsMade });
    void deadLetter(queue, job, err);
  });
  worker.on('stalled', (jobId) => logger.warn({ event: 'bulk.job.stalled', queue, jobId }, 'bulk job stalled — will be retried'));
  worker.on('error', (err) => logger.warn({ err: err.message, queue }, 'bulk worker error'));
  workers.push(worker);
  return worker;
}

async function dispatchProcessor(job: Job<BulkDispatchJob>): Promise<void> {
  const out = await processCampaign(job.data.campaignId);
  if (out.state !== 'more') return;
  const c = await prisma.bulkCampaign.findUnique({ where: { id: job.data.campaignId }, select: { channel: true } });
  if (c) await enqueueDispatch(c.channel, job.data.campaignId, out.delayMs);
}

/** Start all Bulk Messaging workers + the sweep. No-op without REDIS_QUEUE_URL (the sweep still runs). */
export function startBulkMessagingWorkers(mode: 'inline' | 'external'): void {
  startBulkMessagingSweep();
  if (!env.REDIS_QUEUE_URL) {
    logger.warn('Bulk messaging: REDIS_QUEUE_URL unset — campaigns run in-process via the sweep (dev only)');
    return;
  }
  const opts = (concurrency: number) => {
    const connection = createQueueConnection()!;
    // A dispatch job runs for up to ~4 minutes; BullMQ renews the lock while
    // it's alive, and a crashed worker's job is re-delivered as stalled.
    return { connection, concurrency, lockDuration: 60_000, maxStalledCount: 3 };
  };

  attach(new Worker<BulkPrepareJob>(QUEUE_NAMES.bulkPrepare, async (job) => {
    const ready = await prepareCampaign(job.data.campaignId);
    if (!ready) return;
    const c = await prisma.bulkCampaign.findUnique({ where: { id: job.data.campaignId }, select: { channel: true } });
    if (c) await enqueueDispatch(c.channel, job.data.campaignId);
  }, opts(2)), QUEUE_NAMES.bulkPrepare);

  attach(new Worker<BulkDispatchJob>(QUEUE_NAMES.bulkEmail, dispatchProcessor, opts(intEnv(env.BULK_EMAIL_CONCURRENCY, 2, 20))), QUEUE_NAMES.bulkEmail);
  attach(new Worker<BulkDispatchJob>(QUEUE_NAMES.bulkSms, dispatchProcessor, opts(intEnv(env.BULK_SMS_CONCURRENCY, 2, 20))), QUEUE_NAMES.bulkSms);
  attach(new Worker<BulkWebhookJob>(QUEUE_NAMES.bulkWebhooks, async (job) => processResendEvent(job.data.event), opts(5)), QUEUE_NAMES.bulkWebhooks);

  void heartbeat(mode);
  hbTimer = setInterval(() => void heartbeat(mode), 30_000);
  hbTimer.unref();
  logger.info({ mode }, 'Bulk messaging workers started');
}

/** Graceful stop: in-flight sends finish their current message, then hand back. */
export async function stopBulkMessagingWorkers(): Promise<void> {
  stopDispatching();
  stopBulkMessagingSweep();
  if (hbTimer) clearInterval(hbTimer);
  await Promise.all(workers.map((w) => w.close().catch(() => {})));
  workers.length = 0;
}
