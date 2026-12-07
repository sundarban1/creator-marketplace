// Resend webhook events → recipient delivery state + suppression list.
//
// "Sent" only ever means the provider ACCEPTED the message. Delivery is
// recorded solely from these events:
//   email.delivered        SENT → DELIVERED
//   email.bounced          permanent: → BOUNCED + suppress address; transient: noted, stays SENT
//   email.complained       → COMPLAINED + suppress address + marketing email opt-out
//   email.suppressed       → FAILED/PROVIDER_SUPPRESSED + suppress address
//   email.failed           → FAILED/PROVIDER_FAILED (Resend couldn't send it after accepting)
//   email.delivery_delayed noted, stays SENT
// Transitions are monotonic (a late "delivered" never overwrites a bounce),
// so replays and out-of-order delivery are harmless.
import type { WebhookEventPayload } from 'resend';
import type { BulkCampaignRecipient, SuppressionReason } from '@prisma/client';
import prisma from '../../prisma';
import { logger } from '../../config/logger';
import { normalizeEmail } from './contact';
import { refreshCounts } from './dispatcher';

type EmailEvent = Extract<WebhookEventPayload, { type: `email.${string}` }>;

async function suppress(destination: string, reason: SuppressionReason, detail?: string) {
  if (!destination) return;
  await prisma.communicationSuppression.upsert({
    where: { channel_destination: { channel: 'EMAIL', destination } },
    create: { channel: 'EMAIL', destination, reason, detail: detail?.slice(0, 300) },
    // A complaint outranks an earlier bounce record, etc. — keep the latest.
    update: { reason, detail: detail?.slice(0, 300) },
  });
}

async function findRecipient(emailId: string | undefined, campaignId: string | undefined, to: string): Promise<BulkCampaignRecipient | null> {
  if (emailId) {
    const byId = await prisma.bulkCampaignRecipient.findFirst({ where: { providerMessageId: emailId } });
    if (byId) return byId;
  }
  // The event can beat our own "SENT + message id" write by a moment; the
  // campaign tag + address identify the row just as well.
  if (campaignId && to) {
    return prisma.bulkCampaignRecipient.findUnique({ where: { campaignId_destination: { campaignId, destination: to } } });
  }
  return null;
}

export async function processResendEvent(evt: WebhookEventPayload): Promise<void> {
  if (!evt.type.startsWith('email.')) return;
  const e = evt as EmailEvent;
  if (!('email_id' in e.data)) return;
  const data = e.data as { email_id: string; to?: string[]; tags?: Record<string, string> };
  const to = normalizeEmail(data.to?.[0] ?? '');
  const rec = await findRecipient(data.email_id, data.tags?.campaign_id, to);
  const at = new Date(e.created_at ?? Date.now());
  const sentish = ['SENT', 'SENDING'] as const;

  switch (e.type) {
    case 'email.delivered':
      if (rec) await prisma.bulkCampaignRecipient.updateMany({ where: { id: rec.id, status: { in: [...sentish] } }, data: { status: 'DELIVERED', deliveredAt: at } });
      break;
    case 'email.bounced': {
      const b = e.data.bounce;
      const permanent = /permanent|hard/i.test(b?.type ?? '');
      if (permanent) await suppress(to, 'BOUNCED', `${b?.type ?? ''}/${b?.subType ?? ''}: ${b?.message ?? ''}`);
      if (rec) {
        await prisma.bulkCampaignRecipient.updateMany({
          where: { id: rec.id, status: { in: permanent ? [...sentish, 'DELIVERED'] : [...sentish] } },
          data: permanent
            ? { status: 'BOUNCED', failedAt: at, errorCode: `BOUNCED_${(b?.subType || 'GENERAL').toUpperCase().replace(/\W+/g, '_')}`, errorMessage: b?.message?.slice(0, 500) }
            : { errorCode: 'SOFT_BOUNCE', errorMessage: b?.message?.slice(0, 500) },
        });
      }
      break;
    }
    case 'email.complained':
      await suppress(to, 'COMPLAINED', 'Recipient marked the message as spam');
      if (to) await prisma.user.updateMany({ where: { email: { equals: to, mode: 'insensitive' } }, data: { marketingEmailsEnabled: false } });
      if (rec) await prisma.bulkCampaignRecipient.updateMany({ where: { id: rec.id, status: { in: [...sentish, 'DELIVERED'] } }, data: { status: 'COMPLAINED', errorCode: 'COMPLAINED' } });
      break;
    case 'email.suppressed':
      await suppress(to, 'PROVIDER_SUPPRESSED', e.data.suppressed?.message);
      if (rec) await prisma.bulkCampaignRecipient.updateMany({ where: { id: rec.id, status: { in: [...sentish] } }, data: { status: 'FAILED', failedAt: at, errorCode: 'PROVIDER_SUPPRESSED', errorMessage: e.data.suppressed?.message?.slice(0, 500) } });
      break;
    case 'email.failed':
      if (rec) await prisma.bulkCampaignRecipient.updateMany({ where: { id: rec.id, status: { in: [...sentish] } }, data: { status: 'FAILED', failedAt: at, errorCode: 'PROVIDER_FAILED', errorMessage: e.data.failed?.reason?.slice(0, 500) } });
      break;
    case 'email.delivery_delayed':
      if (rec) await prisma.bulkCampaignRecipient.updateMany({ where: { id: rec.id, status: 'SENT' }, data: { errorCode: 'DELIVERY_DELAYED', errorMessage: 'Receiving server deferred delivery; provider is retrying' } });
      break;
    default:
      return;
  }
  if (rec) await refreshCounts(rec.campaignId);
  logger.info({ event: 'bulk.webhook', type: e.type, matched: !!rec, campaignId: rec?.campaignId }, 'resend webhook processed');
}
