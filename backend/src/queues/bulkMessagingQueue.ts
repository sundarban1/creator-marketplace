// Enqueue helpers for Bulk Messaging. Every job carries ids only.
//
// Without REDIS_QUEUE_URL (local dev) the same work runs in-process in the
// background — never inside the HTTP request — and the per-minute sweep is
// the safety net. Production should always have the queue Redis.
import type { WebhookEventPayload } from 'resend';
import { getBulkQueue } from '../config/queue';
import { logger } from '../config/logger';
import { processCampaign } from '../modules/bulk-messaging/dispatcher';
import { prepareCampaign } from '../modules/bulk-messaging/preparation';
import { processResendEvent } from '../modules/bulk-messaging/webhooks';

type Channel = 'EMAIL' | 'SMS';

export type BulkPrepareJob = { campaignId: string };
export type BulkDispatchJob = { campaignId: string };
export type BulkWebhookJob = { provider: 'resend'; event: WebhookEventPayload };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const inline = new Set<string>();

function runInline(key: string, fn: () => Promise<void>): void {
  if (inline.has(key)) return;
  inline.add(key);
  setImmediate(() => {
    fn().catch((err) => logger.error({ err, key }, 'bulk inline job failed')).finally(() => inline.delete(key));
  });
}

async function dispatchInline(campaignId: string): Promise<void> {
  for (;;) {
    const out = await processCampaign(campaignId);
    if (out.state !== 'more') return;
    await sleep(Math.min(out.delayMs, 60_000));
  }
}

/** Queue preparation of a confirmed campaign (delayed until scheduledAt for scheduled sends). */
export async function enqueuePrepare(campaignId: string, opts: { delayMs?: number; attemptTag?: string } = {}): Promise<void> {
  const q = getBulkQueue('bulkPrepare');
  if (!q) {
    if (opts.delayMs && opts.delayMs > 0) return; // the sweep prepares it when due
    runInline(`prepare-${campaignId}`, async () => {
      if (await prepareCampaign(campaignId)) await dispatchInline(campaignId);
    });
    return;
  }
  // Deterministic id: a double confirm can't queue two preparations.
  await q.add('prepare', { campaignId } satisfies BulkPrepareJob, {
    jobId: `prepare-${campaignId}${opts.attemptTag ? `-${opts.attemptTag}` : ''}`,
    delay: Math.max(0, opts.delayMs ?? 0),
  });
}

/** Queue (or continue) delivery for a campaign on its channel's queue. */
export async function enqueueDispatch(channel: Channel, campaignId: string, delayMs = 0): Promise<void> {
  const q = getBulkQueue(channel === 'EMAIL' ? 'bulkEmail' : 'bulkSms');
  if (!q) { runInline(`dispatch-${campaignId}`, () => dispatchInline(campaignId)); return; }
  // Unique id per hop: duplicate chains are harmless — a second runner finds
  // the campaign lock held and ends without re-enqueueing.
  await q.add('dispatch', { campaignId } satisfies BulkDispatchJob, {
    jobId: `dispatch-${campaignId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    delay: Math.max(0, delayMs),
  });
}

/** Queue a verified provider webhook event. Deduped by the provider's delivery id. */
export async function enqueueWebhook(deliveryId: string, event: WebhookEventPayload): Promise<void> {
  const q = getBulkQueue('bulkWebhooks');
  if (!q) { await processResendEvent(event); return; }
  await q.add('resend', { provider: 'resend', event } satisfies BulkWebhookJob, { jobId: `resend-${deliveryId.replace(/[^\w-]/g, '')}` });
}
