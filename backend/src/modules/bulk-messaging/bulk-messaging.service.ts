// Admin Bulk Messaging — API-facing operations. Nothing here sends to the
// audience: confirm() stores the campaign and hands it to the prepare queue;
// delivery happens in the workers (see dispatcher.ts / preparation.ts).
import { OrganizationType, Prisma, type BulkCampaignStatus } from '@prisma/client';
import prisma from '../../prisma';
import { AppError } from '../../middleware/error';
import { HttpStatus } from '../../constants/httpStatus';
import {
  audienceSchema, buildBrowseWhere, countAudience, idsInSegments, resolveAudience, AudienceTooLargeError,
  type Audience, type AudienceFilters, type AudienceType,
} from './audience';
import { checkPhone, EXCLUSION_REASONS, isValidEmail, normalizeEmail, type Channel, type ExclusionReason, type Purpose } from './contact';
import { ContentError, renderBulkEmail, validateEmailBody, validateSubject, sanitizeEmailBody, personalize } from './emailContent';
import { analyzeSms, SMS_MAX_SEGMENTS, type SmsInfo } from './smsEncoding';
import { evaluateCandidates, summarize } from './preparation';
import { getEmailProvider, getProvider, getSmsProvider } from './providers';
import { refreshCounts, NON_RETRYABLE_CODES } from './dispatcher';
import { enqueueDispatch, enqueuePrepare } from '../../queues/bulkMessagingQueue';
import { smsCostPerSegment, getOpsStats } from './monitoring';
import { unsubscribePageUrl } from './unsubscribe';

const bad = (msg: string, data?: Record<string, unknown>) => new AppError(msg, HttpStatus.BAD_REQUEST, true, data);
const TITLE_MAX = 150;
const SAMPLE_NAME = 'Aarav Sharma';
const FINAL: BulkCampaignStatus[] = ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELLED'];

export type ComposeInput = {
  channel: Channel;
  purpose: Purpose;
  title?: string;
  subject?: string;
  content: string;
};

export type Actor = { id: string; ip?: string; userAgent?: string; requestId?: string };

// ── Content ─────────────────────────────────────────────────────────────────

// eslint-disable-next-line no-control-regex
const SMS_CONTROL = /[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F]/;

/** Authoritative content validation. Returns the normalized content. */
export function validateContent(input: ComposeInput): { subject: string | null; content: string; sms: SmsInfo | null } {
  try {
    if (input.channel === 'EMAIL') {
      return { subject: validateSubject(input.subject), content: validateEmailBody(input.content), sms: null };
    }
    if (typeof input.content !== 'string') throw new ContentError('Message is required');
    const text = input.content.replace(/\r\n?/g, '\n').trim();
    if (!text) throw new ContentError('Message is required');
    if (/<\/?[a-z][^>]*>/i.test(text)) throw new ContentError('SMS must be plain text — HTML is not allowed');
    if (SMS_CONTROL.test(text)) throw new ContentError('SMS contains control characters');
    const sms = analyzeSms(text);
    if (sms.segments > SMS_MAX_SEGMENTS) {
      throw new ContentError(`Message is ${sms.segments} SMS segments long; the maximum is ${SMS_MAX_SEGMENTS}. Shorten it.`);
    }
    return { subject: null, content: text, sms };
  } catch (err) {
    if (err instanceof ContentError) throw bad(err.message);
    throw err;
  }
}

