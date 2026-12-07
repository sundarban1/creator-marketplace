// Bulk campaign delivery. Postgres is the source of truth; queue jobs and the
// sweep only decide WHEN this runs.
//
// Exactly-once-per-attempt, even with several worker instances:
//   1. claimBatch() flips up to BATCH PENDING rows to SENDING in a single
//      UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) — two workers can
//      never claim the same row.
//   2. Each claimed row is sent once, then moved to SENT / PENDING (bounded
//      retry with exponential backoff) / FAILED. SENT, DELIVERED, BOUNCED and
//      COMPLAINED rows are never claimed again; "Retry failed" only touches
//      FAILED rows with a retryable error code.
//   3. A row stuck in SENDING (process died mid-send) is the one ambiguous
//      case. On a provider with idempotency keys (Resend) it is re-sent with
//      the SAME key, so the provider drops it if the first attempt got
//      through. Otherwise (SMS gateways, SMTP) it becomes FAILED /
//      OUTCOME_UNKNOWN and is never re-sent automatically.
// A per-campaign job lock (utils/jobLock.ts) keeps one runner per campaign;
// different campaigns run on different workers in parallel. The provider
// request rate is capped globally by rateLimiter.ts, not by worker count.
import type { BulkCampaign } from '@prisma/client';
import prisma from '../../prisma';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { withJobLock } from '../../utils/jobLock';
import { escapeHtml } from '../../utils/email/core';
import { renderBulkEmail, personalize } from './emailContent';
import { oneClickUnsubscribeUrl, unsubscribePageUrl } from './unsubscribe';
import { getEmailProvider, getProvider, getSmsProvider, type ProviderResult } from './providers';
import { acquireSendSlot } from './rateLimiter';

const LOCK_TTL_SEC = 10 * 60;
const RUN_BUDGET_MS = 4 * 60_000;
export const STALE_SENDING_MS = 10 * 60_000;
export const MAX_AUTO_ATTEMPTS = 3;
export const ACTIVE_STATUSES = ['QUEUED', 'PROCESSING'] as const;

export function batchSize(): number {
  const n = Number(env.BULK_BATCH_SIZE);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 500) : 25;
}

/** Codes "Retry failed" must not touch: retrying can't help, or could double-send. */
export const NON_RETRYABLE_CODES = [
  'INVALID_DESTINATION', 'MISSING_EMAIL', 'MISSING_DESTINATION', 'OUTCOME_UNKNOWN',
  'VALIDATION_ERROR', 'INVALID_PARAMETER', 'MISSING_REQUIRED_FIELD', 'SMTP_REJECTED', 'PROVIDER_SUPPRESSED',
];

/**
 * Provider sending-quota errors. Unlike other fatal errors these fix
 * themselves, so the campaign is PAUSED (not FAILED) with its unsent
 * recipients left PENDING, and the sweep re-tries it after the probe interval:
 * one send attempt — if the quota is still exhausted it simply pauses again.
 * Re-sends reuse the same idempotency key, so nobody gets a duplicate.
 */
export const QUOTA_PROBE_MS: Record<string, number> = {
  DAILY_QUOTA_EXCEEDED: 30 * 60_000,
  MONTHLY_QUOTA_EXCEEDED: 6 * 60 * 60_000,
};
export const isQuotaCode = (code: string | null | undefined): boolean => !!code && code in QUOTA_PROBE_MS;
/** Code at the head of a campaign's lastError ("CODE: message"), if any. */
export const lastErrorCode = (lastError: string | null | undefined): string | null => lastError?.match(/^([A-Z_]+):/)?.[1] ?? null;

