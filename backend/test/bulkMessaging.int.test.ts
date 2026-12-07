import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';

// Before any app module loads: no queue Redis (work is driven directly by the
// test), and sending fast enough that pacing doesn't slow the suite.
vi.hoisted(() => {
  process.env.REDIS_QUEUE_URL = '';
  process.env.REDIS_URL = '';
  process.env.BULK_EMAIL_RATE_PER_SEC = '100';
  process.env.BULK_SMS_RATE_PER_SEC = '100';
  process.env.SMS_COST_PER_SEGMENT_NPR = '0.5';
});

// Record what would have been queued instead of running it in the background.
const queued = vi.hoisted(() => ({ prepare: [] as string[], dispatch: [] as string[] }));
vi.mock('../src/queues/bulkMessagingQueue', () => ({
  enqueuePrepare: vi.fn(async (id: string) => { queued.prepare.push(id); }),
  enqueueDispatch: vi.fn(async (_ch: string, id: string) => { queued.dispatch.push(id); }),
  enqueueWebhook: vi.fn(async () => {}),
}));

import express from 'express';
import type { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
import { hasDb, resetDb } from './helpers';
import prisma from '../src/prisma';
import { signAccessToken } from '../src/utils/jwt';
import { errorHandler } from '../src/middleware/error';
import { bulkMessagingAdminRoutes, communicationsRoutes } from '../src/modules/bulk-messaging/bulk-messaging.routes';
import * as svc from '../src/modules/bulk-messaging/bulk-messaging.service';
import { prepareCampaign } from '../src/modules/bulk-messaging/preparation';
import { processCampaign, recoverStaleSending } from '../src/modules/bulk-messaging/dispatcher';
import { processResendEvent } from '../src/modules/bulk-messaging/webhooks';
import { setBulkProvidersForTesting, type EmailMessage, type ProviderResult } from '../src/modules/bulk-messaging/providers';
import { unsubscribeToken } from '../src/modules/bulk-messaging/unsubscribe';
import type { WebhookEventPayload } from 'resend';

const d = hasDb ? describe : describe.skip;

// ── Recording providers ───────────────────────────────────────────────────
type Behaviour = (to: string, attempt: number) => ProviderResult;
const sent: Array<{ to: string; subject?: string; html?: string; text?: string; key?: string; headers?: Record<string, string> }> = [];
let emailBehaviour: Behaviour = () => ({ ok: true, messageId: `msg-${randomUUID()}` });
let smsBehaviour: Behaviour = () => ({ ok: true, messageId: null });
const attempts = new Map<string, number>();
const idempotentSeen = new Set<string>();

function installProviders(emailIdempotent = true) {
  setBulkProvidersForTesting({
    email: {
      name: 'fake-email', supportsIdempotency: emailIdempotent, reportsDelivery: true,
      send: async (m: EmailMessage) => {
        // Behaves like Resend: a repeated idempotency key is accepted but not sent twice.
        if (emailIdempotent && m.idempotencyKey && idempotentSeen.has(m.idempotencyKey)) return { ok: true, messageId: 'dup' };
        const n = (attempts.get(m.to) ?? 0) + 1;
        attempts.set(m.to, n);
        const r = emailBehaviour(m.to, n);
        if (r.ok) {
          if (m.idempotencyKey) idempotentSeen.add(m.idempotencyKey);
          sent.push({ to: m.to, subject: m.subject, html: m.html, key: m.idempotencyKey, headers: m.headers });
        }
        return r;
      },
    },
    sms: {
      name: 'fake-sms', supportsIdempotency: false, reportsDelivery: false,
      send: async (to, text) => {
        const n = (attempts.get(to) ?? 0) + 1;
        attempts.set(to, n);
        const r = smsBehaviour(to, n);
        if (r.ok) sent.push({ to, text });
        return r;
      },
    },
  });
}

// ── Seed ──────────────────────────────────────────────────────────────────
async function mkUser(role: 'CREATOR' | 'BUSINESS' | 'ADMIN', o: Record<string, unknown> = {}, profile: Record<string, unknown> = {}) {
  const u = await prisma.user.create({
    data: {
      email: `${role.toLowerCase()}-${randomUUID()}@test.dev`, password: 'x', role, isEmailVerified: true,
      phone: `+97798${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, isPhoneVerified: true, ...o,
    },
  });
  if (role === 'CREATOR') await prisma.creatorProfile.create({ data: { userId: u.id, fullName: `Creator ${u.id.slice(-4)}`, categories: [], ...profile } });
  if (role === 'BUSINESS') await prisma.businessProfile.create({ data: { userId: u.id, businessName: `Biz ${u.id.slice(-4)}`, categories: [], ...profile } });
  return u;
}

const allCreators = { segments: [{ type: 'CREATOR' as const, filters: { accountStatus: 'ALL' as const } }], includeUserIds: [], excludeUserIds: [] };
const actor = (id: string): svc.Actor => ({ id });

async function confirmEmail(adminId: string, audience: unknown, over: Partial<Parameters<typeof svc.confirm>[0]> = {}) {
  return svc.confirm({
    idempotencyKey: `k-${randomUUID()}`, channel: 'EMAIL', purpose: 'MARKETING', subject: 'Hello {{first_name}}',
    content: '<p>Hi {{name}}, big news.</p><script>alert(1)</script>', audience, ...over,
  }, actor(adminId));
}

async function runToCompletion(id: string) {
  for (let i = 0; i < 20; i++) {
    const out = await processCampaign(id, 30_000);
    if (out.state === 'done') return;
  }
  throw new Error('campaign did not finish');
}

d('Bulk messaging (integration)', () => {
  let admin: Awaited<ReturnType<typeof mkUser>>;
  beforeEach(async () => {
    await resetDb();
    sent.length = 0; attempts.clear(); idempotentSeen.clear(); queued.prepare.length = 0; queued.dispatch.length = 0;
    emailBehaviour = () => ({ ok: true, messageId: `msg-${randomUUID()}` });
    smsBehaviour = () => ({ ok: true, messageId: null });
    installProviders();
    admin = await mkUser('ADMIN');
  });
  afterAll(() => setBulkProvidersForTesting({}));

  it('confirm is idempotent, validates content, and never sends in the request', async () => {
    await mkUser('CREATOR');
    const key = `k-${randomUUID()}`;
    const a = await confirmEmail(admin.id, allCreators, { idempotencyKey: key });
    const b = await confirmEmail(admin.id, allCreators, { idempotencyKey: key });
    expect(b.duplicate).toBe(true);
    expect(b.campaign.id).toBe(a.campaign.id);
    expect(await prisma.bulkCampaign.count()).toBe(1);
    expect(a.campaign.status).toBe('VALIDATING');
    expect(a.campaign.content).not.toContain('script');
    expect(queued.prepare).toEqual([a.campaign.id]);
    expect(sent).toHaveLength(0);

    await expect(confirmEmail(admin.id, allCreators, { subject: '   ' })).rejects.toThrow('Subject is required');
    await expect(confirmEmail(admin.id, allCreators, { content: '<script>x</script>' })).rejects.toThrow('empty');
    await expect(svc.confirm({ idempotencyKey: `k-${randomUUID()}`, channel: 'SMS', purpose: 'ANNOUNCEMENT', content: '<b>hi</b>', audience: allCreators }, actor(admin.id))).rejects.toThrow('HTML');
    await expect(svc.confirm({ idempotencyKey: `k-${randomUUID()}`, channel: 'SMS', purpose: 'ANNOUNCEMENT', content: 'क'.repeat(400), audience: allCreators }, actor(admin.id))).rejects.toThrow('segments');
    await expect(confirmEmail(admin.id, { segments: [], includeUserIds: [], excludeUserIds: [] })).rejects.toThrow('at least one recipient');

    setBulkProvidersForTesting({ email: null, sms: null });
    await expect(confirmEmail(admin.id, allCreators)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('prepares a frozen, de-duplicated, eligibility-checked audience', async () => {
    const ok1 = await mkUser('CREATOR');
    const ok2 = await mkUser('CREATOR', { email: `MiXeD-${randomUUID()}@Test.dev` });
    const suspended = await mkUser('CREATOR', { suspendedAt: new Date(), isActive: false });
    const unverified = await mkUser('CREATOR', { isEmailVerified: false });
    const optedOut = await mkUser('CREATOR', { marketingEmailsEnabled: false });
    const suppressed = await mkUser('CREATOR');
    await prisma.communicationSuppression.create({ data: { channel: 'EMAIL', destination: suppressed.email.toLowerCase(), reason: 'BOUNCED' } });
    const excluded = await mkUser('CREATOR');
    const biz = await mkUser('BUSINESS');
    await mkUser('BUSINESS'); // not selected

    const { campaign } = await confirmEmail(admin.id, { ...allCreators, includeUserIds: [biz.id, ok1.id], excludeUserIds: [excluded.id] });
    // Signs up after confirm → not part of the frozen audience.
    await new Promise((r) => setTimeout(r, 5));
    await mkUser('CREATOR');

    expect(await prepareCampaign(campaign.id)).toBe(true);
    expect(await prepareCampaign(campaign.id)).toBe(false); // already prepared → no-op

    const c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(c.status).toBe('QUEUED');
    expect(c.totalSelected).toBe(7); // ok1, ok2, suspended, unverified, optedOut, suppressed, biz
    expect(c.totalRecipients).toBe(3);
    const rows = await prisma.bulkCampaignRecipient.findMany({ where: { campaignId: campaign.id } });
    const reason = (id: string) => rows.find((r) => r.userId === id)?.errorCode;
    expect(reason(suspended.id)).toBe('ACCOUNT_SUSPENDED');
    expect(reason(unverified.id)).toBe('EMAIL_NOT_VERIFIED');
    expect(reason(optedOut.id)).toBe('UNSUBSCRIBED');
    expect(reason(suppressed.id)).toBe('SUPPRESSED');
    expect(rows.find((r) => r.userId === excluded.id)).toBeUndefined();
    expect(rows.find((r) => r.userId === ok2.id)?.destination).toBe(ok2.email.toLowerCase());
    expect(new Set(rows.filter((r) => r.status === 'PENDING').map((r) => r.userId))).toEqual(new Set([ok1.id, ok2.id, biz.id]));
  });

  it('delivers each recipient exactly once, personalized, in the Kolab layout, and completes', async () => {
    for (let i = 0; i < 12; i++) await mkUser('CREATOR');
    const { campaign } = await confirmEmail(admin.id, allCreators);
    await prepareCampaign(campaign.id);
    // Two runners at once + a third afterwards must still send each message once.
    await Promise.all([processCampaign(campaign.id, 30_000), processCampaign(campaign.id, 30_000)]);
    await runToCompletion(campaign.id);
    await processCampaign(campaign.id, 30_000);

    expect(sent).toHaveLength(12);
    expect(new Set(sent.map((s) => s.to)).size).toBe(12);
    expect(sent[0]!.subject).toMatch(/^Hello Creator/);
    expect(sent[0]!.html).toContain('Kolab Pvt. Ltd.');
    expect(sent[0]!.html).toMatch(/Hi Creator [\w]{4}, big news/);
    expect(sent[0]!.html).toContain('/unsubscribe?u=');
    const c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(c).toMatchObject({ status: 'COMPLETED', sentCount: 12, deliveredCount: 0, failedCount: 0, pendingCount: 0 });
    expect(await prisma.bulkCampaignRecipient.count({ where: { campaignId: campaign.id, status: 'SENT', providerMessageId: { not: null } } })).toBe(12);
  });

  it('retries transient failures with backoff, fails permanent ones, and retry-failed resends only eligible failures', async () => {
    const users = await Promise.all([0, 1, 2].map(() => mkUser('CREATOR')));
    const [flaky, broken, fine] = users.map((u) => u.email.toLowerCase());
    emailBehaviour = (to, n) => {
      if (to === flaky && n === 1) return { ok: false, code: 'RATE_LIMIT_EXCEEDED', message: 'slow down', retryable: true, fatal: false };
      if (to === broken) return { ok: false, code: 'VALIDATION_ERROR', message: 'bad address', retryable: false, fatal: false };
      return { ok: true, messageId: `m-${to}` };
    };
    const { campaign } = await confirmEmail(admin.id, allCreators);
    await prepareCampaign(campaign.id);
    await processCampaign(campaign.id, 3_000);

    const flakyRow = await prisma.bulkCampaignRecipient.findFirstOrThrow({ where: { destination: flaky } });
    expect(flakyRow.status).toBe('PENDING');
    expect(flakyRow.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 20_000);
    await prisma.bulkCampaignRecipient.update({ where: { id: flakyRow.id }, data: { nextAttemptAt: new Date(Date.now() - 1) } });
    await runToCompletion(campaign.id);

    let c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(c).toMatchObject({ status: 'COMPLETED_WITH_ERRORS', sentCount: 2, failedCount: 1 });
    expect(sent.map((s) => s.to).sort()).toEqual([flaky, fine].sort());

    // VALIDATION_ERROR is permanent → nothing retryable.
    await expect(svc.retryFailed(campaign.id, actor(admin.id))).rejects.toThrow('no failed messages');

    // A transient failure that exhausted its retries IS retryable — and only it.
    await prisma.bulkCampaignRecipient.updateMany({ where: { destination: broken }, data: { errorCode: 'NETWORK_ERROR' } });
    emailBehaviour = () => ({ ok: true, messageId: 'm' });
    const r = await svc.retryFailed(campaign.id, actor(admin.id));
    expect(r.requeued).toBe(1);
    await runToCompletion(campaign.id);
    expect(sent.filter((s) => s.to === fine)).toHaveLength(1); // never re-sent
    expect(sent.filter((s) => s.to === broken)).toHaveLength(1);
    c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(c).toMatchObject({ status: 'COMPLETED', sentCount: 3, failedCount: 0 });
  });

  it('stops the campaign on a provider/config error without burning recipients', async () => {
    await mkUser('CREATOR'); await mkUser('CREATOR');
    emailBehaviour = () => ({ ok: false, code: 'INVALID_API_KEY', message: 'bad key', retryable: false, fatal: true });
    const { campaign } = await confirmEmail(admin.id, allCreators);
    await prepareCampaign(campaign.id);
    await processCampaign(campaign.id, 5_000);
    const c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(c.status).toBe('FAILED');
    expect(c.lastError).toContain('INVALID_API_KEY');
    expect(await prisma.bulkCampaignRecipient.count({ where: { campaignId: campaign.id, status: 'PENDING', attemptCount: 0 } })).toBe(2);

    emailBehaviour = () => ({ ok: true, messageId: 'm' });
    await svc.retryFailed(campaign.id, actor(admin.id));
    await runToCompletion(campaign.id);
    expect(sent).toHaveLength(2);
  });

  it('recovers interrupted sends safely: same idempotency key on Resend-like providers, OUTCOME_UNKNOWN otherwise', async () => {
    await mkUser('CREATOR');
    const { campaign } = await confirmEmail(admin.id, allCreators);
    await prepareCampaign(campaign.id);
    // Simulate a crash after the provider accepted the message.
    const row = await prisma.bulkCampaignRecipient.findFirstOrThrow({ where: { campaignId: campaign.id, status: 'PENDING' } });
    idempotentSeen.add(`kolab-bulk-${row.id}-1`);
    await prisma.bulkCampaignRecipient.update({ where: { id: row.id }, data: { status: 'SENDING', attemptCount: 1, lockedAt: new Date(Date.now() - 11 * 60_000) } });
    await runToCompletion(campaign.id);
    expect(sent).toHaveLength(0); // provider de-duplicated the same key
    expect((await prisma.bulkCampaignRecipient.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('SENT');

    // SMS gateway has no idempotency → never re-sent automatically.
    const sms = await svc.confirm({ idempotencyKey: `k-${randomUUID()}`, channel: 'SMS', purpose: 'ANNOUNCEMENT', content: 'Hello from Kolab', audience: allCreators }, actor(admin.id));
    await prepareCampaign(sms.campaign.id);
    await prisma.bulkCampaignRecipient.updateMany({ where: { campaignId: sms.campaign.id, status: 'PENDING' }, data: { status: 'SENDING', attemptCount: 1, lockedAt: new Date(Date.now() - 11 * 60_000) } });
    await recoverStaleSending({ id: sms.campaign.id, channel: 'SMS' });
    await runToCompletion(sms.campaign.id);
    const smsRow = await prisma.bulkCampaignRecipient.findFirstOrThrow({ where: { campaignId: sms.campaign.id, status: { not: 'EXCLUDED' } } });
    expect(smsRow).toMatchObject({ status: 'FAILED', errorCode: 'OUTCOME_UNKNOWN' });
    expect(sent).toHaveLength(0);
    await expect(svc.retryFailed(sms.campaign.id, actor(admin.id))).rejects.toThrow('no failed messages');
  });

  it('tracks delivery, bounces and complaints from webhooks (monotonic)', async () => {
    const [a, b, c] = await Promise.all([mkUser('CREATOR'), mkUser('CREATOR'), mkUser('CREATOR')]);
    const { campaign } = await confirmEmail(admin.id, allCreators);
    await prepareCampaign(campaign.id);
    await runToCompletion(campaign.id);
    const msgId = async (u: { email: string }) => (await prisma.bulkCampaignRecipient.findFirstOrThrow({ where: { destination: u.email.toLowerCase() } })).providerMessageId!;
    const ev = (type: string, u: { email: string }, id: string, extra: Record<string, unknown> = {}) => ({
      type, created_at: new Date().toISOString(), data: { email_id: id, to: [u.email], from: 'x', subject: 's', created_at: '', tags: { campaign_id: campaign.id }, ...extra },
    }) as unknown as WebhookEventPayload;

    await processResendEvent(ev('email.delivered', a, await msgId(a)));
    const bId = await msgId(b);
    await processResendEvent(ev('email.bounced', b, bId, { bounce: { type: 'Permanent', subType: 'General', message: 'mailbox does not exist' } }));
    await processResendEvent(ev('email.delivered', b, bId)); // late/out of order → ignored
    await processResendEvent(ev('email.delivered', c, await msgId(c)));
    await processResendEvent(ev('email.complained', c, await msgId(c)));

    const rows = await prisma.bulkCampaignRecipient.findMany({ where: { campaignId: campaign.id } });
    const st = (u: { email: string }) => rows.find((r) => r.destination === u.email.toLowerCase())!.status;
    expect([st(a), st(b), st(c)]).toEqual(['DELIVERED', 'BOUNCED', 'COMPLAINED']);
    expect(await prisma.communicationSuppression.count({ where: { channel: 'EMAIL', destination: { in: [b.email.toLowerCase(), c.email.toLowerCase()] } } })).toBe(2);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.id } })).marketingEmailsEnabled).toBe(false);
    const camp = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(camp).toMatchObject({ sentCount: 3, deliveredCount: 1, bouncedCount: 2 });

    // The next campaign excludes both automatically.
    const next = await confirmEmail(admin.id, allCreators);
    await prepareCampaign(next.campaign.id);
    expect((await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: next.campaign.id } })).totalRecipients).toBe(1);
  });

  it('pause, resume and cancel', async () => {
    for (let i = 0; i < 3; i++) await mkUser('CREATOR');
    const { campaign } = await confirmEmail(admin.id, allCreators);
    await prepareCampaign(campaign.id);
    await svc.pause(campaign.id, actor(admin.id));
    expect((await processCampaign(campaign.id, 5_000)).state).toBe('done');
    expect(sent).toHaveLength(0);
    await svc.resume(campaign.id, actor(admin.id));
    expect(queued.dispatch).toContain(campaign.id);
    await svc.cancel(campaign.id, actor(admin.id));
    await processCampaign(campaign.id, 5_000);
    expect(sent).toHaveLength(0);
    const c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(c.status).toBe('CANCELLED');
    expect(await prisma.bulkCampaignRecipient.count({ where: { campaignId: campaign.id, status: 'CANCELLED' } })).toBe(3);
    await expect(svc.resume(campaign.id, actor(admin.id))).rejects.toMatchObject({ statusCode: 409 });
  });

  it('SMS: segments computed on confirm, Unicode flag passed, SMS stops at SENT', async () => {
    await mkUser('CREATOR');
    await mkUser('CREATOR', { phone: null });
    const { campaign } = await svc.confirm({ idempotencyKey: `k-${randomUUID()}`, channel: 'SMS', purpose: 'ANNOUNCEMENT', content: 'नमस्ते! '.repeat(12), audience: allCreators }, actor(admin.id));
    expect(campaign).toMatchObject({ smsEncoding: 'UCS-2', smsSegments: 2 });
    await prepareCampaign(campaign.id);
    await runToCompletion(campaign.id);
    const detail = await svc.getCampaign(campaign.id);
    expect(detail).toMatchObject({ status: 'COMPLETED', sentCount: 1, excludedCount: 1, deliveryTracking: false, smsSegmentsSent: 2, smsCostNpr: 1 });
    expect(detail.errors).toEqual([{ code: 'MISSING_PHONE', label: 'No phone number', count: 1 }]);
  });

  it('validation preview reports reasons and SMS cost without creating anything', async () => {
    await mkUser('CREATOR'); await mkUser('CREATOR', { isPhoneVerified: false }); await mkUser('BUSINESS');
    const v = await svc.validateAudience({
      channel: 'SMS', purpose: 'MARKETING', content: 'Hi there',
      audience: { segments: [{ type: 'CREATOR', filters: { accountStatus: 'ACTIVE' } }, { type: 'BUSINESS', filters: { accountStatus: 'ACTIVE' } }], includeUserIds: [], excludeUserIds: [] },
    });
    expect(v.summary).toMatchObject({ totalSelected: 3, valid: 2, excluded: 1, byReason: { PHONE_NOT_VERIFIED: 1 } });
    expect(v.sms).toMatchObject({ encoding: 'GSM-7', segments: 1, totalSegments: 2, estimatedCostNpr: 1 });
    expect(v.exclusions.items[0]).toMatchObject({ reason: 'PHONE_NOT_VERIFIED' });
    expect(await prisma.bulkCampaign.count()).toBe(0);
  });

  it('recipient search filters server-side and marks rows covered by a segment', async () => {
    await mkUser('CREATOR', {}, { district: 'Sunsari', isVerified: true, fullName: 'Sita Rai' });
    await mkUser('CREATOR', {}, { district: 'Kathmandu' });
    await mkUser('BUSINESS', {}, { district: 'Sunsari' });
    const r = await svc.searchRecipients({ type: 'ALL', filters: { accountStatus: 'ACTIVE', district: 'sunsari' }, page: 1, limit: 10, sort: 'newest',
      audience: { segments: [{ type: 'CREATOR', filters: { accountStatus: 'ACTIVE', verified: 'yes' } }], includeUserIds: [], excludeUserIds: [] } });
    expect(r.pagination.total).toBe(2);
    expect(r.items.find((i) => i.type === 'CREATOR')).toMatchObject({ name: 'Sita Rai', inSegment: true });
    expect(r.items.find((i) => i.type === 'BUSINESS')).toMatchObject({ inSegment: false });
    const q = await svc.searchRecipients({ type: 'CREATOR', filters: { accountStatus: 'ACTIVE', q: 'sita' }, page: 1, limit: 10, sort: 'newest' });
    expect(q.pagination.total).toBe(1);
  });

  describe('HTTP', () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/bulk-messaging', bulkMessagingAdminRoutes);
    app.use('/api/communications', communicationsRoutes);
    app.use(errorHandler);
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    afterAll(() => new Promise<void>((r) => server.close(() => r())));
    const call = (path: string, token?: string, body?: unknown) => fetch(`${base}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body ? JSON.stringify(body) : undefined,
    });

    it('rejects unauthenticated and non-admin callers on every admin route', async () => {
      const creator = await mkUser('CREATOR');
      const creatorToken = signAccessToken({ id: creator.id, email: creator.email, role: 'CREATOR' });
      const adminToken = signAccessToken({ id: admin.id, email: admin.email, role: 'ADMIN' });
      for (const [path, body] of [['/api/admin/bulk-messaging/campaigns', undefined], ['/api/admin/bulk-messaging/recipients/search', {}], ['/api/admin/bulk-messaging/ops', undefined]] as const) {
        expect((await call(path, undefined, body)).status).toBe(401);
        expect((await call(path, creatorToken, body)).status).toBe(403);
      }
      expect((await call('/api/admin/bulk-messaging/campaigns', adminToken)).status).toBe(200);
      // Request validation (the app's error handler maps Zod errors to 422).
      expect((await call('/api/admin/bulk-messaging/campaigns', adminToken, { channel: 'FAX' })).status).toBe(422);
      expect((await call('/api/admin/bulk-messaging/recipients/search', adminToken, { filters: { evil: 1 } })).status).toBe(422);
    });

    it('unsubscribe requires a valid signed token', async () => {
      const u = await mkUser('CREATOR');
      expect((await call('/api/communications/unsubscribe', undefined, { u: u.id, c: 'email', t: 'x'.repeat(32) })).status).toBe(400);
      expect((await call('/api/communications/unsubscribe', undefined, { u: u.id, c: 'email', t: unsubscribeToken(u.id, 'EMAIL') })).status).toBe(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).marketingEmailsEnabled).toBe(false);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).marketingSmsEnabled).toBe(true);
    });
  });
});