function ensureProvider(channel: Channel) {
  const p = getProvider(channel);
  if (!p) {
    throw new AppError(
      channel === 'EMAIL' ? 'No email provider is configured (RESEND_API_KEY / SMTP). Bulk email is unavailable.' : 'No SMS gateway is configured (SMSPASAL_API_KEY / SPARROW_SMS_TOKEN). Bulk SMS is unavailable.',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  return p;
}

function parseAudience(raw: unknown): Audience {
  const r = audienceSchema.safeParse(raw ?? {});
  if (!r.success) throw bad('Invalid audience selection', { issues: r.error.issues.slice(0, 5) });
  return r.data;
}

async function audit(actor: Actor, action: string, entityId: string | null, metadata: Record<string, unknown>) {
  await prisma.auditLog.create({
    data: {
      userId: actor.id, actorType: 'ADMIN', action, entityType: 'BulkCampaign', entityId, performedBy: actor.id,
      metadata: metadata as Prisma.InputJsonValue, ipAddress: actor.ip, userAgent: actor.userAgent?.slice(0, 300), requestId: actor.requestId,
    },
  }).catch(() => { /* audit must never block the action itself */ });
}

// ── Recipient browsing ──────────────────────────────────────────────────────

const SORTS = {
  newest: { createdAt: 'desc' },
  oldest: { createdAt: 'asc' },
  email: { email: 'asc' },
} satisfies Record<string, Prisma.UserOrderByWithRelationInput>;
export type RecipientSort = keyof typeof SORTS;

export async function searchRecipients(input: {
  type: AudienceType | 'ALL'; filters: AudienceFilters; page: number; limit: number; sort: RecipientSort; audience?: unknown;
}) {
  const where = buildBrowseWhere(input.type, input.filters);
  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where, orderBy: [SORTS[input.sort], { id: 'asc' }], skip: (input.page - 1) * input.limit, take: input.limit,
      select: {
        id: true, role: true, email: true, emailIsPlaceholder: true, isEmailVerified: true, phone: true, isPhoneVerified: true,
        isActive: true, suspendedAt: true, createdAt: true, marketingEmailsEnabled: true, marketingSmsEnabled: true,
        creatorProfile: { select: { fullName: true, username: true, district: true, city: true, location: true, isVerified: true } },
        businessProfile: { select: { businessName: true, district: true, city: true, location: true, isVerified: true } },
      },
    }),
  ]);
  const audience = input.audience ? parseAudience(input.audience) : null;
  const covered = audience ? await idsInSegments(audience, users.map((u) => u.id)) : new Set<string>();
  return {
    items: users.map((u) => {
      const p = u.role === 'CREATOR' ? u.creatorProfile : u.businessProfile;
      return {
        id: u.id,
        type: u.role,
        name: u.role === 'CREATOR' ? (u.creatorProfile?.fullName ?? u.creatorProfile?.username ?? null) : (u.businessProfile?.businessName ?? null),
        email: u.emailIsPlaceholder ? null : u.email,
        emailVerified: u.isEmailVerified,
        phone: u.phone,
        phoneVerified: u.isPhoneVerified,
        status: u.suspendedAt ? 'SUSPENDED' : u.isActive ? 'ACTIVE' : 'DEACTIVATED',
        // Creator onboarding only fills the free-text `location`; structured
        // city/district are often empty, so fall back to it.
        location: [p?.city, p?.district].filter(Boolean).join(', ') || p?.location?.trim() || null,
        verified: p?.isVerified ?? false,
        marketingEmailsEnabled: u.marketingEmailsEnabled,
        marketingSmsEnabled: u.marketingSmsEnabled,
        createdAt: u.createdAt,
        inSegment: covered.has(u.id),
      };
    }),
    pagination: { total, page: input.page, limit: input.limit, totalPages: Math.max(1, Math.ceil(total / input.limit)) },
  };
}

export async function filterOptions() {
  const [provinces, districts, cities, categories] = await Promise.all([
    prisma.$queryRaw<Array<{ v: string }>>`SELECT DISTINCT v FROM (SELECT "province" AS v FROM "creator_profiles" UNION SELECT "province" FROM "business_profiles") t WHERE v IS NOT NULL AND v <> '' ORDER BY v LIMIT 100`,
    prisma.$queryRaw<Array<{ v: string }>>`SELECT DISTINCT v FROM (SELECT "district" AS v FROM "creator_profiles" UNION SELECT "district" FROM "business_profiles") t WHERE v IS NOT NULL AND v <> '' ORDER BY v LIMIT 200`,
    prisma.$queryRaw<Array<{ v: string }>>`SELECT DISTINCT v FROM (SELECT "city" AS v FROM "creator_profiles" UNION SELECT "city" FROM "business_profiles") t WHERE v IS NOT NULL AND v <> '' ORDER BY v LIMIT 300`,
    prisma.$queryRaw<Array<{ v: string; t: string }>>`SELECT DISTINCT v, t FROM (SELECT unnest("categories") AS v, 'CREATOR' AS t FROM "creator_profiles" UNION SELECT unnest("categories"), 'BUSINESS' FROM "business_profiles") x WHERE v <> '' ORDER BY v LIMIT 400`,
  ]);
  return {
    provinces: provinces.map((r) => r.v),
    districts: districts.map((r) => r.v),
    cities: cities.map((r) => r.v),
    creatorCategories: categories.filter((r) => r.t === 'CREATOR').map((r) => r.v),
    businessCategories: categories.filter((r) => r.t === 'BUSINESS').map((r) => r.v),
    organizationTypes: Object.values(OrganizationType),
    capabilities: {
      email: getEmailProvider() ? { provider: getEmailProvider()!.name, reportsDelivery: getEmailProvider()!.reportsDelivery } : null,
      sms: getSmsProvider() ? { provider: getSmsProvider()!.name, reportsDelivery: getSmsProvider()!.reportsDelivery } : null,
      smsCostPerSegment: smsCostPerSegment(),
      smsMaxSegments: SMS_MAX_SEGMENTS,
    },
  };
}