export const backoffMs = (attempt: number) => 30_000 * 2 ** Math.max(0, attempt - 1); // 30s, 60s, 120s…

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Set on SIGTERM so long runs hand back quickly (their work resumes from
// Postgres on the next job) instead of blocking a graceful shutdown.
let stopping = false;
export function stopDispatching(): void { stopping = true; }

type Claimed = { id: string; userId: string | null; name: string | null; destination: string | null; attemptCount: number };

async function claimBatch(campaignId: string, limit: number): Promise<Claimed[]> {
  return prisma.$queryRaw<Claimed[]>`
    UPDATE "bulk_campaign_recipients" AS r
       SET "status" = 'SENDING', "lockedAt" = now(), "attemptCount" = r."attemptCount" + 1, "updatedAt" = now()
     WHERE r."id" IN (
       SELECT "id" FROM "bulk_campaign_recipients"
        WHERE "campaignId" = ${campaignId}
          AND "status" = 'PENDING'
          AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now())
        ORDER BY "createdAt", "id"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED)
    RETURNING r."id", r."userId", r."name", r."destination", r."attemptCount"`;
}

/** Rows left in SENDING by a crashed run (see header, point 3). */
export async function recoverStaleSending(campaign: Pick<BulkCampaign, 'id' | 'channel'>, olderThanMs = STALE_SENDING_MS): Promise<number> {
  const where = { campaignId: campaign.id, status: 'SENDING' as const, lockedAt: { lt: new Date(Date.now() - olderThanMs) } };
  if (getProvider(campaign.channel)?.supportsIdempotency) {
    // Attempt undone → the next claim re-uses the same attempt number and so
    // the same provider idempotency key.
    const r = await prisma.bulkCampaignRecipient.updateMany({ where, data: { status: 'PENDING', attemptCount: { decrement: 1 }, lockedAt: null } });
    return r.count;
  }
  const r = await prisma.bulkCampaignRecipient.updateMany({
    where,
    data: {
      status: 'FAILED', lockedAt: null, failedAt: new Date(), errorCode: 'OUTCOME_UNKNOWN',
      errorMessage: 'Sending was interrupted; the provider may already have accepted it. Not re-sent, to avoid a duplicate.',
    },
  });
  if (r.count) logger.warn({ campaignId: campaign.id, count: r.count }, 'bulk: interrupted sends marked OUTCOME_UNKNOWN');
  return r.count;
}

/** Recompute the campaign's counters from its recipient rows (one grouped query). */
export async function refreshCounts(campaignId: string) {
  const groups = await prisma.bulkCampaignRecipient.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } });
  const n = (s: string) => groups.find((g) => g.status === s)?._count._all ?? 0;
  const counts = {
    totalRecipients: groups.reduce((a, g) => a + (g.status === 'EXCLUDED' ? 0 : g._count._all), 0),
    excludedCount: n('EXCLUDED'),
    sentCount: n('SENT') + n('DELIVERED') + n('BOUNCED') + n('COMPLAINED'),
    deliveredCount: n('DELIVERED'),
    bouncedCount: n('BOUNCED') + n('COMPLAINED'),
    failedCount: n('FAILED'),
    pendingCount: n('PENDING') + n('SENDING'),
  };
  await prisma.bulkCampaign.update({ where: { id: campaignId }, data: counts });
  return counts;
}

async function finalize(campaignId: string): Promise<void> {
  const c = await refreshCounts(campaignId);
  if (c.pendingCount > 0) return;
  const status = c.failedCount === 0 ? 'COMPLETED' : c.sentCount === 0 ? 'FAILED' : 'COMPLETED_WITH_ERRORS';
  const r = await prisma.bulkCampaign.updateMany({ where: { id: campaignId, status: { in: [...ACTIVE_STATUSES] } }, data: { status, completedAt: new Date() } });
  if (r.count) logger.info({ event: 'bulk.campaign.finished', campaignId, status, ...c }, 'bulk campaign finished');
}

const UNSUB_PLACEHOLDER = '__KOLAB_UNSUBSCRIBE_URL__';

type PreparedEmail = (r: Claimed) => { subject: string; html: string; headers: Record<string, string> };

// Rendered once per campaign version and reused across batches/jobs in this
// process. Keyed by updatedAt too, so an edit can never serve stale HTML.
const templateCache = new Map<string, PreparedEmail>();
const TEMPLATE_CACHE_MAX = 20;

function prepareEmail(c: BulkCampaign): PreparedEmail {
  const key = `${c.id}:${c.updatedAt.getTime()}`;
  const cached = templateCache.get(key);
  if (cached) return cached;
  const rendered = renderBulkEmail({
    subject: c.subject ?? c.title, bodyHtml: c.content, purpose: c.purpose,
    unsubscribeUrl: c.purpose === 'MARKETING' ? UNSUB_PLACEHOLDER : null,
  });
  const fn: PreparedEmail = (r) => {
    let html = personalize(rendered.html, r.name, 'html');
    const headers: Record<string, string> = {};
    if (c.purpose === 'MARKETING' && r.userId) {
      html = html.split(escapeHtml(UNSUB_PLACEHOLDER)).join(escapeHtml(unsubscribePageUrl(r.userId, 'EMAIL')));
      const oneClick = oneClickUnsubscribeUrl(r.userId, 'EMAIL');
      if (oneClick) {
        headers['List-Unsubscribe'] = `<${oneClick}>`;
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
      }
    }
    return { subject: personalize(rendered.subject, r.name, 'text'), html, headers };
  };
  if (templateCache.size >= TEMPLATE_CACHE_MAX) templateCache.delete(templateCache.keys().next().value!);
  templateCache.set(key, fn);
  return fn;
}

