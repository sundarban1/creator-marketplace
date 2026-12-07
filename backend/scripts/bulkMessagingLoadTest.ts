/* eslint-disable no-console */
// Bulk Messaging load test — DESTRUCTIVE to the target database (truncates
// users and bulk tables). Run only against a throwaway database:
//
//   TEST_DATABASE_URL=postgresql://…/creatormarket_test npm run loadtest:bulk -- 100 1000 10000 50000
//
// Uses an in-memory provider (no real email/SMS) with a 0.2% transient-failure
// rate and optional simulated latency (LOADTEST_LATENCY_MS, default 0), with
// the send rate uncapped, so what's measured is OUR pipeline: API-side confirm/validation
// latency, preparation (audience resolve + eligibility + bulk insert),
// dispatch throughput, memory, duplicate prevention and crash recovery.
// Real-world throughput is bounded by BULK_*_RATE_PER_SEC (provider limits).
const url = process.env.TEST_DATABASE_URL;
if (!url) { console.error('Set TEST_DATABASE_URL to a throwaway database.'); process.exit(1); }
process.env.DATABASE_URL = url;
process.env.REDIS_QUEUE_URL = '';
process.env.REDIS_URL = '';
process.env.BULK_EMAIL_RATE_PER_SEC = '100';
process.env.BULK_BATCH_SIZE = process.env.BULK_BATCH_SIZE ?? '100';
process.env.LOG_LEVEL = 'warn';
process.env.NODE_ENV = 'test'; // no per-query logging
process.env.DB_CONNECTION_LIMIT = '10';