export async function audienceSummary(rawAudience: unknown) {
  return countAudience(parseAudience(rawAudience));
}

// ── Validation preview ──────────────────────────────────────────────────────

export async function validateAudience(input: {
  channel: Channel; purpose: Purpose; audience: unknown; content?: string;
  exclusionsPage?: number; exclusionReason?: ExclusionReason;
}) {
  const audience = parseAudience(input.audience);
  let candidates;
  try {
    candidates = await resolveAudience(audience);
  } catch (err) {
    if (err instanceof AudienceTooLargeError) throw bad(err.message);
    throw err;
  }
  const ev = await evaluateCandidates(candidates, input.channel, input.purpose);
  const summary = summarize(ev);

  const pageSize = 25;
  const page = Math.max(1, input.exclusionsPage ?? 1);
  const filtered = input.exclusionReason ? ev.excluded.filter((x) => x.reason === input.exclusionReason) : ev.excluded;
  const exclusions = filtered.slice((page - 1) * pageSize, page * pageSize).map((x) => ({
    userId: x.c.id, name: x.c.name, type: x.c.type, destination: x.destination, reason: x.reason, reasonLabel: EXCLUSION_REASONS[x.reason],
  }));

  let sms: (SmsInfo & { totalSegments: number; estimatedCostNpr: number | null }) | null = null;
  if (input.channel === 'SMS' && typeof input.content === 'string' && input.content.trim()) {
    const info = analyzeSms(input.content.replace(/\r\n?/g, '\n').trim());
    const price = smsCostPerSegment();
    sms = { ...info, totalSegments: info.segments * summary.valid, estimatedCostNpr: price == null ? null : Math.round(info.segments * summary.valid * price * 100) / 100 };
  }

  return {
    summary,
    reasonLabels: EXCLUSION_REASONS,
    exclusions: { items: exclusions, pagination: { total: filtered.length, page, limit: pageSize, totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)) } },
    sms,
    provider: getProvider(input.channel) ? { name: getProvider(input.channel)!.name, reportsDelivery: getProvider(input.channel)!.reportsDelivery } : null,
  };
}

// ── Preview & test ──────────────────────────────────────────────────────────

export async function previewEmail(input: { purpose: Purpose; subject: string; content: string }, actorId: string) {
  const { subject, content } = validateContent({ channel: 'EMAIL', purpose: input.purpose, subject: input.subject, content: input.content });
  try {
    const r = renderBulkEmail({ subject: subject!, bodyHtml: content, purpose: input.purpose, unsubscribeUrl: input.purpose === 'MARKETING' ? unsubscribePageUrl(actorId, 'EMAIL') : null });
    return { subject: personalize(r.subject, SAMPLE_NAME, 'text'), html: personalize(r.html, SAMPLE_NAME, 'html'), sampleName: SAMPLE_NAME };
  } catch (err) {
    if (err instanceof ContentError) throw bad(err.message);
    throw err;
  }
}