const NO_PROVIDER: ProviderResult = { ok: false, code: 'NO_PROVIDER', message: 'No provider configured for this channel', retryable: false, fatal: true };

async function deliver(c: BulkCampaign, r: Claimed, emailFor: PreparedEmail | null): Promise<{ res: ProviderResult; provider: string | null; latencyMs: number | null }> {
  if (!r.destination) {
    return { res: { ok: false, code: 'MISSING_DESTINATION', message: 'No destination', retryable: false, fatal: false }, provider: null, latencyMs: null };
  }
  const provider = c.channel === 'EMAIL' ? getEmailProvider() : getSmsProvider();
  if (!provider) return { res: NO_PROVIDER, provider: null, latencyMs: null };
  await acquireSendSlot(c.channel);
  const t0 = Date.now();
  let res: ProviderResult;
  if (c.channel === 'EMAIL') {
    const email = emailFor!(r);
    res = await getEmailProvider()!.send({
      to: r.destination, subject: email.subject, html: email.html, headers: email.headers,
      tags: [{ name: 'source', value: 'bulk' }, { name: 'campaign_id', value: c.id }],
      idempotencyKey: `kolab-bulk-${r.id}-${r.attemptCount}`,
    });
  } else {
    res = await getSmsProvider()!.send(r.destination, c.content, { unicode: c.smsEncoding === 'UCS-2' });
  }
  return { res, provider: provider.name, latencyMs: Date.now() - t0 };
}

/** Persist one outcome. Returns true when the whole campaign must stop. */
async function applyResult(c: BulkCampaign, r: Claimed, out: Awaited<ReturnType<typeof deliver>>): Promise<boolean> {
  const { res, provider, latencyMs } = out;
  const now = new Date();
  if (res.ok) {
    await prisma.bulkCampaignRecipient.updateMany({
      where: { id: r.id, status: 'SENDING' },
      data: { status: 'SENT', provider, providerMessageId: res.messageId, sentAt: now, latencyMs, lockedAt: null, errorCode: null, errorMessage: null, nextAttemptAt: null },
    });
    return false;
  }
  const errorMessage = res.message.slice(0, 500);
  logger.warn({ event: 'bulk.send.failed', campaignId: c.id, recipientId: r.id, provider, code: res.code, retryable: res.retryable, fatal: res.fatal, attempt: r.attemptCount, latencyMs }, 'bulk send failed');
  if (res.fatal) {
    // Not this recipient's fault: put it back untouched and stop the campaign.
    await prisma.bulkCampaignRecipient.updateMany({ where: { id: r.id, status: 'SENDING' }, data: { status: 'PENDING', attemptCount: { decrement: 1 }, lockedAt: null } });
    if (isQuotaCode(res.code)) {
      const which = res.code === 'MONTHLY_QUOTA_EXCEEDED' ? 'Monthly' : 'Daily';
      await prisma.bulkCampaign.updateMany({
        where: { id: c.id, status: { in: [...ACTIVE_STATUSES] } },
        data: {
          status: 'PAUSED', pausedAt: now,
          lastError: `${res.code}: ${which} email quota reached. Email delivery is paused and will resume automatically when sending capacity is available. (${errorMessage})`,
        },
      });
      logger.warn({ event: 'bulk.campaign.quota_paused', campaignId: c.id, provider, code: res.code }, 'bulk campaign paused — provider sending quota reached');
      return true;
    }
    await prisma.bulkCampaign.updateMany({
      where: { id: c.id, status: { in: [...ACTIVE_STATUSES] } },
      data: { status: 'FAILED', lastError: `${res.code}: ${errorMessage}`, completedAt: now },
    });
    logger.error({ event: 'bulk.campaign.provider_error', campaignId: c.id, provider, code: res.code }, 'bulk campaign stopped — provider/configuration error');
    return true;
  }
  if (res.retryable && r.attemptCount < MAX_AUTO_ATTEMPTS) {
    await prisma.bulkCampaignRecipient.updateMany({
      where: { id: r.id, status: 'SENDING' },
      data: { status: 'PENDING', provider, latencyMs, lockedAt: null, errorCode: res.code, errorMessage, nextAttemptAt: new Date(now.getTime() + backoffMs(r.attemptCount)) },
    });
    return false;
  }
  await prisma.bulkCampaignRecipient.updateMany({
    where: { id: r.id, status: 'SENDING' },
    data: { status: 'FAILED', provider, latencyMs, lockedAt: null, errorCode: res.code, errorMessage, failedAt: now, nextAttemptAt: null },
  });
  return false;
}

