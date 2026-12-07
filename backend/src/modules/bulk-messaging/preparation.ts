// Campaign preparation — the step between "Confirm & Send" and delivery, run
// by the bulk-prepare worker (never in the HTTP request):
//
//   resolve audience (frozen at confirm time) → eligibility per user →
//   suppression-list lookup → de-duplicate destinations → chunked bulk insert
//   of recipient rows (eligible = PENDING, others = EXCLUDED + reason) →
//   campaign QUEUED → hand off to the channel's delivery queue.
//
// Idempotent: a re-run after a crash re-inserts with skipDuplicates (unique
// campaignId+userId), and the final status flip is conditional.
import type { BulkCampaign } from '@prisma/client';
import prisma from '../../prisma';
import { logger } from '../../config/logger';
import { ZodError } from 'zod';
import { AudienceTooLargeError, audienceSchema, resolveAudience, type ResolvedCandidate } from './audience';
import { EXCLUSION_REASONS, evaluateRecipient, type Channel, type ExclusionReason, type Purpose } from './contact';

const INSERT_CHUNK = 2_000;
const LOOKUP_CHUNK = 5_000;

export type Evaluated = {
  eligible: Array<{ c: ResolvedCandidate; destination: string }>;
  excluded: Array<{ c: ResolvedCandidate; reason: ExclusionReason; destination: string | null }>;
};

/** Destinations on the channel's suppression list, looked up in chunks (no N+1). */
async function suppressedAmong(channel: Channel, destinations: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < destinations.length; i += LOOKUP_CHUNK) {
    const rows = await prisma.communicationSuppression.findMany({
      where: { channel, destination: { in: destinations.slice(i, i + LOOKUP_CHUNK) } },
      select: { destination: true },
    });
    rows.forEach((r) => out.add(r.destination));
  }
  return out;
}

/** Eligibility for every candidate — shared by the pre-send preview and preparation. */
export async function evaluateCandidates(candidates: ResolvedCandidate[], channel: Channel, purpose: Purpose): Promise<Evaluated> {
  // First pass without suppressions to learn the normalized destinations.
  const first = candidates.map((c) => ({ c, e: evaluateRecipient(c, channel, purpose, new Set()) }));
  const suppressed = await suppressedAmong(channel, first.flatMap((x) => (x.e.ok ? [x.e.destination] : [])));

  const out: Evaluated = { eligible: [], excluded: [] };
  const seen = new Set<string>();
  for (const { c, e: firstPass } of first) {
    const e = firstPass.ok && suppressed.has(firstPass.destination) ? evaluateRecipient(c, channel, purpose, suppressed) : firstPass;
    if (!e.ok) { out.excluded.push({ c, reason: e.reason, destination: e.destination }); continue; }
    if (seen.has(e.destination)) { out.excluded.push({ c, reason: 'DUPLICATE_DESTINATION', destination: e.destination }); continue; }
    seen.add(e.destination);
    out.eligible.push({ c, destination: e.destination });
  }
  return out;
}

export function summarize(ev: Evaluated) {
  const byReason: Partial<Record<ExclusionReason, number>> = {};
  for (const x of ev.excluded) byReason[x.reason] = (byReason[x.reason] ?? 0) + 1;
  const count = (t: 'CREATOR' | 'BUSINESS') => ev.eligible.filter((x) => x.c.type === t).length;
  return {
    totalSelected: ev.eligible.length + ev.excluded.length,
    valid: ev.eligible.length,
    validCreators: count('CREATOR'),
    validBusinesses: count('BUSINESS'),
    excluded: ev.excluded.length,
    byReason,
  };
}

async function insertChunked<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) await insert(rows.slice(i, i + INSERT_CHUNK));
}

/**
 * Materialize recipients for a confirmed campaign. Returns true when the
 * campaign is ready for delivery.
 */
export async function prepareCampaign(campaignId: string): Promise<boolean> {
  const t0 = Date.now();
  // SCHEDULED campaigns become due here; VALIDATING ones are mid-preparation
  // (first run, or a re-run after a crash).
  const due = await prisma.bulkCampaign.updateMany({
    where: { id: campaignId, OR: [{ status: 'VALIDATING' }, { status: 'SCHEDULED', scheduledAt: { lte: new Date() } }] },
    data: { status: 'VALIDATING' },
  });
  if (!due.count) return false;
  const c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaignId } });

  try {
    const audience = audienceSchema.parse(c.audienceFilters);
    const frozenAt = c.scheduledAt ?? c.confirmedAt ?? c.createdAt;
    const candidates = await resolveAudience(audience, frozenAt);
    const ev = await evaluateCandidates(candidates, c.channel, c.purpose);

    await insertChunked(ev.eligible, (chunk) => prisma.bulkCampaignRecipient.createMany({
      data: chunk.map(({ c: u, destination }) => ({ campaignId, userId: u.id, recipientType: u.type, name: u.name, destination, status: 'PENDING' as const })),
      skipDuplicates: true,
    }));
    await insertChunked(ev.excluded, (chunk) => prisma.bulkCampaignRecipient.createMany({
      // Excluded rows keep the address in the message, not in `destination`,
      // which is unique per campaign and reserved for real sends.
      data: chunk.map(({ c: u, reason, destination }) => ({
        campaignId, userId: u.id, recipientType: u.type, name: u.name, status: 'EXCLUDED' as const,
        errorCode: reason, errorMessage: destination ? `${EXCLUSION_REASONS[reason]}: ${destination}` : EXCLUSION_REASONS[reason],
      })),
      skipDuplicates: true,
    }));

    const s = summarize(ev);
    const ready = s.valid > 0;
    await prisma.bulkCampaign.updateMany({
      where: { id: campaignId, status: 'VALIDATING' },
      data: {
        status: ready ? 'QUEUED' : 'FAILED',
        lastError: ready ? null : 'No eligible recipients after validation',
        completedAt: ready ? null : new Date(),
        preparedAt: new Date(),
        totalSelected: s.totalSelected, totalRecipients: s.valid, excludedCount: s.excluded, pendingCount: s.valid,
      },
    });
    logger.info({ event: 'bulk.campaign.prepared', campaignId, channel: c.channel, ...s, byReason: undefined, durationMs: Date.now() - t0 }, 'bulk campaign prepared');
    return ready;
  } catch (err) {
    // Permanent problems fail the campaign now; anything else (DB blip) is
    // rethrown so the queue retries with backoff — the campaign stays
    // VALIDATING and the sweep re-drives it if every retry is lost.
    if (err instanceof AudienceTooLargeError || err instanceof ZodError) {
      await failPreparation(campaignId, err.message);
      return false;
    }
    throw err;
  }
}

/** Give up on preparation (permanent error, or the queue exhausted its retries). */
export async function failPreparation(campaignId: string, reason: string): Promise<void> {
  await prisma.bulkCampaign.updateMany({
    where: { id: campaignId, status: 'VALIDATING' },
    data: { status: 'FAILED', lastError: `Preparation failed: ${reason}`.slice(0, 500), completedAt: new Date() },
  });
}

export type { BulkCampaign };