async function main() {
  const { randomUUID } = await import('crypto');
  const { default: prisma } = await import('../src/prisma');
  const svc = await import('../src/modules/bulk-messaging/bulk-messaging.service');
  const { prepareCampaign } = await import('../src/modules/bulk-messaging/preparation');
  const { processCampaign } = await import('../src/modules/bulk-messaging/dispatcher');
  const { setBulkProvidersForTesting } = await import('../src/modules/bulk-messaging/providers');
  const { disableGlobalRateLimitForTesting } = await import('../src/modules/bulk-messaging/rateLimiter');
  disableGlobalRateLimitForTesting();

  const sizes = process.argv.slice(2).map(Number).filter((n) => n > 0);
  const LATENCY_MS = Number(process.env.LOADTEST_LATENCY_MS ?? 0);

  const deliveries = new Map<string, number>();
  let calls = 0;
  setBulkProvidersForTesting({
    email: {
      name: 'loadtest', supportsIdempotency: true, reportsDelivery: false,
      send: async (m) => {
        calls++;
        if (LATENCY_MS) await new Promise((r) => setTimeout(r, LATENCY_MS));
        if (Math.random() < 0.002) return { ok: false, code: 'RATE_LIMIT_EXCEEDED', message: 'simulated', retryable: true, fatal: false };
        deliveries.set(m.to, (deliveries.get(m.to) ?? 0) + 1);
        return { ok: true, messageId: randomUUID() };
      },
    },
  });

  const truncate = () => prisma.$executeRawUnsafe('TRUNCATE "bulk_campaign_recipients","bulk_campaigns","communication_suppressions","creator_profiles","business_profiles","users" RESTART IDENTITY CASCADE');
  const ms = (t: number) => `${Math.round(performance.now() - t)} ms`;
  const mb = () => `${Math.round(process.memoryUsage().rss / 1e6)} MB`;

  console.log(`\nBulk messaging load test — simulated provider latency ${LATENCY_MS} ms, batch ${process.env.BULK_BATCH_SIZE}\n`);
  for (const n of sizes) {
    await truncate();
    deliveries.clear(); calls = 0;
    const admin = await prisma.user.create({ data: { email: `admin-${randomUUID()}@load.test`, password: 'x', role: 'ADMIN' } });

    let t = performance.now();
    for (let i = 0; i < n; i += 5000) {
      const users = Array.from({ length: Math.min(5000, n - i) }, (_, k) => ({
        id: `lt${i + k}`, email: `user${i + k}@load.test`, password: 'x', role: 'CREATOR' as const,
        isEmailVerified: (i + k) % 50 !== 0, // 2% unverified → excluded
      }));
      await prisma.user.createMany({ data: users });
      await prisma.creatorProfile.createMany({ data: users.map((u) => ({ userId: u.id, fullName: `Creator ${u.id}`, categories: [], district: 'Sunsari' })) });
    }
    const seedTime = ms(t);
    const audience = { segments: [{ type: 'CREATOR' as const, filters: { accountStatus: 'ACTIVE' as const, district: 'Sunsari' } }], includeUserIds: [], excludeUserIds: [] };

    t = performance.now();
    await svc.searchRecipients({ type: 'CREATOR', filters: { accountStatus: 'ACTIVE', district: 'Sunsari' }, page: 3, limit: 25, sort: 'newest', audience });
    const searchTime = ms(t);
    t = performance.now();
    await svc.audienceSummary(audience);
    const countTime = ms(t);
    t = performance.now();
    const v = await svc.validateAudience({ channel: 'EMAIL', purpose: 'ANNOUNCEMENT', audience });
    const validateTime = ms(t);

    t = performance.now();
    const key = `lt-${randomUUID()}`;
    const body = { idempotencyKey: key, channel: 'EMAIL' as const, purpose: 'MARKETING' as const, subject: 'Hello {{first_name}}', content: '<p>Hi {{name}}, news from <strong>Kolab</strong>.</p>', audience };
    const [{ campaign }, dup] = await Promise.all([svc.confirm(body, { id: admin.id }), svc.confirm(body, { id: admin.id }).catch(() => null)]);
    const confirmTime = ms(t);
    const campaigns = await prisma.bulkCampaign.count();

    t = performance.now();
    await prepareCampaign(campaign.id);
    const prepareTime = ms(t);
    const rssAfterPrepare = mb();

    // Crash simulation: claim 50 rows as if a worker died mid-send.
    await prisma.$executeRawUnsafe(`UPDATE "bulk_campaign_recipients" SET "status"='SENDING',"attemptCount"=1,"lockedAt"=now() - interval '11 minutes' WHERE "id" IN (SELECT "id" FROM "bulk_campaign_recipients" WHERE "campaignId"='${campaign.id}' AND "status"='PENDING' LIMIT 50)`);

    t = performance.now();
    let peak = process.memoryUsage().rss;
    const mem = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 250);
    // One runner per campaign (the per-campaign lock), exactly as in production;
    // a second worker would find the lock held. Recovery of the 50 "crashed"
    // rows happens at the start of the run.
    const runner = async () => {
      for (;;) {
        const out = await processCampaign(campaign.id, 60_000);
        if (out.state === 'done') return;
        if (out.state === 'locked') { await new Promise((r) => setTimeout(r, 200)); continue; }
        if (out.delayMs) {
          // Fast-forward backoff for the test.
          await prisma.bulkCampaignRecipient.updateMany({ where: { campaignId: campaign.id, status: 'PENDING' }, data: { nextAttemptAt: null } });
        }
      }
    };
    await runner();
    clearInterval(mem);
    const dispatchMs = performance.now() - t;

    const c = await prisma.bulkCampaign.findUniqueOrThrow({ where: { id: campaign.id } });
    const dupDeliveries = [...deliveries.values()].filter((x) => x > 1).length;
    console.log(JSON.stringify({
      recipients: n, seed: seedTime,
      api: { searchPage: searchTime, audienceCount: countTime, validatePreview: validateTime, confirm: confirmTime },
      duplicateConfirmReturnedSameCampaign: dup?.campaign.id === campaign.id && campaigns === 1,
      prepare: prepareTime, valid: v.summary.valid, excluded: v.summary.excluded,
      dispatch: { ms: Math.round(dispatchMs), perSec: Math.round((c.sentCount / dispatchMs) * 1000), providerCalls: calls },
      result: { status: c.status, sent: c.sentCount, failed: c.failedCount, pending: c.pendingCount },
      duplicateDeliveries: dupDeliveries,
      memory: { afterPrepare: rssAfterPrepare, peakDuringDispatch: `${Math.round(peak / 1e6)} MB` },
    }));
  }
  await truncate();
  await prisma.$disconnect();
}

main().catch((err) => { console.error(err); process.exit(1); });