export async function sendTest(input: ComposeInput & { to?: string }, actor: Actor) {
  const v = validateContent(input);
  const provider = ensureProvider(input.channel);
  const admin = await prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { email: true, phone: true, creatorProfile: { select: { fullName: true } } } });

  if (input.channel === 'EMAIL') {
    const to = normalizeEmail(input.to?.trim() || admin.email);
    if (!isValidEmail(to)) throw bad('Enter a valid test email address');
    let rendered;
    try {
      rendered = renderBulkEmail({ subject: v.subject!, bodyHtml: v.content, purpose: input.purpose, test: true, unsubscribeUrl: input.purpose === 'MARKETING' ? unsubscribePageUrl(actor.id, 'EMAIL') : null });
    } catch (err) {
      if (err instanceof ContentError) throw bad(err.message);
      throw err;
    }
    const res = await getEmailProvider()!.send({
      to, subject: personalize(rendered.subject, SAMPLE_NAME, 'text'), html: personalize(rendered.html, SAMPLE_NAME, 'html'),
      tags: [{ name: 'source', value: 'bulk_test' }],
    });
    await audit(actor, 'BULK_TEST_SENT', null, { channel: 'EMAIL', to, ok: res.ok, provider: provider.name });
    if (!res.ok) throw new AppError(`Test email failed: ${res.message}`, HttpStatus.BAD_GATEWAY);
    return { to, provider: provider.name, messageId: res.messageId };
  }

  const phone = checkPhone(input.to?.trim() || admin.phone);
  if (!phone.ok) throw bad(phone.reason === 'UNSUPPORTED_DESTINATION' ? 'Only Nepal mobile numbers are supported' : 'Enter a valid Nepal mobile number (98XXXXXXXX)');
  const res = await getSmsProvider()!.send(phone.e164, v.content, { unicode: v.sms!.encoding === 'UCS-2' });
  await audit(actor, 'BULK_TEST_SENT', null, { channel: 'SMS', to: phone.e164, ok: res.ok, provider: provider.name, segments: v.sms!.segments });
  if (!res.ok) throw new AppError(`Test SMS failed: ${res.message}`, HttpStatus.BAD_GATEWAY);
  return { to: phone.e164, provider: provider.name, messageId: res.messageId, segments: v.sms!.segments };
}

// ── Drafts ──────────────────────────────────────────────────────────────────

function defaultTitle(input: ComposeInput): string {
  const base = input.channel === 'EMAIL' ? input.subject?.trim() : input.content?.trim().split('\n')[0];
  return (input.title?.trim() || base || 'Untitled message').slice(0, TITLE_MAX);
}

export async function saveDraft(input: ComposeInput & { id?: string; audience: unknown }, actor: Actor) {
  const audience = parseAudience(input.audience);
  const data = {
    title: defaultTitle(input),
    channel: input.channel,
    purpose: input.purpose,
    subject: input.channel === 'EMAIL' ? (input.subject ?? '').replace(/[\r\n]+/g, ' ').slice(0, 200) : null,
    // Drafts may be incomplete, but are stored sanitized all the same.
    content: input.channel === 'EMAIL' ? sanitizeEmailBody(input.content ?? '') : (input.content ?? '').slice(0, 2_000),
    audienceFilters: audience as unknown as Prisma.InputJsonValue,
    audienceTypes: [...new Set(audience.segments.map((s) => s.type))],
  };
  if (input.id) {
    const r = await prisma.bulkCampaign.updateMany({ where: { id: input.id, status: 'DRAFT' }, data });
    if (!r.count) throw new AppError('Draft not found (it may already have been sent)', HttpStatus.CONFLICT);
    return prisma.bulkCampaign.findUniqueOrThrow({ where: { id: input.id } });
  }
  const created = await prisma.bulkCampaign.create({
    data: { ...data, status: 'DRAFT', createdById: actor.id, idempotencyKey: `draft-${actor.id}-${Date.now()}-${Math.random().toString(36).slice(2)}` },
  });
  await audit(actor, 'BULK_DRAFT_SAVED', created.id, { channel: created.channel });
  return created;
}

export async function deleteDraft(id: string, actor: Actor) {
  const r = await prisma.bulkCampaign.deleteMany({ where: { id, status: 'DRAFT' } });
  if (!r.count) throw new AppError('Draft not found', HttpStatus.NOT_FOUND);
  await audit(actor, 'BULK_DRAFT_DELETED', id, {});
}

// ── Confirm & send ──────────────────────────────────────────────────────────

