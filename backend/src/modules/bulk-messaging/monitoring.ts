// Operational visibility for Bulk Messaging: queue backlog, worker health,
// provider latency, delivery/bounce/complaint rates, SMS consumption + cost,
// retry statistics — and alert emails for the conditions an operator must
// act on (stalled delivery, no workers, provider outage, failure spikes,
// reputation-threatening bounce/complaint rates).
import os from 'os';
import { Prisma } from '@prisma/client';
import prisma from '../../prisma';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { getBulkQueue, QUEUE_NAMES, type BulkQueueName } from '../../config/queue';
import { getQueueRedis } from '../../config/redis';
import { sendEmail, wrapLayout, escapeHtml } from '../../utils/email/core';
import { configuredRate } from './rateLimiter';
import { getEmailProvider, getSmsProvider } from './providers';

// ── Worker heartbeats ───────────────────────────────────────────────────────
const HB_KEY = 'bulk:workers';
const HB_TTL_MS = 90_000;
export const workerId = `${os.hostname()}:${process.pid}`;
const startedAt = new Date().toISOString();

export async function heartbeat(mode: string): Promise<void> {
  const client = await getQueueRedis();
  if (!client) return;
  const info = JSON.stringify({ id: workerId, host: os.hostname(), pid: process.pid, mode, startedAt, rssMb: Math.round(process.memoryUsage().rss / 1e6), at: new Date().toISOString() });
  try {
    await client.zAdd(HB_KEY, { score: Date.now(), value: workerId });
    await client.set(`bulk:worker:${workerId}`, info, { PX: HB_TTL_MS });
    await client.zRemRangeByScore(HB_KEY, 0, Date.now() - HB_TTL_MS);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'bulk worker heartbeat failed');
  }
}

async function liveWorkers(): Promise<Array<Record<string, unknown>>> {
  const client = await getQueueRedis();
  if (!client) return [];
  try {
    const ids = await client.zRangeByScore(HB_KEY, Date.now() - HB_TTL_MS, '+inf');
    const raw = ids.length ? await client.mGet(ids.map((i) => `bulk:worker:${i}`)) : [];
    return raw.flatMap((r) => (r ? [JSON.parse(r) as Record<string, unknown>] : []));
  } catch {
    return [];
  }
}

// ── Stats ───────────────────────────────────────────────────────────────────
type ChannelStats = {
  sent: number; delivered: number; bounced: number; complained: number; failed: number;
  avgLatencyMs: number | null; p95LatencyMs: number | null; retried: number; extraAttempts: number;
};

async function channelStats(since: Date): Promise<Record<'EMAIL' | 'SMS', ChannelStats>> {
  const rows = await prisma.$queryRaw<Array<{
    channel: 'EMAIL' | 'SMS'; sent: bigint; delivered: bigint; bounced: bigint; complained: bigint; failed: bigint;
    avg_latency: number | null; p95_latency: number | null; retried: bigint; extra_attempts: bigint | null;
  }>>`
    SELECT c."channel",
      COUNT(*) FILTER (WHERE r."status" IN ('SENT','DELIVERED','BOUNCED','COMPLAINED')) AS sent,
      COUNT(*) FILTER (WHERE r."status" = 'DELIVERED') AS delivered,
      COUNT(*) FILTER (WHERE r."status" = 'BOUNCED') AS bounced,
      COUNT(*) FILTER (WHERE r."status" = 'COMPLAINED') AS complained,
      COUNT(*) FILTER (WHERE r."status" = 'FAILED') AS failed,
      AVG(r."latencyMs")::float AS avg_latency,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY r."latencyMs")::float AS p95_latency,
      COUNT(*) FILTER (WHERE r."attemptCount" > 1) AS retried,
      SUM(GREATEST(r."attemptCount" - 1, 0)) AS extra_attempts
    FROM "bulk_campaign_recipients" r
    JOIN "bulk_campaigns" c ON c."id" = r."campaignId"
    WHERE r."status" <> 'EXCLUDED' AND r."updatedAt" >= ${since}
    GROUP BY c."channel"`;
  const empty: ChannelStats = { sent: 0, delivered: 0, bounced: 0, complained: 0, failed: 0, avgLatencyMs: null, p95LatencyMs: null, retried: 0, extraAttempts: 0 };
  const out = { EMAIL: { ...empty }, SMS: { ...empty } };
  for (const r of rows) {
    out[r.channel] = {
      sent: Number(r.sent), delivered: Number(r.delivered), bounced: Number(r.bounced), complained: Number(r.complained), failed: Number(r.failed),
      avgLatencyMs: r.avg_latency == null ? null : Math.round(r.avg_latency), p95LatencyMs: r.p95_latency == null ? null : Math.round(r.p95_latency),
      retried: Number(r.retried), extraAttempts: Number(r.extra_attempts ?? 0),
    };
  }
  return out;
}

