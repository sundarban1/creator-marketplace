import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import type { Express, Request } from 'express';
import { env } from '../config/env';
import { getCachedSettings } from '../utils/settingsCache';
import { getRedis } from '../config/redis';
import { logger } from '../config/logger';
import prisma from '../prisma';
import { verifyAccessToken } from '../utils/jwt';

// Same dev-vs-prod relaxation rationale as the other static limiters in
// app.ts: a single dev's dashboard (React StrictMode double-invoking effects,
// hot reloads, manual retries) can burn through a production-sized budget in
// seconds and lock out their own login.
const isProd = env.NODE_ENV === 'production';

async function settingNumber(key: string, fallback: number): Promise<number> {
  const settings = await getCachedSettings();
  const value = Number(settings[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

async function settingEnabled(key: string): Promise<boolean> {
  const settings = await getCachedSettings();
  return settings[key] !== false;
}

// The admin-configurable rateLimit.* settings are seeded into every
// environment's DB at the same production-appropriate values, so a limiter's
// `isProd ? prodValue : devValue` fallback almost never actually applies once
// the settings table has been seeded — dev silently inherits prod's budget.
// This enforces the intended dev floor explicitly instead of relying on the
// DB row being absent; production is unaffected (still just `configured`).
function devFloor(configured: number, floor: number): number {
  return isProd ? configured : Math.max(configured, floor);
}

// express-rate-limit's default store keeps counters in the process's own
// memory, so with the backend running on multiple instances (see render.yaml)
// each instance enforces its own separate budget — a client effectively gets
// N× the intended limit, and every deploy wipes all counters. Routing the
// store through Redis makes the limits global.
//
// Safety: this is only wired up when REDIS_URL is set. If Redis then errors or
// is momentarily unreachable, `passOnStoreError: true` lets the request
// through rather than 500-ing it — a brief window of unlimited is far better
// than an outage on `/api/`. With no REDIS_URL (local dev), the limiters use
// the in-memory store exactly as before.
function withStore(opts: Partial<Options>): Partial<Options> {
  if (!env.REDIS_URL) return opts;
  return {
    ...opts,
    passOnStoreError: true,
    store: new RedisStore({
      prefix: 'rl:',
      sendCommand: async (...args: string[]) => {
        const client = await getRedis();
        if (!client) throw new Error('Redis unavailable for rate-limit store');
        return client.sendCommand(args);
      },
    }),
  };
}

// Thin wrapper so every limiter below picks up the shared store.
const limiter = (opts: Partial<Options>) => rateLimit(withStore(opts));

void getRedis().then((c) => {
  if (env.REDIS_URL && c) logger.info('Rate limiting is using the shared Redis store (global across instances)');
});

// These three mirror the previous static authLimiter/otpLimiter/apiLimiter in
// app.ts, except `limit` is now a function reading the admin-configurable
// rateLimit.* settings (see AdminRepository DEFAULTS) instead of a fixed
// number. `windowMs` stays fixed — express-rate-limit only supports a
// per-request function for `limit`/`max`, not `windowMs`, so the window
// itself can't be changed without recreating the limiter instance.

// Super-admin email/password logins (web /admin) are exempt from the
// IP-based "Too many attempts" lockout — owner decision 2026-12-07, so staff
// sharing an office IP with testers/creators can't be locked out of the
// dashboard. Only /api/auth/login with an email that belongs to an ADMIN
// user is exempt (the body is already parsed — express.json runs first).
// Trade-off: password guessing against admin emails is no longer throttled
// here, so admin accounts must use strong, unique passwords; every failure
// is still logged (AUTH_LOGIN_FAILED) and counted on users.failedLoginCount.
async function isAdminPasswordLogin(req: Request): Promise<boolean> {
  if (!req.originalUrl.startsWith('/api/auth/login')) return false;
  const raw = (req.body as { email?: unknown } | undefined)?.email;
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 320) return false;
  const candidates = [...new Set([raw, raw.trim().toLowerCase()])];
  try {
    const admin = await prisma.user.findFirst({ where: { email: { in: candidates }, role: 'ADMIN' }, select: { id: true } });
    return !!admin;
  } catch {
    return false; // DB hiccup → keep the normal limit
  }
}

// Strict limiter for authentication endpoints (brute-force protection)
export const authLimiter = limiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: async () => devFloor(await settingNumber('rateLimit.login.max', isProd ? 20 : 200), 200),
  skip: async (req: Request) => {
    if (!(await settingEnabled('rateLimit.login.enabled'))) return true;
    return isAdminPasswordLogin(req);
  },
  message: { success: false, message: 'Too many attempts. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
});

// Tighter OTP limiter
export const otpLimiter = limiter({
  windowMs: 10 * 60 * 1000, // 10 minutes
  limit: async () => devFloor(await settingNumber('rateLimit.otp.max', isProd ? 5 : 50), 50),
  skip: () => settingEnabled('rateLimit.otp.enabled').then((enabled) => !enabled),
  message: { success: false, message: 'Too many OTP requests. Please wait 10 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// General API limiter (prevents abuse but allows normal traffic)
export const apiLimiter = limiter({
  windowMs: 60 * 1000, // 1 minute
  limit: async () => devFloor(await settingNumber('rateLimit.apiRequests.max', isProd ? 120 : 1000), 1000),
  message: { success: false, message: 'Too many requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
  // Per signed-in user, not per IP — see userOrIpKey (CGNAT shared IPs).
  keyGenerator: userOrIpKey('api'),
  // Skip health checks and messaging routes (chat needs high-frequency polling),
  // or the whole limiter if the admin has turned it off.
  skip: async (req: Request) => {
    if (req.path === '/health' || req.path.startsWith('/api/messaging/')) return true;
    return !(await settingEnabled('rateLimit.apiRequests.enabled'));
  },
});

// Anonymous natural-language creator search (landing hero → /creators/search).
// Public and unauthenticated, and each call runs a ranked search plus a few
// counts, so it gets its own per-IP budget well under the general API limit —
// generous for a person refining a search, tight for a scraper.
export const publicSearchLimiter = limiter({
  windowMs: 60 * 1000, // 1 minute
  limit: async () => devFloor(await settingNumber('rateLimit.publicSearch.max', isProd ? 30 : 300), 300),
  message: { success: false, message: 'Too many searches. Please wait a moment and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Per-user (not per-IP) limiter for sending chat messages — applies equally
// to creators and businesses. Placed after `authenticate` on its route so
// `req.user` is populated for the key.
export const perUserMessageLimiter = limiter({
  windowMs: 60 * 1000, // 1 minute
  limit: () => settingNumber('rateLimit.messages.maxPerMinute', 20),
  skip: () => settingEnabled('rateLimit.messages.enabled').then((enabled) => !enabled),
  keyGenerator: (req: Request) => req.user!.id,
  message: { success: false, message: 'You are sending messages too quickly. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Share Opportunity — minting share links is per signed-in creator (a person
// tapping Share a few times a minute is normal; hundreds is a script).
export const opportunityShareCreateLimiter = limiter({
  windowMs: 60 * 1000,
  limit: isProd ? 30 : 300,
  keyGenerator: (req: Request) => req.user!.id,
  message: { success: false, message: 'Too many share requests. Please wait a moment.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Share-link visits are public, so per-IP — generous for real browsing, tight
// enough that a loop can't meaningfully inflate click counts (which are also
// de-duplicated per viewer, see OpportunityShareService.recordVisit).
export const opportunityShareVisitLimiter = limiter({
  windowMs: 60 * 1000,
  limit: isProd ? 30 : 300,
  message: { success: false, message: 'Too many requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// UGC reports — per signed-in user. Enough for someone genuinely flagging
// several items in a session; mass-reporting campaigns hit the wall.
export const reportSubmitLimiter = limiter({
  windowMs: 60 * 60 * 1000,
  limit: isProd ? 20 : 200,
  keyGenerator: (req: Request) => req.user!.id,
  message: { success: false, message: 'You’ve sent a lot of reports recently. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Admin Bulk Messaging — per admin. Confirming a campaign / retrying failed
// messages is a deliberate, rare action; tests are more frequent but each one
// is a real (billed) send.
export const bulkConfirmLimiter = limiter({
  windowMs: 60 * 60 * 1000,
  limit: isProd ? 20 : 200,
  keyGenerator: (req: Request) => `bulk-confirm:${req.user!.id}`,
  message: { success: false, message: 'Too many campaigns sent in the last hour. Please wait before sending another.' },
  standardHeaders: true,
  legacyHeaders: false,
});

export const bulkTestLimiter = limiter({
  windowMs: 60 * 60 * 1000,
  limit: isProd ? 30 : 300,
  keyGenerator: (req: Request) => `bulk-test:${req.user!.id}`,
  message: { success: false, message: 'Too many test messages in the last hour. Please wait a little.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Messaging routes need a much higher ceiling for real-time chat
const messagingLimiter = limiter({
  windowMs: 60 * 1000,
  max: 600,
  message: { success: false, message: 'Too many requests. Please slow down in chat.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Upload limiters are mounted with app.use() ahead of the routers, so
// `authenticate` hasn't run yet and req.user is empty. Keying by IP alone made
// every user behind one public address share a single budget — Nepali mobile
// carriers put huge numbers of subscribers behind carrier-grade NAT, so real
// users hit "Too many upload requests." on their first avatar upload (Sentry,
// iOS build 48, 2026-12-16). Verify the bearer token here and key per user;
// fall back to IP only for missing/invalid tokens (which `authenticate` then
// rejects with a 401 before any multipart parsing anyway).
function userOrIpKey(prefix: string) {
  return (req: Request): string => {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      try {
        return `${prefix}:u:${verifyAccessToken(header.slice(7)).id}`;
      } catch {
        // invalid/expired — fall through to IP
      }
    }
    return `${prefix}:ip:${ipKeyGenerator(req.ip ?? '')}`;
  };
}

// Upload endpoints need a higher limit (multipart payloads)
const uploadLimiter = limiter({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKey('upload'),
  message: { success: false, message: 'Too many upload requests.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// AI generation is slow/costly — keep this tight, but key it PER USER (same
// CGNAT reasoning as uploadLimiter above). Keyed by IP with max 5, every
// business behind one carrier address shared a single 5/min budget, and the
// guided paid-campaign flow alone makes several calls (generate → refine →
// suggest-description → transcribe), so creators hit "Too many AI generation
// requests" on their first campaign.
const aiGenerateLimiter = limiter({
  windowMs: 60 * 1000,
  max: isProd ? 20 : 100,
  keyGenerator: userOrIpKey('ai'),
  message: { success: false, message: 'Too many AI generation requests. Please wait a moment.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Public, unauthenticated contact form — tight limit to deter spam
const publicContactLimiter = limiter({
  windowMs: 15 * 60 * 1000,
  max: isProd ? 5 : 50,
  message: { success: false, message: 'Too many messages sent. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Mounts every path-specific limiter above onto the app. Order matters only
// in that the general /api/ limiter is applied first and more specific paths
// layer additional limiters on top of it.
export function applyRateLimits(app: Express): void {
  // General limiter for all /api/* routes (messaging gets its own instead, below)
  app.use('/api/', apiLimiter);
  app.use('/api/messaging/', messagingLimiter);

  // Auth-specific limiters
  app.use('/api/auth/login',           authLimiter);
  app.use('/api/auth/register',        authLimiter);
  app.use('/api/auth/forgot-password', authLimiter);
  app.use('/api/auth/verify-otp',      otpLimiter);
  app.use('/api/auth/resend-otp',      otpLimiter);
  // Social sign-in endpoints — same brute-force surface as password login.
  app.use('/api/auth/google',          authLimiter);
  app.use('/api/auth/facebook',        authLimiter);
  app.use('/api/auth/apple',           authLimiter);
  // Public, unauthenticated biometric endpoints — same brute-force surface
  // as password login (challenge lets someone probe deviceIds; verify lets
  // someone try forged signatures).
  app.use('/api/auth/biometric/challenge', authLimiter);
  app.use('/api/auth/biometric/verify',    authLimiter);

  // Upload endpoints
  app.use('/api/creator/avatar',          uploadLimiter);
  app.use('/api/business/logo',           uploadLimiter);
  app.use('/api/campaigns/feature-image', uploadLimiter);

  // AI generation
  app.use('/api/campaigns/ai/generate',              aiGenerateLimiter);
  app.use('/api/campaigns/ai/generate-event',        aiGenerateLimiter);
  app.use('/api/campaigns/ai/suggest-description',   aiGenerateLimiter);
  app.use('/api/ai-assistant/transcribe',            aiGenerateLimiter);

  // Public contact form
  app.use('/api/support/contact-public', publicContactLimiter);
}