export async function confirm(
  input: ComposeInput & { idempotencyKey: string; audience: unknown; draftId?: string; scheduledAt?: Date | null },
  actor: Actor,
) {
  // Same key again (double click, client retry after a timeout) → same campaign.
  const existing = await prisma.bulkCampaign.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) return { campaign: existing, duplicate: true };

  const v = validateContent(input);
  ensureProvider(input.channel);
  const audience = parseAudience(input.audience);
  const counts = await countAudience(audience);
  if (!counts.total) throw bad('Select at least one recipient');

  const now = new Date();
  const scheduledAt = input.scheduledAt ?? null;
  if (scheduledAt && scheduledAt.getTime() < now.getTime() - 60_000) throw bad('Scheduled time is in the past');
  if (scheduledAt && scheduledAt.getTime() > now.getTime() + 90 * 86_400_000) throw bad('Schedule at most 90 days ahead');
  const isScheduled = !!scheduledAt && scheduledAt.getTime() > now.getTime() + 30_000;

  const data = {
    title: defaultTitle(input),
    channel: input.channel,
    purpose: input.purpose,
    subject: v.subject,
    content: v.content,
    audienceFilters: audience as unknown as Prisma.InputJsonValue,
    audienceTypes: [...new Set([...audience.segments.map((s) => s.type), ...(counts.creators ? ['CREATOR' as const] : []), ...(counts.businesses ? ['BUSINESS' as const] : [])])],
    smsEncoding: v.sms?.encoding ?? null,
    smsSegments: v.sms?.segments ?? null,
    totalSelected: counts.total,
    status: (isScheduled ? 'SCHEDULED' : 'VALIDATING') as BulkCampaignStatus,
    confirmedAt: now,
    scheduledAt: isScheduled ? scheduledAt : null,
    idempotencyKey: input.idempotencyKey,
  };

  let campaign;
  try {
    if (input.draftId) {
      const r = await prisma.bulkCampaign.updateMany({ where: { id: input.draftId, status: 'DRAFT', createdById: actor.id }, data });
      if (!r.count) throw new AppError('Draft not found or already sent', HttpStatus.CONFLICT);
      campaign = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: input.draftId } });
    } else {
      campaign = await prisma.bulkCampaign.create({ data: { ...data, createdById: actor.id } });
    }
  } catch (err) {
    // Lost a race with an identical request: return the winner.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await prisma.bulkCampaign.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (winner) return { campaign: winner, duplicate: true };
    }
    throw err;
  }

  await enqueuePrepare(campaign.id, { delayMs: isScheduled ? scheduledAt!.getTime() - now.getTime() : 0 });
  await audit(actor, 'BULK_CAMPAIGN_CONFIRMED', campaign.id, {
    channel: campaign.channel, purpose: campaign.purpose, selected: counts.total, scheduledAt: campaign.scheduledAt, smsSegments: campaign.smsSegments,
  });
  return { campaign, duplicate: false };
}

// ── History & detail ────────────────────────────────────────────────────────

const listSelect = {
  id: true, title: true, channel: true, purpose: true, subject: true, status: true, audienceTypes: true,
  totalSelected: true, totalRecipients: true, excludedCount: true, sentCount: true, deliveredCount: true, bouncedCount: true,
  failedCount: true, pendingCount: true, smsSegments: true, lastError: true,
  createdAt: true, confirmedAt: true, scheduledAt: true, startedAt: true, completedAt: true,
  createdBy: { select: { id: true, email: true } },
} satisfies Prisma.BulkCampaignSelect;

