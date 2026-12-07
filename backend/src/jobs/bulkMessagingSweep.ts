import cron from 'node-cron';
import type { ScheduledTask } from 'node-cron';
import prisma from '../prisma';
import { logger } from '../config/logger';
import { withJobLock } from '../utils/jobLock';
import { enqueueDispatch, enqueuePrepare } from '../queues/bulkMessagingQueue';
import { checkAlerts } from '../modules/bulk-messaging/monitoring';
import { QUOTA_PROBE_MS, lastErrorCode } from '../modules/bulk-messaging/dispatcher';

// Bulk Messaging safety net, once a minute, single runner across instances:
//  - scheduled campaigns that are due → preparation
//  - preparation that stalled (worker crash, lost job) → re-queued
//  - QUEUED/PROCESSING campaigns with no progress → delivery re-queued (this
//    is also how delivery continues when there is no queue Redis at all)
//  - campaigns auto-paused on a provider sending quota → resumed after the
//    probe interval (a still-exhausted quota just pauses them again)
//  - operational alerts
// Re-driving is always safe: preparation is idempotent and delivery claims
// rows under SKIP LOCKED behind a per-campaign lock.
const STALE_PREPARE_MS = 5 * 60_000;
const STALE_DISPATCH_MS = 2 * 60_000;

export async function runBulkMessagingSweep(): Promise<void> {
  const now = Date.now();
  const [due, stuckPrep, stalled] = await Promise.all([
    prisma.bulkCampaign.findMany({ where: { status: 'SCHEDULED', scheduledAt: { lte: new Date(now) } }, select: { id: true }, take: 50 }),
    prisma.bulkCampaign.findMany({ where: { status: 'VALIDATING', updatedAt: { lt: new Date(now - STALE_PREPARE_MS) } }, select: { id: true }, take: 50 }),
    prisma.bulkCampaign.findMany({ where: { status: { in: ['QUEUED', 'PROCESSING'] }, updatedAt: { lt: new Date(now - STALE_DISPATCH_MS) } }, select: { id: true, channel: true }, take: 50 }),
  ]);
  for (const c of due) await enqueuePrepare(c.id);
  // A fresh job id: the original prepare job may still exist (failed) in Redis.
  for (const c of stuckPrep) await enqueuePrepare(c.id, { attemptTag: `sweep${Math.floor(now / 60_000)}` });
  for (const c of stalled) {
    // Touch first so the next tick doesn't re-queue while this one is waiting.
    await prisma.bulkCampaign.update({ where: { id: c.id }, data: { updatedAt: new Date() } });
    await enqueueDispatch(c.channel, c.id);
  }
  const quotaResumed = await resumeQuotaPaused(now);
  if (due.length || stuckPrep.length || stalled.length || quotaResumed) {
    logger.info({ event: 'bulk.sweep', due: due.length, stuckPrep: stuckPrep.length, stalled: stalled.length, quotaResumed }, 'bulk sweep re-drove campaigns');
  }
  await checkAlerts();
}

async function resumeQuotaPaused(now: number): Promise<number> {
  const paused = await prisma.bulkCampaign.findMany({
    where: { status: 'PAUSED', OR: Object.keys(QUOTA_PROBE_MS).map((code) => ({ lastError: { startsWith: `${code}:` } })) },
    select: { id: true, channel: true, pausedAt: true, lastError: true },
    take: 50,
  });
  let resumed = 0;
  for (const c of paused) {
    const probeMs = QUOTA_PROBE_MS[lastErrorCode(c.lastError) ?? ''];
    if (!probeMs || (c.pausedAt && now - c.pausedAt.getTime() < probeMs)) continue;
    // Guarded on the same pausedAt: an admin action in between wins.
    const r = await prisma.bulkCampaign.updateMany({
      where: { id: c.id, status: 'PAUSED', pausedAt: c.pausedAt },
      data: { status: 'QUEUED', pausedAt: null, lastError: null },
    });
    if (!r.count) continue;
    await enqueueDispatch(c.channel, c.id);
    resumed++;
  }
  return resumed;
}

let task: ScheduledTask | null = null;

export function startBulkMessagingSweep(): void {
  if (task) return;
  task = cron.schedule('* * * * *', () => {
    void withJobLock('bulk-messaging-sweep', 120, runBulkMessagingSweep)
      .catch((err) => logger.error({ err }, 'bulk messaging sweep failed'));
  });
}

export function stopBulkMessagingSweep(): void {
  task?.stop();
  task = null;
}
