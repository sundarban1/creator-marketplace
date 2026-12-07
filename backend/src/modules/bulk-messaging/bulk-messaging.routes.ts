// /api/admin/bulk-messaging   — ADMIN only (enforced here, not just in the UI)
// /api/webhooks/resend        — provider delivery events (signature-verified)
// /api/communications         — public unsubscribe endpoints (signed tokens)
import { Router, type Request, type Response, type NextFunction } from 'express';
import { Resend } from 'resend';
import { z } from 'zod';
import { authenticate, authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { bulkConfirmLimiter, bulkTestLimiter } from '../../middleware/rateLimit';
import { AppError } from '../../middleware/error';
import { HttpStatus } from '../../constants/httpStatus';
import { success } from '../../utils/response';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import prisma from '../../prisma';
import { filtersSchema, audienceTypeSchema } from './audience';
import { EXCLUSION_REASONS, type ExclusionReason } from './contact';
import * as svc from './bulk-messaging.service';
import { verifyUnsubscribeToken } from './unsubscribe';
import { enqueueWebhook } from '../../queues/bulkMessagingQueue';

type H = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: H, message = 'OK') => async (req: Request, res: Response, next: NextFunction) => {
  try { success(res, await fn(req, res), message); } catch (err) { next(err); }
};
const actor = (req: Request): svc.Actor => ({
  id: req.user!.id, ip: req.ip, userAgent: req.get('user-agent') ?? undefined, requestId: (req as Request & { id?: string }).id,
});

const channel = z.enum(['EMAIL', 'SMS']);
const purpose = z.enum(['ANNOUNCEMENT', 'MARKETING']).default('ANNOUNCEMENT');
const audience = z.unknown(); // validated by the service (audienceSchema) so errors stay specific
const compose = {
  channel,
  purpose,
  title: z.string().trim().max(150).optional(),
  subject: z.string().max(400).optional(),
  // Size is enforced precisely by the service (sanitized HTML / SMS segments).
  content: z.string().max(200_000),
};
const page = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) };
const id = z.string().trim().min(1).max(64);

// ── Admin ───────────────────────────────────────────────────────────────────
export const bulkMessagingAdminRoutes = Router();
bulkMessagingAdminRoutes.use(authenticate, authorize('ADMIN'));

bulkMessagingAdminRoutes.get('/options', wrap(() => svc.filterOptions()));

bulkMessagingAdminRoutes.post('/recipients/search', validate(z.object({
  type: z.union([audienceTypeSchema, z.literal('ALL')]).default('ALL'),
  filters: filtersSchema.default({}),
  sort: z.enum(['newest', 'oldest', 'email']).default('newest'),
  audience: audience.optional(),
  ...page,
})), wrap((req) => svc.searchRecipients(req.body)));

bulkMessagingAdminRoutes.post('/audience/summary', validate(z.object({ audience })), wrap((req) => svc.audienceSummary(req.body.audience)));

bulkMessagingAdminRoutes.post('/validate', validate(z.object({
  channel, purpose, audience,
  content: z.string().max(200_000).optional(),
  exclusionsPage: z.coerce.number().int().min(1).optional(),
  exclusionReason: z.enum(Object.keys(EXCLUSION_REASONS) as [ExclusionReason, ...ExclusionReason[]]).optional(),
})), wrap((req) => svc.validateAudience(req.body)));

bulkMessagingAdminRoutes.post('/preview', validate(z.object({ purpose, subject: z.string().max(400), content: z.string().max(200_000) })),
  wrap((req) => svc.previewEmail(req.body, req.user!.id)));

bulkMessagingAdminRoutes.post('/test', bulkTestLimiter, validate(z.object({ ...compose, to: z.string().trim().max(254).optional() })),
  wrap((req) => svc.sendTest(req.body, actor(req)), 'Test message sent'));

bulkMessagingAdminRoutes.post('/drafts', validate(z.object({ ...compose, content: z.string().max(200_000).default(''), id: id.optional(), audience })),
  wrap((req) => svc.saveDraft(req.body, actor(req)), 'Draft saved'));
bulkMessagingAdminRoutes.delete('/drafts/:id', wrap(async (req) => { await svc.deleteDraft(req.params.id!, actor(req)); return null; }, 'Draft deleted'));

bulkMessagingAdminRoutes.post('/campaigns', bulkConfirmLimiter, validate(z.object({
  ...compose,
  audience,
  idempotencyKey: z.string().trim().min(8).max(100).regex(/^[\w-]+$/),
  draftId: id.optional(),
  scheduledAt: z.coerce.date().nullable().optional(),
})), wrap(async (req, res) => {
  const out = await svc.confirm(req.body, actor(req));
  res.status(out.duplicate ? HttpStatus.OK : 201);
  return out;
}, 'Campaign queued'));