export async function listCampaigns(q: { page: number; limit: number; status?: BulkCampaignStatus; channel?: Channel; q?: string; drafts?: boolean }) {
  const where: Prisma.BulkCampaignWhereInput = {
    ...(q.status ? { status: q.status } : q.drafts ? { status: 'DRAFT' } : { status: { not: 'DRAFT' } }),
    ...(q.channel && { channel: q.channel }),
    ...(q.q && { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { subject: { contains: q.q, mode: 'insensitive' } }, { id: q.q }] }),
  };
  const [total, items] = await Promise.all([
    prisma.bulkCampaign.count({ where }),
    prisma.bulkCampaign.findMany({ where, select: listSelect, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
  ]);
  return { items, pagination: { total, page: q.page, limit: q.limit, totalPages: Math.max(1, Math.ceil(total / q.limit)) } };
}

export async function getCampaign(id: string) {
  const c = await prisma.bulkCampaign.findUnique({ where: { id }, include: { createdBy: { select: { id: true, email: true } } } });
  if (!c) throw new AppError('Campaign not found', HttpStatus.NOT_FOUND);
  const [byStatus, byError, latency] = await Promise.all([
    prisma.bulkCampaignRecipient.groupBy({ by: ['status'], where: { campaignId: id }, _count: { _all: true } }),
    prisma.bulkCampaignRecipient.groupBy({ by: ['errorCode'], where: { campaignId: id, errorCode: { not: null }, status: { in: ['FAILED', 'EXCLUDED', 'BOUNCED', 'COMPLAINED'] } }, _count: { _all: true } }),
    prisma.bulkCampaignRecipient.aggregate({ where: { campaignId: id, latencyMs: { not: null } }, _avg: { latencyMs: true }, _max: { latencyMs: true } }),
  ]);
  const retryable = await prisma.bulkCampaignRecipient.count({ where: { campaignId: id, status: 'FAILED', OR: [{ errorCode: null }, { errorCode: { notIn: NON_RETRYABLE_CODES } }] } });
  const provider = getProvider(c.channel);
  const price = smsCostPerSegment();
  const sentSegments = c.channel === 'SMS' && c.smsSegments ? c.smsSegments * (c.sentCount) : null;
  return {
    ...c,
    breakdown: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
    errors: byError.map((e) => ({ code: e.errorCode, label: EXCLUSION_REASONS[e.errorCode as ExclusionReason] ?? e.errorCode, count: e._count._all })),
    retryableFailed: retryable,
    avgLatencyMs: latency._avg.latencyMs == null ? null : Math.round(latency._avg.latencyMs),
    maxLatencyMs: latency._max.latencyMs,
    deliveryTracking: c.channel === 'EMAIL' ? (provider?.reportsDelivery ?? false) : false,
    smsSegmentsSent: sentSegments,
    smsCostNpr: sentSegments != null && price != null ? Math.round(sentSegments * price * 100) / 100 : null,
  };
}

export async function listCampaignRecipients(id: string, q: { page: number; limit: number; status?: string; q?: string }) {
  const where: Prisma.BulkCampaignRecipientWhereInput = {
    campaignId: id,
    ...(q.status && { status: q.status as Prisma.EnumBulkRecipientStatusFilter['equals'] }),
    ...(q.q && { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { destination: { contains: q.q, mode: 'insensitive' } }, { providerMessageId: q.q }, { userId: q.q }] }),
  };
  const [total, items] = await Promise.all([
    prisma.bulkCampaignRecipient.count({ where }),
    prisma.bulkCampaignRecipient.findMany({
      where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: (q.page - 1) * q.limit, take: q.limit,
      select: {
        id: true, userId: true, recipientType: true, name: true, destination: true, status: true, provider: true, providerMessageId: true,
        errorCode: true, errorMessage: true, attemptCount: true, nextAttemptAt: true, sentAt: true, deliveredAt: true, failedAt: true, latencyMs: true,
      },
    }),
  ]);
  return { items, pagination: { total, page: q.page, limit: q.limit, totalPages: Math.max(1, Math.ceil(total / q.limit)) } };
}

// ── Controls ────────────────────────────────────────────────────────────────

async function transition(id: string, from: BulkCampaignStatus[], data: Prisma.BulkCampaignUpdateManyMutationInput, verb: string) {
  const r = await prisma.bulkCampaign.updateMany({ where: { id, status: { in: from } }, data });
  if (!r.count) {
    const c = await prisma.bulkCampaign.findUnique({ where: { id }, select: { status: true } });
    if (!c) throw new AppError('Campaign not found', HttpStatus.NOT_FOUND);
    throw new AppError(`Can't ${verb} a campaign that is ${c.status.toLowerCase().replace(/_/g, ' ')}`, HttpStatus.CONFLICT);
  }
}

export async function pause(id: string, actor: Actor) {
  await transition(id, ['QUEUED', 'PROCESSING'], { status: 'PAUSED', pausedAt: new Date(), lastError: null }, 'pause');
  await audit(actor, 'BULK_CAMPAIGN_PAUSED', id, {});
  return getCampaign(id);
}