export type RunOutcome = { state: 'done' } | { state: 'more'; delayMs: number } | { state: 'locked' };

async function run(campaignId: string, budgetMs: number): Promise<RunOutcome> {
  const startedAt = Date.now();
  const c = await prisma.bulkCampaign.findUnique({ where: { id: campaignId } });
  if (!c || !(ACTIVE_STATUSES as readonly string[]).includes(c.status)) return { state: 'done' };
  if (c.status === 'QUEUED') {
    await prisma.bulkCampaign.updateMany({ where: { id: c.id, status: 'QUEUED' }, data: { status: 'PROCESSING', startedAt: c.startedAt ?? new Date() } });
  }
  await recoverStaleSending(c);

  let emailFor: PreparedEmail | null = null;
  if (c.channel === 'EMAIL') {
    try {
      emailFor = prepareEmail(c);
    } catch (err) {
      await prisma.bulkCampaign.update({ where: { id: c.id }, data: { status: 'FAILED', lastError: err instanceof Error ? err.message : 'Could not render email', completedAt: new Date() } });
      return { state: 'done' };
    }
  }

  const size = batchSize();
  while (Date.now() - startedAt < budgetMs && !stopping) {
    const current = await prisma.bulkCampaign.findUnique({ where: { id: c.id }, select: { status: true } });
    if (!current || !(ACTIVE_STATUSES as readonly string[]).includes(current.status)) {
      // Paused or cancelled between batches — nothing claimed is left behind.
      await refreshCounts(c.id);
      return { state: 'done' };
    }

    const batch = await claimBatch(c.id, size);
    if (!batch.length) {
      const next = await prisma.bulkCampaignRecipient.findFirst({
        where: { campaignId: c.id, status: 'PENDING' }, orderBy: { nextAttemptAt: 'asc' }, select: { nextAttemptAt: true },
      });
      if (!next) { await finalize(c.id); return { state: 'done' }; }
      const wait = Math.max(1_000, (next.nextAttemptAt?.getTime() ?? Date.now()) - Date.now());
      if (Date.now() - startedAt + wait > budgetMs || wait > 10_000) { await refreshCounts(c.id); return { state: 'more', delayMs: wait }; }
      await sleep(wait);
      continue;
    }

    for (let i = 0; i < batch.length; i++) {
      const r = batch[i]!;
      let out: Awaited<ReturnType<typeof deliver>>;
      try {
        out = await deliver(c, r, emailFor);
      } catch (err) {
        out = { res: { ok: false, code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err), retryable: true, fatal: false }, provider: null, latencyMs: null };
      }
      if (await applyResult(c, r, out)) {
        const rest = batch.slice(i + 1).map((x) => x.id);
        if (rest.length) {
          await prisma.bulkCampaignRecipient.updateMany({ where: { id: { in: rest }, status: 'SENDING' }, data: { status: 'PENDING', attemptCount: { decrement: 1 }, lockedAt: null } });
        }
        await refreshCounts(c.id);
        return { state: 'done' };
      }
    }
    await refreshCounts(c.id);
  }
  return { state: 'more', delayMs: 0 };
}

/** Work on one campaign for up to `budgetMs`, unless another runner holds it. */
export async function processCampaign(campaignId: string, budgetMs = RUN_BUDGET_MS): Promise<RunOutcome> {
  let outcome: RunOutcome = { state: 'locked' };
  await withJobLock(`bulk-campaign:${campaignId}`, LOCK_TTL_SEC, async () => {
    outcome = await run(campaignId, budgetMs);
  });
  return outcome;
}