export function smsCostPerSegment(): number | null {
  const n = Number(env.SMS_COST_PER_SEGMENT_NPR);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function getOpsStats() {
  const since24h = new Date(Date.now() - 86_400_000);
  const since7d = new Date(Date.now() - 7 * 86_400_000);

  const queues: Record<string, Record<string, number> | null> = {};
  for (const name of ['bulkPrepare', 'bulkEmail', 'bulkSms', 'bulkWebhooks', 'bulkDeadLetter'] as BulkQueueName[]) {
    const q = getBulkQueue(name);
    queues[QUEUE_NAMES[name]] = q ? await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed').catch(() => null) : null;
  }

  const [day, week, backlog, smsUsage, active] = await Promise.all([
    channelStats(since24h),
    channelStats(since7d),
    prisma.bulkCampaignRecipient.groupBy({ by: ['status'], where: { status: { in: ['PENDING', 'SENDING'] } }, _count: { _all: true } }),
    prisma.$queryRaw<Array<{ segments: bigint | null }>>`
      SELECT SUM(c."smsSegments" * x.n) AS segments FROM "bulk_campaigns" c
      JOIN (SELECT "campaignId", COUNT(*) AS n FROM "bulk_campaign_recipients"
             WHERE "status" IN ('SENT','DELIVERED') AND "sentAt" >= ${since7d} GROUP BY "campaignId") x ON x."campaignId" = c."id"
      WHERE c."channel" = 'SMS'`,
    prisma.bulkCampaign.count({ where: { status: { in: ['VALIDATING', 'QUEUED', 'PROCESSING'] } } }),
  ]);
  const segments7d = Number(smsUsage[0]?.segments ?? 0);
  const price = smsCostPerSegment();
  const rate = (n: number, d: number) => (d > 0 ? n / d : null);

  return {
    mode: env.BULK_WORKER_MODE,
    queueEnabled: !!env.REDIS_QUEUE_URL,
    queues,
    workers: await liveWorkers(),
    activeCampaigns: active,
    backlog: Object.fromEntries(backlog.map((b) => [b.status, b._count._all])),
    providers: {
      email: getEmailProvider() ? { name: getEmailProvider()!.name, reportsDelivery: getEmailProvider()!.reportsDelivery, ratePerSec: configuredRate('EMAIL'), webhookConfigured: !!env.RESEND_WEBHOOK_SECRET } : null,
      sms: getSmsProvider() ? { name: getSmsProvider()!.name, reportsDelivery: getSmsProvider()!.reportsDelivery, ratePerSec: configuredRate('SMS') } : null,
    },
    last24h: day,
    last7d: {
      ...week,
      emailBounceRate: rate(week.EMAIL.bounced, week.EMAIL.sent),
      emailComplaintRate: rate(week.EMAIL.complained, week.EMAIL.sent),
      smsSegments: segments7d,
      smsCostNpr: price == null ? null : Math.round(segments7d * price * 100) / 100,
    },
  };
}

// ── Alerts ──────────────────────────────────────────────────────────────────
const memCooldown = new Map<string, number>();
const COOLDOWN_SEC = 60 * 60;

async function claimAlert(key: string): Promise<boolean> {
  const client = await getQueueRedis();
  if (client) {
    try { return (await client.set(`bulk:alert:${key}`, '1', { NX: true, EX: COOLDOWN_SEC })) === 'OK'; } catch { /* fall through */ }
  }
  const last = memCooldown.get(key) ?? 0;
  if (Date.now() - last < COOLDOWN_SEC * 1000) return false;
  memCooldown.set(key, Date.now());
  return true;
}

async function alert(key: string, title: string, details: Record<string, unknown>): Promise<void> {
  logger.error({ event: 'bulk.alert', alert: key, ...details }, `Bulk messaging alert: ${title}`);
  if (!(await claimAlert(key))) return;
  const rows = Object.entries(details).map(([k, v]) => `<tr><td style="padding:6px 12px;color:#6b7280;font-size:13px;">${escapeHtml(k)}</td><td style="padding:6px 12px;font-size:13px;color:#111827;">${escapeHtml(String(v))}</td></tr>`).join('');
  await sendEmail(env.ALERT_EMAIL, `⚠️ Kolab bulk messaging: ${title}`, wrapLayout(`
    <h2 style="color:#DC2626;font-size:20px;font-weight:700;margin:0 0 12px;">${escapeHtml(title)}</h2>
    <table cellpadding="0" cellspacing="0" style="border:1px solid #fecaca;border-radius:8px;">${rows}</table>
    <p style="color:#9ca3af;font-size:12px;margin:16px 0 0;">Admin → Bulk Messaging → Operations has live details. This alert repeats at most hourly.</p>
  `)).catch(() => {});
}

/** Run by the sweep each minute. */
export async function checkAlerts(): Promise<void> {
  const now = Date.now();

  // Delivery stalled: active campaign with pending work and no progress.
  const stalled = await prisma.bulkCampaign.findMany({
    where: { status: { in: ['VALIDATING', 'QUEUED', 'PROCESSING'] }, updatedAt: { lt: new Date(now - 15 * 60_000) } },
    select: { id: true, title: true, status: true, pendingCount: true, updatedAt: true }, take: 5,
  });
  if (stalled.length) {
    await alert('stalled', 'Campaign delivery is stalled', {
      campaigns: stalled.map((c) => `${c.title} (${c.status}, ${c.pendingCount} pending, idle since ${c.updatedAt.toISOString()})`).join('; '),
      hint: env.BULK_WORKER_MODE === 'external' ? 'Check that the bulk worker service is running' : 'Check API logs and REDIS_QUEUE_URL',
    });
  }

  // No workers while work is waiting (external mode only — inline runs in the API).
  if (env.BULK_WORKER_MODE === 'external' && env.REDIS_QUEUE_URL) {
    const active = await prisma.bulkCampaign.count({ where: { status: { in: ['VALIDATING', 'QUEUED', 'PROCESSING'] } } });
    if (active && !(await liveWorkers()).length) await alert('no-workers', 'No bulk workers are running', { activeCampaigns: active });
  }

  // Provider/config outage stopped a campaign recently.
  const outages = await prisma.bulkCampaign.findMany({
    where: { status: 'FAILED', lastError: { not: null }, completedAt: { gte: new Date(now - 15 * 60_000) } },
    select: { title: true, channel: true, lastError: true }, take: 3,
  });
  if (outages.length) {
    await alert('provider-outage', 'A campaign stopped on a provider error', { errors: outages.map((o) => `${o.channel} "${o.title}": ${o.lastError}`).join('; ') });
  }

  // Failure spike over the last 15 minutes.
  const recent = await prisma.bulkCampaignRecipient.groupBy({
    by: ['status'], where: { updatedAt: { gte: new Date(now - 15 * 60_000) }, status: { in: ['SENT', 'DELIVERED', 'FAILED'] } }, _count: { _all: true },
  });
  const failed = recent.find((r) => r.status === 'FAILED')?._count._all ?? 0;
  const total = recent.reduce((a, r) => a + r._count._all, 0);
  if (failed >= 20 && failed / total > 0.3) await alert('failure-spike', 'High failure rate on bulk sends', { failed, attempted: total, window: '15 minutes' });

  // Sender reputation: bounce > 5% or complaints > 0.3% over 7 days.
  const week = (await channelStats(new Date(now - 7 * 86_400_000))).EMAIL;
  if (week.sent >= 100) {
    if (week.bounced / week.sent > 0.05) await alert('bounce-rate', 'Email bounce rate above 5%', { bounced: week.bounced, sent: week.sent });
    if (week.complained / week.sent > 0.003) await alert('complaint-rate', 'Email complaint rate above 0.3%', { complaints: week.complained, sent: week.sent });
  }
}

export type { Prisma };