export async function resume(id: string, actor: Actor) {
  await transition(id, ['PAUSED'], { status: 'QUEUED', pausedAt: null, lastError: null }, 'resume');
  const c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id }, select: { channel: true } });
  await enqueueDispatch(c.channel, id);
  await audit(actor, 'BULK_CAMPAIGN_RESUMED', id, {});
  return getCampaign(id);
}

export async function cancel(id: string, actor: Actor) {
  await transition(id, ['SCHEDULED', 'VALIDATING', 'QUEUED', 'PROCESSING', 'PAUSED'], { status: 'CANCELLED', cancelledAt: new Date(), completedAt: new Date() }, 'cancel');
  // Messages already handed to the provider can't be recalled; everything
  // still waiting is withdrawn.
  const r = await prisma.bulkCampaignRecipient.updateMany({ where: { campaignId: id, status: 'PENDING' }, data: { status: 'CANCELLED', nextAttemptAt: null } });
  await refreshCounts(id);
  await audit(actor, 'BULK_CAMPAIGN_CANCELLED', id, { withdrawn: r.count });
  return getCampaign(id);
}

/**
 * Re-queue FAILED recipients whose failure was transient — never anything the
 * provider accepted (SENT/DELIVERED/BOUNCED/COMPLAINED) and never an ambiguous
 * OUTCOME_UNKNOWN. Recipients who have since opted out, been suppressed or
 * suspended stay failed.
 */
export async function retryFailed(id: string, actor: Actor) {
  const c = await prisma.bulkCampaign.findUnique({ where: { id } });
  if (!c) throw new AppError('Campaign not found', HttpStatus.NOT_FOUND);
  ensureProvider(c.channel);
  if (!['COMPLETED_WITH_ERRORS', 'FAILED', 'PAUSED'].includes(c.status)) {
    throw new AppError('Only finished (or paused) campaigns can retry failed messages', HttpStatus.CONFLICT);
  }

  const failed = await prisma.bulkCampaignRecipient.findMany({
    where: { campaignId: id, status: 'FAILED', userId: { not: null }, OR: [{ errorCode: null }, { errorCode: { notIn: NON_RETRYABLE_CODES } }] },
    select: { id: true, userId: true, destination: true },
  });
  const pendingAlready = await prisma.bulkCampaignRecipient.count({ where: { campaignId: id, status: 'PENDING' } });
  if (!failed.length && !pendingAlready) throw bad('There are no failed messages that can be retried');

  // Re-check eligibility now — preferences may have changed since the send.
  const candidates = await resolveAudience({ segments: [], includeUserIds: failed.map((f) => f.userId!), excludeUserIds: [] });
  const ev = await evaluateCandidates(candidates, c.channel, c.purpose);
  const okDest = new Map(ev.eligible.map((e) => [e.c.id, e.destination]));
  const retryIds = failed.filter((f) => f.destination && okDest.get(f.userId!) === f.destination).map((f) => f.id);

  await prisma.$transaction(async (tx) => {
    const moved = await tx.bulkCampaign.updateMany({
      where: { id, status: c.status },
      data: { status: 'QUEUED', completedAt: null, lastError: null, pausedAt: null },
    });
    if (!moved.count) throw new AppError('Campaign changed while retrying — refresh and try again', HttpStatus.CONFLICT);
    if (retryIds.length) {
      await tx.bulkCampaignRecipient.updateMany({
        where: { id: { in: retryIds }, status: 'FAILED' },
        data: { status: 'PENDING', nextAttemptAt: null, errorCode: null, errorMessage: null, failedAt: null },
      });
    }
  });
  await refreshCounts(id);
  await enqueueDispatch(c.channel, id);
  await audit(actor, 'BULK_CAMPAIGN_RETRY', id, { requeued: retryIds.length, skippedIneligible: failed.length - retryIds.length, resumedPending: pendingAlready });
  return { requeued: retryIds.length, skipped: failed.length - retryIds.length, campaign: await getCampaign(id) };
}

export const isFinal = (s: BulkCampaignStatus) => FINAL.includes(s);
export { getOpsStats };