bulkMessagingAdminRoutes.get('/campaigns', validate(z.object({
  ...page,
  status: z.enum(['DRAFT', 'SCHEDULED', 'VALIDATING', 'QUEUED', 'PROCESSING', 'PAUSED', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELLED']).optional(),
  channel: channel.optional(),
  q: z.string().trim().max(120).optional(),
  drafts: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
}), 'query'), wrap((req) => svc.listCampaigns(req.query as never)));

bulkMessagingAdminRoutes.get('/campaigns/:id', wrap((req) => svc.getCampaign(req.params.id!)));
bulkMessagingAdminRoutes.get('/campaigns/:id/recipients', validate(z.object({
  ...page,
  status: z.enum(['PENDING', 'SENDING', 'SENT', 'DELIVERED', 'BOUNCED', 'COMPLAINED', 'FAILED', 'EXCLUDED', 'CANCELLED']).optional(),
  q: z.string().trim().max(120).optional(),
}), 'query'), wrap((req) => svc.listCampaignRecipients(req.params.id!, req.query as never)));

bulkMessagingAdminRoutes.post('/campaigns/:id/pause', wrap((req) => svc.pause(req.params.id!, actor(req)), 'Campaign paused'));
bulkMessagingAdminRoutes.post('/campaigns/:id/resume', wrap((req) => svc.resume(req.params.id!, actor(req)), 'Campaign resumed'));
bulkMessagingAdminRoutes.post('/campaigns/:id/cancel', wrap((req) => svc.cancel(req.params.id!, actor(req)), 'Campaign cancelled'));
bulkMessagingAdminRoutes.post('/campaigns/:id/retry-failed', bulkConfirmLimiter, wrap((req) => svc.retryFailed(req.params.id!, actor(req)), 'Failed messages re-queued'));

bulkMessagingAdminRoutes.get('/ops', wrap(() => svc.getOpsStats()));

// ── Provider webhooks ───────────────────────────────────────────────────────
export const bulkMessagingWebhookRoutes = Router();

bulkMessagingWebhookRoutes.post('/resend', async (req: Request, res: Response) => {
  if (!env.RESEND_WEBHOOK_SECRET) {
    logger.warn('Resend webhook received but RESEND_WEBHOOK_SECRET is unset — rejected');
    res.status(503).json({ success: false, message: 'Webhook not configured' });
    return;
  }
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  const headers = { id: req.get('svix-id') ?? '', timestamp: req.get('svix-timestamp') ?? '', signature: req.get('svix-signature') ?? '' };
  let event;
  try {
    if (!raw || !headers.id) throw new Error('missing body or headers');
    // Verifies the HMAC signature and rejects stale timestamps (replay).
    event = new Resend(env.RESEND_API_KEY ?? 're_unused').webhooks.verify({ payload: raw.toString('utf8'), headers, webhookSecret: env.RESEND_WEBHOOK_SECRET });
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'Resend webhook signature rejected');
    res.status(401).json({ success: false, message: 'Invalid signature' });
    return;
  }
  try {
    await enqueueWebhook(headers.id, event);
    res.status(200).json({ success: true });
  } catch (err) {
    // 5xx → Resend retries the delivery later.
    logger.error({ err }, 'Resend webhook could not be queued');
    res.status(500).json({ success: false });
  }
});

// ── Public: unsubscribe ─────────────────────────────────────────────────────
export const communicationsRoutes = Router();

const unsubSchema = z.object({ u: id, c: z.enum(['email', 'sms']), t: z.string().trim().min(10).max(64), resubscribe: z.boolean().optional() });

async function applyUnsubscribe(input: z.infer<typeof unsubSchema>) {
  const ch = input.c === 'email' ? 'EMAIL' : 'SMS';
  if (!verifyUnsubscribeToken(input.u, ch, input.t)) throw new AppError('This unsubscribe link is invalid or has expired', HttpStatus.BAD_REQUEST);
  const enabled = !!input.resubscribe;
  const r = await prisma.user.updateMany({ where: { id: input.u }, data: ch === 'EMAIL' ? { marketingEmailsEnabled: enabled } : { marketingSmsEnabled: enabled } });
  if (!r.count) throw new AppError('Account not found', HttpStatus.NOT_FOUND);
  logger.info({ event: enabled ? 'bulk.resubscribed' : 'bulk.unsubscribed', userId: input.u, channel: ch }, 'marketing preference changed');
  return { channel: ch, subscribed: enabled };
}

// From the /unsubscribe page (button click — link scanners only GET the page).
communicationsRoutes.post('/unsubscribe', validate(unsubSchema), wrap((req) => applyUnsubscribe(req.body), 'Preference updated'));

// RFC 8058 one-click: mail apps POST here directly ("List-Unsubscribe=One-Click").
communicationsRoutes.post('/unsubscribe/one-click', validate(unsubSchema.omit({ resubscribe: true }), 'query'), async (req, res) => {
  try {
    await applyUnsubscribe(req.query as unknown as z.infer<typeof unsubSchema>);
    res.status(200).send('Unsubscribed');
  } catch {
    res.status(400).send('Invalid unsubscribe link');
  }
});
