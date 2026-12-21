import { CampaignStatus, ApplicationStatus, CampaignType, WorkStatus, Prisma } from '@prisma/client';
import { screenContent, enforceScreen } from '../../moderation/contentScreening';
import { hiddenFor, isBlockedEitherWay } from '../moderation/block.service';
import { v2 as cloudinary } from 'cloudinary';
import { randomUUID } from 'crypto';
import prisma from '../../prisma';
import { CreditsRepository } from '../credits/credits.repository';
import { recordCreditsTransaction } from '../credits/credits.ledger';
import { AppError } from '../../middleware/error';
import { getDict } from '../../i18n';
import { generateUniqueSlug } from '../../utils/slug';
import { toCampaignDto, toApplicationDto, toActivityLogDto, toEventQuestionDto, type DeliverableVideo, type DeliverableFile } from './campaign.dto';
import { videoThumbnailUrl, videoPlaybackUrl, deleteVideo, MAX_VIDEO_SIZE_BYTES, uploadImage as uploadImageToCloudinary, uploadRawFile, deleteImage, deleteRawFile } from '../../utils/cloudinary';
import { createVideoUploadPlan, finalizeR2Object, completeR2Multipart, deleteR2Object, abortR2Multipart } from '../../utils/r2Media';
import { BusinessRepository } from '../business/business.repository';
import { CreatorRepository } from '../creator/creator.repository';
import { CampaignRepository } from './campaign.repository';
import { FavoriteRepository } from '../creator/favorite.repository';
import { AdminRepository, numericSetting } from '../admin/admin.repository';
import { CategoryRepository } from '../category/category.repository';
import { notificationService } from '../notifications/notification.service';
import { notify, collaborationWebUrl, NotificationEvent, applicationPushWindow, applicationPushKey } from '../notifications/notify';
import { getReminderTimings } from '../notifications/reminder-config';
import { contractService } from '../contract/contract.service';
import { analyticsService } from '../analytics/analytics.service';
import { MessagingService } from '../messaging/messaging.service';
import { emitToRole } from '../../socket';
import { logger } from '../../config/logger';
import { reportError, LogEvent } from '../../config/observability';
import { invitationService } from './invitation/invitation.service';
import { logActivity, getActivityForEntity } from '../logging/activity.service';
import { recordCampaignEvent, recordCampaignEventTx } from './campaign-events';
import { assertWorkTransition, assertEscrowTransition } from './application-state-machine';
import { getEscrowTimings, deadlineFromNow } from './escrow-config';
import { createRefundRequestInTx, REFUND_REASON } from '../refund/refund.core';
import { assertApplicationWindowOpen, expireOpenInvitations } from './proposal-deadline.service';
import { escrowService, lockApplication } from './escrow.service';
import { ActivityAction, AuditAction, EntityType } from '../logging/logging.constants';
import { logAudit } from '../logging/audit.service';
import { translateFields, translateMany } from '../../utils/translation';
import { haversineKm } from '../../utils/geo';
import { env, frontendBaseUrl } from '../../config/env';
import { initiateKhaltiPayment as khaltiInitiate, lookupKhaltiPayment as khaltiLookup } from '../../utils/khalti';
import { buildEsewaSignedFields, decodeEsewaResponse, verifyEsewaSignature, checkEsewaStatus, parseEsewaAmount, friendlyEsewaStatusMessage, type EsewaFormFields } from '../../utils/esewa';
import { buildConnectIpsSignedFields, validateConnectIpsTxn, friendlyConnectIpsStatusMessage, newConnectIpsTxnId, isConnectIpsConfigured, toPaisa, type ConnectIpsFormFields } from '../../utils/connectips';
import { HttpStatus } from '../../constants/httpStatus';
import { assertPublishable, assessCampaign, guidedPersistFields } from './campaign.guided';
import { campaignReviewService, skipsReview, SUBMITTED_FOR_REVIEW_MESSAGE } from './campaign-review.service';
import { APPROVED_STATUSES, contentChanges, isCreatorVisible, materialChanges } from './campaign-review.rules';
import {
  sendPaymentSecuredEmail,
  sendWorkStartedEmail,
  sendWorkSubmittedEmail,
  sendWorkApprovedEmail,
  sendRevisionRequestEmail,
  sendEventAcceptedEmail,
  sendCampaignCancelledEmail,
} from '../../utils/email';

// 'platforms' is deliberately excluded (unlike 'category', which keeps its
// own untranslated 'categoryKey' alongside the translated display field) —
// it's matched by exact string against the admin platform catalog on the
// client (see mobile's getPlatformMeta) to resolve each platform's icon, and
// is never itself shown to the user as label text. Translating it (e.g.
// "Instagram" -> "इन्स्टाग्राम") broke that match, silently falling back to a
// generic globe icon for every platform once the UI language was Nepali.
// 'title' is deliberately excluded too — it's the event/campaign name the
// business chose (a proper noun, same category as a person's name), not
// descriptive prose; translating it would show creators a name the business
// never wrote.
const CAMPAIGN_FIELDS = ['description', 'category', 'goals', 'contentType', 'deliverables', 'paymentType', 'location', 'venue', 'benefits'] as const;

// The ONE source of truth for what a business pays for an application —
// returned to the pay modal (GET /applications/:appId/payment-breakdown, web +
// mobile render it as-is, never recomputing) and charged through
// Khalti/eSewa/connectIPS (applicationTotalNpr below).
// Rates come from PlatformSetting ('platform.paymentFeePercent' /
// 'platform.paymentTaxPercent'), not 'platform.commission' (a separate,
// campaign-creation-time value used only for the contract text).
// 'platform.paymentFeeEnabled' OFF (admin "Charge platform fee" switch) =
// Kolab charges no platform fee: fee and the VAT on it drop to 0, but the
// standard fee/percent is still reported so the UI can show it struck through. Amounts are rounded to the paisa.
export interface PaymentBreakdown {
  currency:           'NPR';
  creatorRate:        number;
  standardFeePercent: number;
  standardFee:        number;
  feeWaived:          boolean;
  platformFee:        number;
  taxPercent:         number;
  taxApplicable:      boolean;
  tax:                number;
  total:              number;
  creatorReceives:    number;
}

const roundPaisa = (n: number) => Math.round(n * 100) / 100;

export async function computePaymentBreakdown(adminRepo: AdminRepository, proposedRate: number): Promise<PaymentBreakdown> {
  const [feePercent, taxPercent, enabledRaw] = await Promise.all([
    adminRepo.getSetting('platform.paymentFeePercent').then((v) => numericSetting(v, 5)),
    adminRepo.getSetting('platform.paymentTaxPercent').then((v) => numericSetting(v, 13)),
    adminRepo.getSetting('platform.paymentFeeEnabled'),
  ]);
  const creatorRate = roundPaisa(proposedRate);
  const standardFee = roundPaisa(creatorRate * (feePercent / 100));
  const feeWaived   = enabledRaw === false || enabledRaw === 'false' || feePercent === 0;
  const platformFee = feeWaived ? 0 : standardFee;
  const tax         = roundPaisa(platformFee * (taxPercent / 100));
  return {
    currency:           'NPR',
    creatorRate,
    standardFeePercent: feePercent,
    standardFee,
    feeWaived,
    platformFee,
    taxPercent,
    taxApplicable:      tax > 0,
    tax,
    total:              roundPaisa(creatorRate + platformFee + tax),
    creatorReceives:    creatorRate,
  };
}

async function applicationTotalNpr(adminRepo: AdminRepository, proposedRate: number): Promise<number> {
  return (await computePaymentBreakdown(adminRepo, proposedRate)).total;
}

// A deliverable can only take a submission (or new uploads) while it is open:
// not overdue (needs an approved extension first), not closed, and — for work
// in progress — not past its deadline at this instant.
function assertDeliverableOpenForSubmission(app: { workStatus: string; contentDeadline: Date | null; deliverableClosedAt?: Date | null }) {
  if (app.workStatus === 'CONTENT_OVERDUE') {
    throw new AppError('Your submission deadline has passed. Request an extension — the business must approve it before you can submit.', HttpStatus.CONFLICT);
  }
  if (app.workStatus === 'CREATOR_FAILED' || app.workStatus === 'CANCELLED' || app.deliverableClosedAt) {
    throw new AppError('This deliverable is closed and no longer accepts submissions.', HttpStatus.CONFLICT);
  }
  if (app.workStatus === 'IN_PROGRESS' && app.contentDeadline && app.contentDeadline < new Date()) {
    throw new AppError('The submission deadline has passed. You can request an extension once the deliverable is marked overdue.', HttpStatus.CONFLICT);
  }
}

// MP4 (H.264/AAC) is preferred; MOV is accepted and delivered as MP4 via
// videoPlaybackUrl. Mirrors messaging.service.ts's same allow-list.
// Payment methods backed by a real gateway — these must finalize through
// their own verified callback, never payForApplication's instant path.
const GATEWAY_METHODS = new Set(['esewa', 'khalti', 'connectips']);

// Money the business deposited into Kolab's own bank account / eSewa wallet
// outside the app; an admin records it (CampaignService.recordOfflinePayment).
export const OFFLINE_PAYMENT_METHODS = ['bank_transfer', 'esewa_wallet'] as const;
export type OfflinePaymentMethod = typeof OFFLINE_PAYMENT_METHODS[number];

// connectIPS reconciliation window: an open attempt is first re-checked after a
// few minutes (time to finish OTP), and given up on after a day.
const CONNECTIPS_RECONCILE_AFTER_MS = 3 * 60_000;
const CONNECTIPS_EXPIRE_AFTER_MS = 24 * 60 * 60_000;

const ALLOWED_DELIVERABLE_VIDEO_FORMATS = new Set(['mp4', 'mov', 'qt']);

// Non-destructive cap, not the avatar-style 400x400 face-crop — these are
// arbitrary content photos, not portraits. Mirrors messaging.service.ts's
// ATTACHMENT_IMAGE_TRANSFORMATION for chat image attachments.
const DELIVERABLE_IMAGE_TRANSFORMATION = [{ width: 1600, crop: 'limit' }];

// Deliverable *files* (images/PDF/DOCX) store their publicId bare, e.g.
// `deliverable_<appId>_...` — unlike deliverable *videos*, which capture
// Cloudinary's own response and so already hold the full folder-qualified
// id. uploadImage/uploadRawFile only ever hand back the secure_url, not
// Cloudinary's public_id, so every delete call for a file needs this prefix
// reconstructed by hand to match what Cloudinary actually stored the asset
// under — passing the bare id silently no-ops (caught by .catch(() => {})),
// leaking the asset in Cloudinary forever. (Live-verified: production had
// orphaned deliverable assets going back days from this exact gap.)
const DELIVERABLE_FILE_FOLDER = 'campaigns/deliverables';
function deliverableFileCloudinaryId(publicId: string): string {
  return `${DELIVERABLE_FILE_FOLDER}/${publicId}`;
}

// Once a creator has submitted a proposal, the terms it was submitted against
// (price, platform, deliverables) can no longer change under them — everything
// else (title, description, deadline, status, etc.) can still be edited.
const FIELDS_LOCKED_AFTER_PROPOSALS = [
  'budgetMin', 'budgetMax', 'budgetRateType', 'budgetInputType', 'platforms', 'deliverables',
  'location', 'locationLat', 'locationLng', 'locationType', 'isFeatured', 'completionType',
  'locations', 'locationScope', 'deliverableItems',
] as const;

// Fields a live-campaign edit is checked against (campaign.rules.ts field
// names, keyed by the update body keys that feed them).
const RULE_FIELDS_BY_INPUT: Record<string, string[]> = {
  title: ['title'], description: ['description'], category: ['category'],
  platforms: ['platforms'], creatorsNeeded: ['creatorsNeeded'],
  deliverables: ['deliverableItems'], deliverableItems: ['deliverableItems'],
  budgetMin: ['budgetMax'], budgetMax: ['budgetMax'], paymentType: ['budgetMax'],
  deadline: ['deadline', 'startDate', 'applicationDeadline'],
  startDate: ['startDate'], applicationDeadline: ['applicationDeadline'],
  location: ['locations'], locations: ['locations'], locationType: ['locations'],
};

export const MASTER_CATEGORIES: { label: string }[] = [
  { label: 'Food' },
  { label: 'Travel' },
  { label: 'Fashion' },
  { label: 'Beauty' },
  { label: 'Fitness' },
  { label: 'Gaming' },
  { label: 'Tech' },
  { label: 'Education' },
  { label: 'Lifestyle' },
  { label: 'Home & Living' },
  { label: 'Wellness' },
  { label: 'Music' },
  { label: 'Art & Design' },
  { label: 'Pets' },
  { label: 'Parenting' },
  { label: 'Automotive' },
  { label: 'Finance' },
  { label: 'Sustainability' },
  { label: 'Photography' },
  { label: 'Sports' },
  { label: 'Film & TV' },
  { label: 'Mindfulness' },
  { label: 'Food & Drink' },
  { label: 'Entertainment' },
  { label: 'Restaurant' },
  { label: 'Cafe' },
  { label: 'Hotel' },
  { label: 'Events' },
  { label: 'Retail' },
  { label: 'Healthcare' },
];
import type {
  CreateCampaignInput,
  UpdateCampaignInput,
  CampaignListQuery,
  ApplyToCampaignInput,
  DraftCampaignInput,
} from './campaign.schema';
import { draftCampaignSchema } from './campaign.schema';
import { opportunityShareService } from '../opportunity-share/opportunity-share.service';
import {
  SYSTEM_TEMPLATES, SYSTEM_TEMPLATE_KEYS, REUSABLE_FIELDS, MAX_TEMPLATES_PER_BUSINESS, systemTemplatePayload,
  type SystemTemplateKey,
} from './campaign.templates';
import { summarizeDeliverables, type DeliverableItem } from './campaign.brief';
import { canReduceCreatorsNeeded, computeTotalBudget, deriveBudgetRateType, MIN_BUDGET_PER_CREATOR } from './campaign.schema';

const messagingService = new MessagingService();

// ── Recommended-campaigns scoring ────────────────────────────────────────────
// Content-based match between a creator's stated preferences and a candidate
// campaign — mirrors creator.service.ts's RECOMMEND_WEIGHTS/scoreCandidate
// pair (the campaign->creator direction), just scored the other way around.
// Every sub-score is normalized to [0, 1]; missing creator preference data
// (no categories/platforms/coordinates set yet) falls back to a neutral 0.5
// rather than 0, so a barely-filled-in profile doesn't get an empty feed.
const RECOMMENDATION_POOL_SIZE = 150;
const CAMPAIGN_RECOMMEND_WEIGHTS = { category: 0.35, platform: 0.15, budget: 0.15, location: 0.2, freshness: 0.1, quality: 0.05 };

function scoreCampaignForCreator(
  c: {
    category: string; categories?: string[]; platforms: string[]; budgetMin: number; budgetMax: number;
    locationType: 'ONSITE' | 'REMOTE'; locationLat: number | null; locationLng: number | null;
    createdAt: Date; isFeatured: boolean; applicationCount: number;
  },
  creator: {
    categories: string[]; prefPlatforms: string[]; prefBudgetMin: number; prefBudgetMax: number;
    locationLat: number | null; locationLng: number | null; nearbyRadiusKm: number;
  },
): number {
  const categoryScore = creator.categories.length
    ? (creator.categories.some((cat) => [c.category, ...(c.categories ?? [])].some((x) => x.toLowerCase() === cat.toLowerCase())) ? 1 : 0)
    : 0.5;

  const platformScore = creator.prefPlatforms.length
    ? creator.prefPlatforms.filter((p) => c.platforms.includes(p)).length / creator.prefPlatforms.length
    : 0.5;

  // Budget ranges overlapping is a binary-ish fit — 1 when they do, a soft
  // floor (not 0) when they don't, since a near-miss campaign is still worth
  // surfacing, just ranked behind a better-fitting one.
  const budgetScore = c.budgetMax >= creator.prefBudgetMin && c.budgetMin <= creator.prefBudgetMax ? 1 : 0.3;

  // REMOTE campaigns are reachable by anyone, so they score full marks.
  // ONSITE campaigns decay from 1 at 0km to 0 at the creator's own stated
  // nearbyRadiusKm — same falloff shape as creator.service.ts's proximityScore.
  const locationScore = c.locationType === 'REMOTE'
    ? 1
    : creator.locationLat != null && creator.locationLng != null && c.locationLat != null && c.locationLng != null
      ? Math.max(0, 1 - haversineKm(creator.locationLat, creator.locationLng, c.locationLat, c.locationLng) / Math.max(creator.nearbyRadiusKm, 1))
      : 0.5;

  const daysSinceCreated = (Date.now() - c.createdAt.getTime()) / (1000 * 60 * 60 * 24);
  const freshnessScore = Math.max(0, 1 - daysSinceCreated / 30);

  // Featured campaigns get a boost; a growing applicant count pulls the other
  // way (a soft signal the opportunity may already be effectively filled) —
  // capped so it can only ever bring the score down to 0, never negative.
  const qualityScore = Math.max(0, (c.isFeatured ? 1 : 0.6) - Math.min(0.4, c.applicationCount * 0.02));

  return (
    categoryScore  * CAMPAIGN_RECOMMEND_WEIGHTS.category +
    platformScore  * CAMPAIGN_RECOMMEND_WEIGHTS.platform +
    budgetScore    * CAMPAIGN_RECOMMEND_WEIGHTS.budget +
    locationScore  * CAMPAIGN_RECOMMEND_WEIGHTS.location +
    freshnessScore * CAMPAIGN_RECOMMEND_WEIGHTS.freshness +
    qualityScore   * CAMPAIGN_RECOMMEND_WEIGHTS.quality
  );
}

export class CampaignService {
  private repo:         CampaignRepository;
  private businessRepo: BusinessRepository;
  private creatorRepo:  CreatorRepository;
  private favoriteRepo: FavoriteRepository;
  private adminRepo:    AdminRepository;
  private categoryRepo: CategoryRepository;
  private creditsRepo:  CreditsRepository;

  constructor() {
    this.repo         = new CampaignRepository();
    this.businessRepo = new BusinessRepository();
    this.creatorRepo  = new CreatorRepository();
    this.favoriteRepo = new FavoriteRepository();
    this.adminRepo    = new AdminRepository();
    this.categoryRepo = new CategoryRepository();
    this.creditsRepo  = new CreditsRepository();
  }

  // Every event goes through admin review before creators can see it (event
  // review workflow — campaign-review.service.ts). A client "publish"
  // (status ACTIVE) is a submission: it lands on PENDING_APPROVAL, and only
  // CampaignReviewService.decide() ever moves an event to ACTIVE for the first time.

  // Admin-configured free-feature allowance for a business, how many it's
  // already used, and the price to feature beyond that (no charge is taken
  // yet — payment isn't wired up, this is purely informational/for the lock
  // in the mobile create-event UI). Drafts don't consume quota — see
  // CampaignRepository.countFeaturedCampaigns.
  //
  // The 'featuredEvent.paywallEnabled' master switch gates the whole thing:
  // when it's off (default), every business features without limit or charge;
  // when it's on, allowlisted brands still feature for free and everyone else
  // gets `freeQuota` free features before the toggle locks behind `price`.
  async getFeaturedQuota(userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const [paywallSetting, freeQuotaSetting, priceSetting, unlimitedEmailsSetting, used] = await Promise.all([
      this.adminRepo.getSetting('featuredEvent.paywallEnabled'),
      this.adminRepo.getSetting('featuredEvent.freeQuota'),
      this.adminRepo.getSetting('featuredEvent.price'),
      this.adminRepo.getSetting('featuredEvent.unlimitedEmails'),
      this.repo.countFeaturedCampaigns(business.id),
    ]);
    const paywallEnabled = paywallSetting === true;
    const freeQuota = Number(freeQuotaSetting) || 0;
    const price     = Number(priceSetting) || 0;
    const unlimitedEmails = Array.isArray(unlimitedEmailsSetting) ? unlimitedEmailsSetting as string[] : [];
    const emailAllowlisted = unlimitedEmails.some((e) => e.toLowerCase() === business.user.email.toLowerCase());
    const unlimited = !paywallEnabled || emailAllowlisted;
    // A large finite sentinel, not Infinity — Infinity serializes to `null`
    // over JSON, which would break every `remaining > 0` / `<= 0` check that
    // already exists downstream (create(), the mobile lock/paywall UI).
    const remaining = unlimited ? Number.MAX_SAFE_INTEGER : Math.max(0, freeQuota - used);

    return { paywallEnabled, freeQuota, used, remaining, price, unlimited };
  }

  // Tells open creator feeds an existing campaign changed (featured toggle,
  // edits, pause/close) so they refetch. Id only — the campaign may not be
  // creator-visible, so its content isn't broadcast.
  broadcastCampaignUpdated(id: string) {
    emitToRole('CREATOR', 'campaign:updated', { id });
  }

  // A cancelled event ends every engagement on it, so the chat with each paid
  // creator closes (even one that began as a real chat request), which also
  // removes "Open Chat" from both profiles. Conversations are per
  // creator↔business pair, so one that's still carrying a funded engagement
  // on another live event is left open. Only an
  // ACCEPTED conversation gets the in-chat notice — sendSystemMessage would
  // otherwise create/reopen one.
  async closeChatsForCancelledCampaign(campaignId: string) {
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: {
        businessId: true,
        title: true,
        business: { select: { userId: true } },
        applications: {
          where: { status: 'ACCEPTED', paymentStatus: { not: 'UNPAID' } },
          select: { creatorId: true, creator: { select: { userId: true } } },
        },
      },
    });
    if (!campaign) return;

    const businessId = campaign.businessId;
    const businessUserId = campaign.business.userId;
    const seen = new Set<string>();

    for (const app of campaign.applications) {
      if (seen.has(app.creatorId)) continue;
      seen.add(app.creatorId);

      const otherLive = await prisma.application.count({
        where: {
          creatorId: app.creatorId,
          campaignId: { not: campaignId },
          status: 'ACCEPTED',
          escrowStatus: { in: ['HELD', 'RELEASE_PENDING', 'REFUND_PENDING', 'FROZEN'] },
          campaign: { businessId, status: { not: 'CANCELLED' } },
        },
      });
      if (otherLive > 0) continue;

      const conversation = await prisma.conversation.findUnique({
        where: { creatorId_businessId: { creatorId: app.creatorId, businessId } },
        select: { status: true },
      });
      if (conversation?.status !== 'ACCEPTED') continue;

      await messagingService
        .sendSystemMessage(app.creatorId, businessId, campaignId, businessUserId, 'BUSINESS', `"${campaign.title}" was cancelled.`)
        .catch(() => {});
      await messagingService
        .closeConversationForCancelledEvent(app.creator.userId, businessUserId, app.creatorId, businessId)
        .catch(() => {});
    }
  }

  // Broadcasts a newly-live campaign to creators — shared by create(), the
  // reactivation path in update(), and AdminService.approveCampaign().
  fanOutNewCampaign(campaign: ReturnType<typeof toCampaignDto>, business: { id: string; businessName: string | null }, userId: string) {
    analyticsService.incrCampaignPublished(userId);
    emitToRole('CREATOR', 'campaign:new', campaign);

    this.favoriteRepo.getCreatorUserIdsForBusiness(business.id).then((userIds) => {
      if (userIds.length === 0) return;
      const notifications = userIds.map((uid) => ({
        userId:  uid,
        type:    'new_campaign',
        title:   `${business.businessName} posted a new campaign`,
        body:    `${campaign.title} — ${campaign.category}`,
        refId:   campaign.id,
        refType: 'campaign',
      }));
      return notificationService.createMany(notifications);
    }).catch(() => {});
  }

  // Two admin-configurable anti-abuse gates on event creation: a rolling
  // per-day cap (any business) and a cooldown on brand-new business accounts
  // (anti-fraud — a business shouldn't be able to post a scam event seconds
  // after signing up). Both fail open (skip the check) if their setting is
  // disabled, and both read the business's own createdAt/id rather than the
  // user's, since a BusinessProfile is created atomically with its User at
  // signup (see AuthService.register). Neither applies to a DRAFT save —
  // drafts aren't live content reaching anyone, matching the existing
  // countFeaturedCampaigns convention of excluding drafts from quota checks.
  private async assertCampaignCreationAllowed(business: { id: string; createdAt: Date }, requestedStatus: 'DRAFT' | 'ACTIVE'): Promise<void> {
    if (requestedStatus === 'DRAFT') return;

    const [cooldownEnabled, cooldownHours, capEnabled, maxPerDay] = await Promise.all([
      this.adminRepo.getSetting('rateLimit.newAccountCooldown.enabled'),
      this.adminRepo.getSetting('rateLimit.newAccountCooldown.hours').then((v) => Number(v) || 24),
      this.adminRepo.getSetting('rateLimit.campaignCreation.enabled'),
      this.adminRepo.getSetting('rateLimit.campaignCreation.maxPerDay').then((v) => Number(v) || 5),
    ]);

    if (cooldownEnabled !== false) {
      const cooldownMs = cooldownHours * 60 * 60 * 1000;
      const accountAgeMs = Date.now() - business.createdAt.getTime();
      if (accountAgeMs < cooldownMs) {
        const hoursLeft = Math.ceil((cooldownMs - accountAgeMs) / (60 * 60 * 1000));
        throw new AppError(getDict().campaign.newAccountCooldown(cooldownHours, hoursLeft), HttpStatus.FORBIDDEN);
      }
    }

    if (capEnabled !== false) {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const createdToday = await this.repo.countCampaignsCreatedSince(business.id, startOfDay);
      if (createdToday >= maxPerDay) {
        throw new AppError(getDict().campaign.dailyEventCreationLimitReached(maxPerDay), HttpStatus.TOO_MANY_REQUESTS);
      }
    }
  }

  async create(userId: string, input: CreateCampaignInput) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) {
      throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    }

    await this.assertCampaignCreationAllowed(business, input.status);

    const locationType = input.locationType ?? 'ONSITE';
    if (locationType === 'ONSITE' && !input.location?.trim() && !input.locations?.length) {
      throw new AppError(getDict().campaign.locationRequiredForOnsite, HttpStatus.BAD_REQUEST);
    }

    // Guided-creator publish rules (campaign.rules.ts) — same function the
    // apps run, so front-end and back-end validation can't disagree.
    if (input.status === 'ACTIVE' && (input.campaignType ?? 'PAID_CAMPAIGN') === 'PAID_CAMPAIGN') {
      assertPublishable({ ...input, locationType });
    }

    // Each requirement's categoryId must be a real, active, strict
    // CREATOR-scope category (a provider *type* — Photographer, Videographer,
    // ...) — never a BUSINESS-only or BOTH-scope niche. Mirrors
    // service.service.ts's assertCategoryUsable for the same reason.
    if (input.requirements?.length) {
      for (const r of input.requirements) {
        const category = await this.categoryRepo.findById(r.categoryId);
        if (!category) throw new AppError(getDict().campaign.categoryNotFoundForRequirement, HttpStatus.NOT_FOUND);
        if (category.status !== 'ACTIVE') throw new AppError(getDict().campaign.categoryNotActive(category.name), HttpStatus.BAD_REQUEST);
        if (category.scope !== 'CREATOR') throw new AppError(getDict().campaign.categoryNotUsableAsRequirement(category.name), HttpStatus.BAD_REQUEST);
      }
    }

    // Pre-publication screening (UGC safety). Clearly prohibited text is
    // refused; anything flagged/ambiguous — or unscreenable because the AI
    // layer is down — goes to the admin review queue even for a verified
    // business. Drafts are screened when they're submitted.
    const screen = input.status === 'DRAFT'
      ? null
      : await screenContent({ texts: { title: input.title, description: input.description }, profile: 'event' }, { userId, contentType: 'event', holdOnError: true });
    if (screen) enforceScreen(screen, { gated: true });
    const contentFlagged = !!screen && screen.outcome !== 'APPROVED';

    // Verified businesses skip the review queue and publish straight to ACTIVE.
    const autoApprove = input.status !== 'DRAFT' && skipsReview(business) && !contentFlagged;
    const resolvedStatus: 'DRAFT' | 'PENDING_APPROVAL' | 'ACTIVE' =
      input.status === 'DRAFT' ? 'DRAFT' : autoApprove ? 'ACTIVE' : 'PENDING_APPROVAL';
    const [commissionRate, featuredAllowed] = await Promise.all([
      this.adminRepo.getSetting('platform.commission').then((v) => Number(v) || 0),
      // No payment flow yet, so a request to feature beyond the free quota
      // is silently downgraded rather than rejected — the mobile UI already
      // disables the toggle once quota hits 0, this is just the backstop.
      input.isFeatured ? this.getFeaturedQuota(userId).then((q) => q.remaining > 0) : Promise.resolve(true),
    ]);

    // creditsToApply is a Kolab Rewards input, not a Campaign column — pulled
    // out here so it's never accidentally spread into the Prisma create data
    // below (that field is `creditsApplied`, written separately).
    const {
      creditsToApply,
      locations: _locations, locationScope: _locationScope, deliverableItems: _deliverableItems, brief: _brief,
      startDate: _startDate, applicationDeadline: _applicationDeadline, aiProvenance: _aiProvenance, draftStep: _draftStep,
      ...campaignInput
    } = input;

    // Generated once at creation, from the title, and never touched again —
    // unlike Business/CreatorProfile, a campaign's title can't be edited
    // after creation the same casual way, but even so this stays stable so
    // an already-shared/indexed event URL never breaks.
    const slug = await generateUniqueSlug(input.title, (candidate) => this.repo.isSlugTaken(candidate));

    const campaignData = {
      businessId: business.id,
      slug,
      ...campaignInput,
      isFeatured: input.isFeatured && featuredAllowed,
      status:     resolvedStatus,
      ...(resolvedStatus !== 'DRAFT' ? { submittedForReviewAt: new Date(), reviewRevision: 1 } : {}),
      ...(autoApprove ? { reviewedAt: new Date() } : {}),
      commissionRate,
      // Structured budget: budgetMin/budgetMax are the per-creator bounds the
      // client sends; the rate shape is derived when omitted and the
      // campaign-wide total is always computed here, never trusted.
      budgetRateType:  input.budgetRateType ?? deriveBudgetRateType(input.budgetMin ?? 0, input.budgetMax ?? 0),
      budgetInputType: input.budgetInputType ?? 'PER_CREATOR',
      totalBudget:     computeTotalBudget(input.creatorsNeeded ?? 1, input.budgetMax ?? 0),
      deadline:  new Date(input.deadline),
      eventDate: input.eventDate ? new Date(input.eventDate) : undefined,
      requirements: input.requirements?.map((r) => ({
        ...r,
        deadline: r.deadline ? new Date(r.deadline) : undefined,
      })),
      // Never persist a stale address alongside REMOTE — the server is the
      // source of truth here, not whatever the client happened to send.
      location:     locationType === 'REMOTE' ? null : input.location,
      locationLat:  locationType === 'REMOTE' ? null : input.locationLat,
      locationLng:  locationType === 'REMOTE' ? null : input.locationLng,
      locationType,
      ...guidedPersistFields({ ...input, locationType }),
      complexity: assessCampaign({ ...input, locationType }).complexity,
    };

    let raw;
    if (creditsToApply && creditsToApply > 0) {
      // Kolab Rewards — earmark Business Credits toward this campaign at
      // creation time. Atomic: lock the account, verify the live balance,
      // create the campaign, and debit the ledger all in one transaction —
      // same lock-then-mutate-then-ledger-write shape as
      // withdrawal.admin.service.ts. This is a display/bookkeeping figure
      // only (see Campaign.creditsApplied comment) — it never touches the
      // per-Application escrow/payment flow.
      raw = await prisma.$transaction(async (tx) => {
        const account = await this.creditsRepo.lockAccount(tx, business.id);
        if ((account?.balance ?? 0) < creditsToApply) {
          throw new AppError(getDict().campaign.insufficientCredits, HttpStatus.BAD_REQUEST);
        }
        const created = await this.repo.create({ ...campaignData, creditsApplied: creditsToApply }, tx);
        if (resolvedStatus !== 'DRAFT') await campaignReviewService.recordInitialSubmission(tx, created.id, userId, autoApprove);
        await recordCreditsTransaction(tx, {
          businessId:    business.id,
          type:          'CAMPAIGN_BUDGET_SPEND',
          direction:     'DEBIT',
          amount:        creditsToApply,
          description:   `Applied to "${created.title}"`,
          referenceType: 'campaign',
          referenceId:   created.id,
        });
        return created;
      }, { isolationLevel: 'Serializable' });
    } else {
      raw = await prisma.$transaction(async (tx) => {
        const created = await this.repo.create(campaignData, tx);
        if (resolvedStatus !== 'DRAFT') await campaignReviewService.recordInitialSubmission(tx, created.id, userId, autoApprove);
        return created;
      });
    }
    const campaign = toCampaignDto(raw);

    logActivity({ userId, action: ActivityAction.CAMPAIGN_CREATED, entityType: EntityType.CAMPAIGN, entityId: raw.id, metadata: { campaignType: raw.campaignType, status: raw.status } });

    if (raw.status === 'PENDING_APPROVAL') {
      campaignReviewService.notifyAdminsOfSubmission(
        { id: raw.id, title: raw.title, campaignType: raw.campaignType, businessName: business.businessName }, 1, false,
      );
    } else if (raw.status === 'ACTIVE') {
      this.fanOutNewCampaign(campaign, business, userId);
    }

    if (contentFlagged) {
      await prisma.campaign.update({ where: { id: campaign.id }, data: { contentFlaggedAt: new Date() } }).catch(() => {});
    }
    return campaign;
  }

  // ── Guided creator drafts (UX spec §22 autosave) ──────────────────────────
  // A draft is saved after every step, so it starts half-empty: placeholder
  // values satisfy the NOT NULL columns, and nothing is *required* until
  // publishDraft runs the shared rules. Drafts get no slug (minted on publish)
  // and never fan out, notify admins, or count against creation limits.

  async createDraft(userId: string, input: DraftCampaignInput) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const locationType = input.locationType ?? 'ONSITE';
    const fields = this.draftFields(input, locationType);
    const raw = await this.repo.create({
      businessId:   business.id,
      slug:         null,
      title:        input.title?.trim() || 'Untitled campaign',
      description:  input.description ?? '',
      category:     input.category ?? '',
      platforms:    input.platforms ?? [],
      minFollowers: input.minFollowers ?? 0,
      contentType:  input.contentType ?? '',
      deliverables: input.deliverables ?? '',
      deadline:     input.deadline ? new Date(input.deadline) : new Date(Date.now() + 14 * 86_400_000),
      budgetMin:    input.budgetMin ?? 0,
      budgetMax:    input.budgetMax ?? 0,
      paymentType:  input.paymentType ?? 'Fixed Fee',
      campaignType: 'PAID_CAMPAIGN',
      status:       'DRAFT',
      ...fields,
      complexity:   assessCampaign({ ...input, locationType, ...fields }).complexity,
    } as Parameters<CampaignRepository['create']>[0]);
    logActivity({ userId, action: ActivityAction.CAMPAIGN_CREATED, entityType: EntityType.CAMPAIGN, entityId: raw.id, metadata: { campaignType: raw.campaignType, status: raw.status, autosave: true } });
    return toCampaignDto(raw);
  }

  async updateDraft(id: string, userId: string, input: DraftCampaignInput) {
    const campaign = await this.findOwnedCampaign(id, userId);
    if (campaign.status !== 'DRAFT') {
      throw new AppError(getDict().campaign.onlyDraftsAutosave, HttpStatus.CONFLICT);
    }
    const locationType = input.locationType ?? (campaign.locationType as 'ONSITE' | 'REMOTE');
    const fields = this.draftFields(input, locationType);
    const merged = { ...campaign, ...input, ...fields };
    const updated = await this.repo.update(id, {
      ...fields,
      ...this.budgetUpdateFields(input, campaign),
      complexity: assessCampaign(merged).complexity,
    } as Parameters<CampaignRepository['update']>[1]);
    return toCampaignDto(updated);
  }

  // Most recently touched draft — "Continue your campaign".
  async getLatestDraft(userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    const raw = await this.repo.findLatestDraft(business.id);
    return raw ? toCampaignDto(raw) : null;
  }

  // Publishes a saved draft: creation-limit gate, slug, then the normal
  // update() path (which runs the shared publish rules, auto-approval and
  // fan-out) — so a published draft is indistinguishable from create(ACTIVE).
  async publishDraft(id: string, userId: string) {
    const campaign = await this.findOwnedCampaign(id, userId);
    if (campaign.status !== 'DRAFT') {
      throw new AppError(getDict().campaign.onlyDraftsPublish, HttpStatus.CONFLICT);
    }
    const business = await this.businessRepo.findByUserId(userId);
    await this.assertCampaignCreationAllowed(business!, 'ACTIVE');
    assertPublishable(campaign);
    if (!campaign.slug) {
      const slug = await generateUniqueSlug(campaign.title, (candidate) => this.repo.isSlugTaken(candidate));
      await this.repo.update(id, { slug });
    }
    return this.update(id, userId, { status: 'ACTIVE', draftStep: null });
  }

  // Readiness check the apps call before publishing (and on the review
  // screen): same rules the publish gate enforces.
  validateCampaign(input: DraftCampaignInput) {
    return assessCampaign({ ...input, locationType: input.locationType ?? 'ONSITE' });
  }

  // ── Templates (UX spec §23) ───────────────────────────────────────────────

  async listTemplates(userId: string) {
    const business = await this.requireBusiness(userId);
    const dict = getDict().campaignTemplates;
    const mine = await prisma.campaignTemplate.findMany({
      where: { businessId: business.id },
      orderBy: { updatedAt: 'desc' },
    });
    return {
      system: SYSTEM_TEMPLATE_KEYS.map((key) => ({
        key, icon: SYSTEM_TEMPLATES[key].icon, name: dict[key].name, summary: dict[key].summary,
      })),
      mine: mine.map((tpl) => {
        const items = ((tpl.payload as { deliverableItems?: DeliverableItem[] }).deliverableItems ?? []);
        return { id: tpl.id, name: tpl.name, summary: items.length ? summarizeDeliverables(items) : null, sourceCampaignId: tpl.sourceCampaignId, updatedAt: tpl.updatedAt.toISOString() };
      }),
    };
  }

  // "Save as template" — copies the reusable parts of one of the business's
  // own campaigns (never dates or draft state).
  async saveTemplate(userId: string, input: { name: string; campaignId: string }) {
    const campaign = await this.findOwnedCampaign(input.campaignId, userId);
    const count = await prisma.campaignTemplate.count({ where: { businessId: campaign.businessId } });
    if (count >= MAX_TEMPLATES_PER_BUSINESS) {
      throw new AppError(getDict().campaign.templateLimit(MAX_TEMPLATES_PER_BUSINESS), HttpStatus.BAD_REQUEST);
    }
    const tpl = await prisma.campaignTemplate.create({
      data: {
        businessId: campaign.businessId,
        name: input.name,
        sourceCampaignId: campaign.id,
        payload: this.reusablePayload(campaign) as unknown as Prisma.InputJsonValue,
      },
    });
    return { id: tpl.id, name: tpl.name };
  }

  async deleteTemplate(userId: string, id: string) {
    const business = await this.requireBusiness(userId);
    const { count } = await prisma.campaignTemplate.deleteMany({ where: { id, businessId: business.id } });
    if (!count) throw new AppError(getDict().campaign.templateNotFound, HttpStatus.NOT_FOUND);
    return { deleted: true };
  }

  // New draft from a built-in template, a saved template, or a past campaign.
  // The apps then resume it like any draft, so autosave/resume/publish are
  // the exact same path as a fresh campaign.
  async createDraftFrom(userId: string, input: { source: 'system' | 'template' | 'campaign'; id: string }) {
    const business = await this.requireBusiness(userId);
    let payload: DraftCampaignInput;
    let step: string;
    if (input.source === 'system') {
      if (!(SYSTEM_TEMPLATE_KEYS as readonly string[]).includes(input.id)) {
        throw new AppError(getDict().campaign.templateNotFound, HttpStatus.NOT_FOUND);
      }
      const key = input.id as SystemTemplateKey;
      payload = systemTemplatePayload(key, getDict().campaignTemplates[key]);
      step = 'basics'; // the business still names it and adds place/budget
    } else if (input.source === 'template') {
      const tpl = await prisma.campaignTemplate.findFirst({ where: { id: input.id, businessId: business.id } });
      if (!tpl) throw new AppError(getDict().campaign.templateNotFound, HttpStatus.NOT_FOUND);
      payload = tpl.payload as DraftCampaignInput;
      step = 'review';
    } else {
      const campaign = await this.findOwnedCampaign(input.id, userId);
      payload = this.reusablePayload(campaign);
      step = 'review';
    }
    return this.createDraft(userId, { ...this.cleanDraftPayload(payload), draftStep: step });
  }

  private reusablePayload(campaign: Record<string, unknown>): DraftCampaignInput {
    const out: Record<string, unknown> = {};
    for (const k of REUSABLE_FIELDS) {
      const v = campaign[k];
      if (v !== null && v !== undefined) out[k] = v;
    }
    return out as DraftCampaignInput;
  }

  // Stored/copied payloads may predate today's limits — drop any field the
  // current draft schema rejects rather than failing the whole template.
  private cleanDraftPayload(payload: DraftCampaignInput): DraftCampaignInput {
    let candidate: Record<string, unknown> = { ...payload };
    for (let i = 0; i < 3; i++) {
      const parsed = draftCampaignSchema.safeParse(candidate);
      if (parsed.success) return parsed.data;
      const bad = new Set(parsed.error.issues.map((iss) => String(iss.path[0])));
      candidate = Object.fromEntries(Object.entries(candidate).filter(([k]) => !bad.has(k)));
    }
    return {};
  }

  private async requireBusiness(userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    return business;
  }

  private draftFields(input: DraftCampaignInput, locationType: 'ONSITE' | 'REMOTE'): Record<string, unknown> {
    const {
      locations: _l, locationScope: _ls, deliverableItems: _d, brief: _b, startDate: _s,
      applicationDeadline: _a, aiProvenance: _p, draftStep: _ds, deadline, ...plain
    } = input;
    return {
      ...plain,
      // The primary category always mirrors the first chosen creator type.
      ...(plain.categories ? { category: plain.categories[0] ?? '' } : {}),
      ...(deadline ? { deadline: new Date(deadline) } : {}),
      ...guidedPersistFields({ ...input, locationType }),
      ...(locationType === 'REMOTE' ? { location: null, locationLat: null, locationLng: null } : {}),
    };
  }

  private async findOwnedCampaign(id: string, userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    const campaign = await this.repo.findById(id);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorizedToUpdateCampaign, HttpStatus.FORBIDDEN);
    return campaign;
  }

  // Attaches the trending-window application counts the creator feed's
  // Trending tab ranks on (see CampaignRepository.countRecentApplications).
  // Only the list endpoints do this — a single-campaign read has no ranking
  // to do and shouldn't pay for the extra query.
  private async withRecentApplicationCounts<T extends { id: string }>(campaigns: T[]): Promise<(T & { recentApplications: number })[]> {
    const since = new Date(Date.now() - CampaignRepository.TRENDING_WINDOW_HOURS * 60 * 60 * 1000);
    const counts = await this.repo.countRecentApplications(campaigns.map((c) => c.id), since);
    return campaigns.map((c) => ({ ...c, recentApplications: counts.get(c.id) ?? 0 }));
  }

  async list(query: CampaignListQuery, lang = 'en', viewerId?: string) {
    const { page = 1, limit = 10, ...filters } = query;
    const hidden = await hiddenFor(viewerId);
    const validatedLimit = Math.min(limit, 50);
    // Public listing: a status filter can only narrow among creator-visible
    // statuses — drafts and events in review are never listable here.
    if (filters.status && !isCreatorVisible(filters.status)) filters.status = 'ACTIVE';

    const { campaigns: raw, total } = await this.repo.findMany({
      ...filters,
      excludeBusinessIds: hidden.businessProfileIds,
      page,
      limit: validatedLimit,
    });

    const dtos = (await this.withRecentApplicationCounts(raw)).map(toCampaignDto);
    const campaigns = await translateMany(dtos, [...CAMPAIGN_FIELDS], lang);
    return { campaigns, total, page, limit: validatedLimit };
  }

  // Landing page's events preview row: a fixed mix of paid + open events in one
  // round trip, so a slow/failing fetch of one type can't blank out the other.
  // Called from PublicService.getShowcase, which merges it with the
  // creators/businesses preview into the single /api/public/showcase response.
  async showcase(paidLimit: number, openLimit: number, lang = 'en') {
    const [paidRaw, openRaw] = await Promise.all([
      this.repo.findMany({ campaignType: 'PAID_CAMPAIGN', page: 1, limit: paidLimit }),
      this.repo.findMany({ campaignType: 'OPEN_EVENT', page: 1, limit: openLimit }),
    ]);

    const [paid, open] = await Promise.all([
      this.withRecentApplicationCounts(paidRaw.campaigns)
        .then((c) => translateMany(c.map(toCampaignDto), [...CAMPAIGN_FIELDS], lang)),
      this.withRecentApplicationCounts(openRaw.campaigns)
        .then((c) => translateMany(c.map(toCampaignDto), [...CAMPAIGN_FIELDS], lang)),
    ]);

    return { paid, open };
  }

  async nearby(query: {
    lat: number; lng: number; radiusKm: number; page?: number; limit?: number;
    search?: string; category?: string[]; platform?: string[];
  }, lang = 'en', viewerId?: string) {
    const page  = query.page ?? 1;
    const hidden = await hiddenFor(viewerId);
    const limit = Math.min(query.limit ?? 10, 50);

    const { campaigns: raw, total } = await this.repo.findNearby({
      lat: query.lat,
      lng: query.lng,
      radiusKm: query.radiusKm,
      page,
      limit,
      search: query.search,
      category: query.category,
      platform: query.platform,
      excludeBusinessIds: hidden.businessProfileIds,
    });

    const dtos = (await this.withRecentApplicationCounts(raw)).map(toCampaignDto);
    const campaigns = await translateMany(dtos, [...CAMPAIGN_FIELDS], lang);
    return { campaigns, total, page, limit };
  }

  /**
   * Up to `limit` active campaigns ranked for this creator by content-based
   * fit (category/platform/budget/location/freshness/popularity — see
   * scoreCampaignForCreator above), for the "Recommended Opportunities"
   * section on the creator home page. Candidates already applied to are
   * excluded outright rather than merely ranked lower — a creator has no use
   * for being "recommended" something they've already acted on.
   */
  async getRecommendedForCreator(userId: string, limit = 10, lang = 'en') {
    const creator = await this.creatorRepo.findByUserId(userId);
    if (!creator) throw new AppError(getDict().campaign.creatorProfileNotFound, HttpStatus.NOT_FOUND);

    const cappedLimit = Math.min(limit, 20);
    const [excludeCampaignIds, hidden] = await Promise.all([this.repo.findAppliedCampaignIds(creator.id), hiddenFor(userId)]);
    const candidates = await this.repo.findCandidatesForRecommendation(excludeCampaignIds, RECOMMENDATION_POOL_SIZE, hidden.businessProfileIds);

    const ranked = candidates
      .map((c) => ({
        campaign: c,
        score: scoreCampaignForCreator(
          {
            category:         c.category,
            categories:       c.categories,
            platforms:        c.platforms,
            budgetMin:        c.budgetMin,
            budgetMax:        c.budgetMax,
            locationType:     c.locationType,
            locationLat:      c.locationLat,
            locationLng:      c.locationLng,
            createdAt:        c.createdAt,
            isFeatured:       c.isFeatured,
            applicationCount: c._count.applications,
          },
          {
            categories:     creator.categories,
            prefPlatforms:  creator.prefPlatforms,
            prefBudgetMin:  creator.prefBudgetMin,
            prefBudgetMax:  creator.prefBudgetMax,
            locationLat:    creator.locationLat,
            locationLng:    creator.locationLng,
            nearbyRadiusKm: creator.nearbyRadiusKm,
          },
        ),
      }))
      .sort((a, b) => b.score - a.score);

    // The candidate pool is newest-first (see findCandidatesForRecommendation),
    // so its head is the single most recently created eligible campaign. Pin
    // it into slot one even when its content-fit score wouldn't otherwise earn
    // a spot in the top `cappedLimit` — a brand-new listing should never be
    // invisible to creators just because it doesn't match their profile well
    // yet (nobody's applied to it to build that signal either).
    const newest = candidates[0];
    const rest = newest ? ranked.filter((r) => r.campaign.id !== newest.id) : ranked;
    const top = newest
      ? [ranked.find((r) => r.campaign.id === newest.id)!, ...rest.slice(0, cappedLimit - 1)]
      : ranked.slice(0, cappedLimit);

    const dtos = top.map((r) => r.campaign).map(toCampaignDto);
    return translateMany(dtos, [...CAMPAIGN_FIELDS], lang);
  }

  async getCategories(): Promise<string[]> {
    return this.repo.getDistinctCategories();
  }

  getMasterCategories(): { label: string }[] {
    return MASTER_CATEGORIES;
  }

  async getPlatforms(): Promise<string[]> {
    return this.repo.getDistinctPlatforms();
  }

  // Public-URL segment may be a slug or a raw id — mirrors
  // CreatorService.resolveHandleToId / BusinessService.resolveSlugToId.
  async resolveSlugToId(slugOrId: string): Promise<string | null> {
    const bySlug = await this.repo.findBySlug(slugOrId);
    if (bySlug) return bySlug.id;
    const byId = await this.repo.findById(slugOrId);
    return byId ? byId.id : null;
  }

  // `viewer` null = anonymous / internal public read. An event that isn't
  // creator-visible (draft or in review) 404s for everyone except its owner,
  // an admin, or a creator who already has a proposal on it (history stays
  // reachable after a published event goes back to review).
  async getById(id: string, lang = 'en', viewer: { id: string; role: string } | null = null) {
    const campaign = await this.repo.findById(id);
    if (!campaign) {
      throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    }
    // An admin-deactivated business's events are treated like unpublished ones:
    // hidden from discovery, but in-flight collaborations stay reachable.
    // Moderator-hidden events, and events from a business the viewer has
    // blocked (or been blocked by), are treated the same way — existing
    // collaborators keep access via canSeeUnpublished.
    const blocked = !!viewer && viewer.role !== 'ADMIN' && (await isBlockedEitherWay(viewer.id, campaign.business.userId));
    const hidden = !isCreatorVisible(campaign.status) || !campaign.business.isActive || !!campaign.moderationHiddenAt || blocked;
    if (hidden && !(await this.canSeeUnpublished(campaign, viewer))) {
      throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    }
    const dto = toCampaignDto(campaign);
    return translateFields(dto, [...CAMPAIGN_FIELDS], lang);
  }

  private async canSeeUnpublished(campaign: { id: string; businessId: string }, viewer: { id: string; role: string } | null) {
    if (!viewer) return false;
    if (viewer.role === 'ADMIN') return true;
    if (viewer.role === 'BUSINESS') {
      const business = await this.businessRepo.findByUserId(viewer.id);
      return business?.id === campaign.businessId;
    }
    if (viewer.role === 'CREATOR') {
      const creator = await this.creatorRepo.findByUserId(viewer.id);
      return !!creator && (await prisma.application.count({ where: { campaignId: campaign.id, creatorId: creator.id } })) > 0;
    }
    return false;
  }

  async update(id: string, userId: string, input: UpdateCampaignInput) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) {
      throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    }

    const campaign = await this.repo.findById(id);
    if (!campaign) {
      throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    }

    if (campaign.businessId !== business.id) {
      throw new AppError(getDict().campaign.notAuthorizedToUpdateCampaign, HttpStatus.FORBIDDEN);
    }

    // Screen the text whenever it changes or the event is being submitted;
    // flagged content can't take the verified-business fast path.
    let contentFlagged = false;
    if (input.title !== undefined || input.description !== undefined || input.status === 'ACTIVE') {
      const screen = await screenContent(
        { texts: { title: input.title ?? campaign.title, description: input.description ?? campaign.description }, profile: 'event' },
        { userId, contentType: 'event', contentId: id, holdOnError: true },
      );
      enforceScreen(screen, { gated: true });
      contentFlagged = screen.outcome !== 'APPROVED';
    }
    const verified = skipsReview(business) && !contentFlagged;
    const review = this.planReviewTransition(campaign, input, verified);

    if (campaign._count.applications > 0) {
      for (const field of FIELDS_LOCKED_AFTER_PROPOSALS) {
        if (input[field] !== undefined) {
          throw new AppError(getDict().campaign.cannotChangeFieldAfterProposals(field), HttpStatus.BAD_REQUEST);
        }
      }
    }

    // A business can raise the creator requirement freely, but can't cut it
    // below the number of creators already accepted onto the campaign — those
    // are live commitments (a creator who accepted and started working can't be
    // silently dropped). Single-role only; multi-role requirement quantities are
    // already locked once proposals exist.
    if (input.creatorsNeeded !== undefined
      && campaign.requirements.length === 0
      && input.creatorsNeeded < campaign.creatorsNeeded) {
      const acceptedCount = await this.repo.countAcceptedApplications(id);
      if (!canReduceCreatorsNeeded(input.creatorsNeeded, campaign.creatorsNeeded, acceptedCount)) {
        throw new AppError(
          getDict().campaign.cannotReduceCreatorsBelowConfirmed(acceptedCount),
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    // The event time is printed on every confirmed creator's invitation — once
    // anyone is accepted it can no longer move (date/venue stay editable and
    // just regenerate the invitation; the time is the harder commitment).
    if (input.eventTime !== undefined && input.eventTime !== (campaign as any).eventTime) {
      const acceptedCount = await this.repo.countAcceptedApplications(id);
      if (acceptedCount > 0) {
        throw new AppError(getDict().campaign.cannotChangeEventTimeConfirmed, HttpStatus.BAD_REQUEST);
      }
    }

    // A campaign can only be manually closed once every proposal on it has
    // been resolved — declined, or accepted and marked COMPLETED. This is
    // what actually takes it out of the creator-facing (ACTIVE-only) listing.
    if (input.status === 'CLOSED' && campaign.status !== 'CLOSED') {
      const unresolved = await this.repo.countUnresolvedApplications(id);
      if (unresolved > 0) {
        throw new AppError(getDict().campaign.cannotCloseEventPendingProposals, HttpStatus.BAD_REQUEST);
      }
    }

    // Pausing is less strict than closing — a merely pending applicant or an
    // accepted-but-not-yet-started proposal doesn't block it, but a creator
    // actively mid-work (IN_PROGRESS/SUBMITTED) shouldn't get interrupted.
    if (input.status === 'PAUSED' && campaign.status !== 'PAUSED') {
      const activeWork = await this.repo.countActiveWorkApplications(id);
      if (activeWork > 0) {
        throw new AppError(getDict().campaign.cannotPauseEventActiveWork, HttpStatus.BAD_REQUEST);
      }
    }

    // Same publish gate as create(): a cash paid campaign can't be submitted
    // without a per-creator amount (AI paid-event budget spec §2).
    if (review.submit
      && (campaign as { campaignType?: string }).campaignType === 'PAID_CAMPAIGN'
      && campaign.requirements.length === 0
      && (input.paymentType ?? campaign.paymentType) !== 'Product Exchange') {
      const effectiveBudgetMax = input.budgetMax ?? campaign.budgetMax;
      if (effectiveBudgetMax < MIN_BUDGET_PER_CREATOR) {
        throw new AppError(getDict().campaign.budgetRequiredToPublish, HttpStatus.BAD_REQUEST);
      }
    }

    // Same free-quota gate as create() — without this, a business could
    // create a campaign unfeatured (no quota check needed there) and then
    // flip Featured on via edit to bypass the limit indefinitely. Only
    // checked when actually turning it on; a campaign that's already
    // featured keeps its slot for free (countFeaturedCampaigns already
    // counts it, so remaining wouldn't need to cover it again).
    let resolvedIsFeatured = input.isFeatured;
    if (input.isFeatured === true && !campaign.isFeatured) {
      const quota = await this.getFeaturedQuota(userId);
      resolvedIsFeatured = quota.remaining > 0;
    }

    // Shared publish rules (campaign.rules.ts), on the campaign as it will be
    // after this edit: all of them when it's going live now, only the fields
    // being changed when it's already live (UX spec: editing behaves the same
    // as creating).
    const guided = guidedPersistFields({ ...input, locationType: input.locationType ?? (campaign.locationType as 'ONSITE' | 'REMOTE') });
    const merged = { ...campaign, ...input, ...guided };
    if ((campaign as { campaignType?: string }).campaignType === 'PAID_CAMPAIGN') {
      const goingLive = review.submit !== null;
      const isLive = campaign.status === 'ACTIVE' || campaign.status === 'PENDING_APPROVAL';
      if (goingLive) {
        assertPublishable(merged);
      } else if (isLive && input.status === undefined) {
        const touched = new Set(Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined)
          .flatMap((k) => RULE_FIELDS_BY_INPUT[k] ?? []));
        if (touched.size) assertPublishable(merged, touched);
      }
    }

    const {
      locations: _locations, locationScope: _locationScope, deliverableItems: _deliverableItems, brief: _brief,
      startDate: _startDate, applicationDeadline: _applicationDeadline, aiProvenance: _aiProvenance, draftStep: _draftStep,
      ...plainInput
    } = input;
    const { status: _requestedStatus, ...fieldInput } = plainInput;
    const updateData = {
      ...fieldInput,
      ...(fieldInput.categories ? { category: fieldInput.categories[0] ?? campaign.category } : {}),
      ...this.budgetUpdateFields(input, campaign),
      ...guided,
      complexity: assessCampaign(merged).complexity,
      isFeatured: resolvedIsFeatured,
      ...(review.status !== undefined ? { status: review.status } : {}),
      deadline:  input.deadline  ? new Date(input.deadline)  : undefined,
      eventDate: input.eventDate ? new Date(input.eventDate) : undefined,
      // Never leave a stale address behind when switching to REMOTE — same
      // normalization as create().
      ...(input.locationType === 'REMOTE' ? { location: null, locationLat: null, locationLng: null } : {}),
    };

    // A verified business's submission publishes straight away — except a
    // resubmission after an admin requested changes or rejected the event,
    // which goes back to the admin who made that call.
    const autoApprove = !!review.submit
      && campaign.status !== 'CHANGES_REQUESTED' && campaign.status !== 'REJECTED'
      && verified;

    let updated;
    let submittedRevision: number | null = null;
    if (review.submit) {
      const submit = review.submit;
      // The edit and the move into the review queue commit together; the
      // queue move is conditional on the status we planned from, so a
      // concurrent admin decision makes this whole save fail with 409.
      updated = await prisma.$transaction(async (tx) => {
        await this.repo.update(id, updateData, tx);
        submittedRevision = await campaignReviewService.submitForReview(tx, {
          campaignId: id, actorId: userId, from: campaign.status, action: submit.action, changedFields: submit.changedFields,
          autoApprove,
        });
        return tx.campaign.findUniqueOrThrow({ where: { id } });
      });
    } else {
      updated = await this.repo.update(id, updateData);
    }

    const dto = toCampaignDto(updated);

    if (submittedRevision !== null && !autoApprove) {
      campaignReviewService.notifyAdminsOfSubmission(
        { id, title: updated.title, campaignType: updated.campaignType, businessName: business.businessName },
        submittedRevision, review.submit!.action === 'RESUBMITTED',
      );
    }

    // Reactivating an already-approved (paused) event — same fan-out as a
    // fresh publish. First-time publication fans out from the admin approval,
    // or right here when a verified business publishes a draft.
    if ((review.status === 'ACTIVE' && campaign.status !== 'ACTIVE') || (autoApprove && campaign.status === 'DRAFT')) {
      this.fanOutNewCampaign(dto, business, userId);
    }

    if (review.status === 'CANCELLED' && campaign.status !== 'CANCELLED') {
      this.closeChatsForCancelledCampaign(id).catch(() => {});
    }

    this.maybeRegenerateInvitations(campaign, input);
    this.broadcastCampaignUpdated(id);

    return dto;
  }

  // Decides what a business save does to moderation state (event review
  // workflow). The client's `status` is a request, never trusted as-is:
  //  - DRAFT → "publish" (ACTIVE) is a first submission → PENDING_APPROVAL
  //  - CHANGES_REQUESTED / resubmittable REJECTED: saving the edit resubmits
  //  - PENDING_APPROVAL: edits allowed, stays pending; only withdraw (CANCELLED)
  //  - approved (ACTIVE/PAUSED/CLOSED/EXPIRED) + a change → back to review: any
  //    content change for an unverified business, a material one for a verified
  //    business (whose submission then auto-publishes anyway)
  //  - otherwise the usual pause/close/reactivate lifecycle of an approved event
  private planReviewTransition(
    campaign: Record<string, unknown> & { status: CampaignStatus; resubmissionAllowed: boolean },
    input: UpdateCampaignInput,
    verified: boolean,
  ): { status?: CampaignStatus; submit: { action: 'SUBMITTED' | 'RESUBMITTED'; changedFields?: string[] } | null } {
    const from = campaign.status;
    const requested = input.status;
    const dict = getDict().campaign;
    const conflict = (msg: string) => new AppError(msg, HttpStatus.CONFLICT);

    if (requested === 'CANCELLED') {
      if (from === 'DRAFT') throw conflict(dict.onlyDraftCanBeDeleted);
      return { status: 'CANCELLED', submit: null };
    }

    switch (from) {
      case 'DRAFT':
        if (requested === 'ACTIVE') return { submit: { action: 'SUBMITTED' } };
        if (requested && requested !== 'DRAFT') throw conflict('Submit this draft for review before changing its status.');
        return { submit: null };
      case 'PENDING_APPROVAL':
        if (requested && requested !== 'ACTIVE') throw conflict('This event is awaiting review — its status can change once the Kolab team has reviewed it.');
        return { submit: null };
      case 'CHANGES_REQUESTED':
      case 'REJECTED':
        if (requested && requested !== 'ACTIVE') throw conflict('Edit and resubmit this event for review first.');
        campaignReviewService.assertResubmittable(from, campaign.resubmissionAllowed);
        return { submit: { action: 'RESUBMITTED' } };
      case 'CANCELLED':
        if (requested) throw conflict('A cancelled event cannot be reopened.');
        return { submit: null };
      default: {
        // Approved at least once: ACTIVE / PAUSED / CLOSED / EXPIRED.
        const changed = verified
          ? materialChanges(campaign, input as Record<string, unknown>)
          : contentChanges(campaign, input as Record<string, unknown>);
        if (changed.length > 0) return { submit: { action: 'RESUBMITTED', changedFields: changed } };
        if (requested === 'DRAFT') throw conflict('A published event cannot be turned back into a draft.');
        if (requested === 'PAUSED' && !(APPROVED_STATUSES as readonly string[]).includes(from)) {
          throw conflict('Only a published event can be paused.');
        }
        return { status: requested, submit: null };
      }
    }
  }

  // Recomputes the derived budget columns when an edit changes a budget input.
  // Returns {} when nothing budget-related is being touched, so an unrelated
  // edit never rewrites these. budgetInputType is only ever changed when the
  // client explicitly sends it.
  private budgetUpdateFields(
    input: UpdateCampaignInput,
    current: { budgetMin: number; budgetMax: number; creatorsNeeded: number },
  ): { budgetRateType?: 'FIXED' | 'RANGE'; budgetInputType?: 'PER_CREATOR' | 'TOTAL'; totalBudget?: number } {
    const out: { budgetRateType?: 'FIXED' | 'RANGE'; budgetInputType?: 'PER_CREATOR' | 'TOTAL'; totalBudget?: number } = {};
    if (input.budgetInputType !== undefined) out.budgetInputType = input.budgetInputType;
    const shapeTouched = input.budgetMin !== undefined || input.budgetMax !== undefined
      || input.creatorsNeeded !== undefined || input.budgetRateType !== undefined;
    if (shapeTouched) {
      const nextMin = input.budgetMin ?? current.budgetMin;
      const nextMax = input.budgetMax ?? current.budgetMax;
      const nextCreators = input.creatorsNeeded ?? current.creatorsNeeded;
      out.budgetRateType = input.budgetRateType ?? deriveBudgetRateType(nextMin, nextMax);
      out.totalBudget = computeTotalBudget(nextCreators, nextMax);
    }
    return out;
  }

  // Open-event invitations bake in the event title/date/venue/location and the
  // organizer name — so any edit to one of those must refresh every confirmed
  // creator's PNG. Fire-and-forget (see invitationService.regenerateForEvent).
  private maybeRegenerateInvitations(
    before: { id: string; campaignType?: CampaignType | string; title?: string | null; description?: string | null; eventDate?: Date | null; eventTime?: string | null; venue?: string | null; location?: string | null; locationType?: string | null },
    input: UpdateCampaignInput,
  ) {
    if ((before as any).campaignType !== 'OPEN_EVENT') return;
    const changed =
      (input.title !== undefined && input.title !== before.title) ||
      (input.description !== undefined && input.description !== before.description) ||
      (input.eventDate !== undefined && new Date(input.eventDate).getTime() !== (before.eventDate?.getTime() ?? NaN)) ||
      (input.eventTime !== undefined && input.eventTime !== ((before as any).eventTime ?? null)) ||
      (input.venue !== undefined && input.venue !== before.venue) ||
      (input.location !== undefined && input.location !== before.location) ||
      (input.locationType !== undefined && input.locationType !== before.locationType);
    if (!changed) return;
    invitationService.regenerateForEvent(before.id).catch((err) =>
      logger.warn({ err: err instanceof Error ? err.message : err, campaignId: before.id }, 'invitation: regenerate-on-edit failed'),
    );
  }

  // Admin correction of any event — unlike update(), this skips the business-owner
  // check (an admin isn't the owner) and the FIELDS_LOCKED_AFTER_PROPOSALS gate
  // (an admin may need to fix budget/platforms/deliverables even after creators
  // have already applied). The close/pause integrity guards and publish fan-out
  // still apply since those protect data consistency, not brand-editing rights.
  async updateAsAdmin(id: string, input: UpdateCampaignInput) {
    const campaign = await this.repo.findById(id);
    if (!campaign) {
      throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    }

    if (input.status === 'CLOSED' && campaign.status !== 'CLOSED') {
      const unresolved = await this.repo.countUnresolvedApplications(id);
      if (unresolved > 0) {
        throw new AppError(getDict().campaign.cannotCloseEventPendingProposals, HttpStatus.BAD_REQUEST);
      }
    }

    if (input.status === 'PAUSED' && campaign.status !== 'PAUSED') {
      const activeWork = await this.repo.countActiveWorkApplications(id);
      if (activeWork > 0) {
        throw new AppError(getDict().campaign.cannotPauseEventActiveWork, HttpStatus.BAD_REQUEST);
      }
    }

    // Review statuses move only through CampaignReviewService.decide() (so
    // every decision has history, feedback and an email) — an admin edit can
    // fix fields, but can't publish an unreviewed event or skip the queue.
    if (input.status !== undefined && input.status !== campaign.status
      && (['DRAFT', 'PENDING_APPROVAL', 'CHANGES_REQUESTED', 'REJECTED'] as string[]).includes(campaign.status)
      && input.status !== 'CANCELLED') {
      throw new AppError('Use Approve, Request Changes or Reject to change the status of an event under review.', HttpStatus.CONFLICT);
    }
    const resolvedStatus = input.status;

    const {
      locations: _locations, locationScope: _locationScope, deliverableItems: _deliverableItems, brief: _brief,
      startDate: _startDate, applicationDeadline: _applicationDeadline, aiProvenance: _aiProvenance, draftStep: _draftStep,
      ...plainInput
    } = input;
    const guided = guidedPersistFields({ ...input, locationType: input.locationType ?? (campaign.locationType as 'ONSITE' | 'REMOTE') });
    const updated = await this.repo.update(id, {
      ...plainInput,
      ...this.budgetUpdateFields(input, campaign),
      ...guided,
      complexity: assessCampaign({ ...campaign, ...input, ...guided }).complexity,
      status:    resolvedStatus,
      deadline:  input.deadline  ? new Date(input.deadline)  : undefined,
      eventDate: input.eventDate ? new Date(input.eventDate) : undefined,
      ...(input.locationType === 'REMOTE' ? { location: null, locationLat: null, locationLng: null } : {}),
    });

    const dto = toCampaignDto(updated);

    if (resolvedStatus === 'ACTIVE' && campaign.status !== 'ACTIVE') {
      const business = await this.businessRepo.findById(campaign.businessId);
      if (business) this.fanOutNewCampaign(dto, business, business.userId);
    }

    if (resolvedStatus === 'CANCELLED' && campaign.status !== 'CANCELLED') {
      this.closeChatsForCancelledCampaign(id).catch(() => {});
    }

    this.maybeRegenerateInvitations(campaign, input);
    this.broadcastCampaignUpdated(id);

    return dto;
  }

  // Open-event invitation for the confirmed creator on this event (creator only;
  // must be ACCEPTED; OPEN_EVENT only — all enforced in invitationService).
  async getInvitation(campaignId: string, userId: string) {
    return invitationService.getForCreator(campaignId, userId);
  }

  async delete(id: string, userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) {
      throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    }

    const campaign = await this.repo.findById(id);
    if (!campaign) {
      throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    }

    if (campaign.businessId !== business.id) {
      throw new AppError(getDict().campaign.notAuthorizedToDeleteCampaign, HttpStatus.FORBIDDEN);
    }

    // Businesses may only discard unpublished drafts. Anything that has been
    // published may carry applications, escrow or chats — those go through
    // close/cancel flows (or admin deletion), never a hard delete.
    if (campaign.status !== CampaignStatus.DRAFT) {
      throw new AppError(getDict().campaign.onlyDraftCanBeDeleted, HttpStatus.CONFLICT);
    }

    await this.repo.delete(id);
    return { message: getDict().campaign.campaignDeletedSuccessfully };
  }

  async getMyCampaigns(userId: string, page: number, limit: number, lang = 'en', status?: CampaignStatus | CampaignStatus[], search?: string, campaignType?: 'PAID_CAMPAIGN' | 'OPEN_EVENT') {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) {
      throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    }

    const { campaigns: raw, total } = await this.repo.findByBusinessId(business.id, page, Math.min(limit, 50), status, search, campaignType);
    const dtos = raw.map(toCampaignDto);
    const campaigns = await translateMany(dtos, [...CAMPAIGN_FIELDS], lang);
    return { campaigns, total, page, limit };
  }

  // Admin-configurable anti-abuse gate: caps how many proposals a single creator
  // can submit per calendar day (UTC), across all campaigns. Fails open (skip the
  // check) if the setting is disabled. Every submission counts toward the cap
  // regardless of the application's later status (pending/accepted/rejected).
  private async assertProposalSubmissionAllowed(creatorId: string): Promise<void> {
    const [enabled, maxPerDay] = await Promise.all([
      this.adminRepo.getSetting('rateLimit.proposalSubmission.enabled'),
      this.adminRepo.getSetting('rateLimit.proposalSubmission.maxPerDay').then((v) => Number(v) || 10),
    ]);

    if (enabled === false) return;

    const startOfDayUtc = new Date();
    startOfDayUtc.setUTCHours(0, 0, 0, 0);
    const submittedToday = await this.repo.countApplicationsCreatedSince(creatorId, startOfDayUtc);
    if (submittedToday >= maxPerDay) {
      throw new AppError(getDict().campaign.dailyProposalLimitReached(maxPerDay), HttpStatus.TOO_MANY_REQUESTS);
    }

    // Escrow spec §40 — a creator whose reliability score has fallen below the
    // configured floor is temporarily restricted from applying. Default floor
    // is 0 (no restriction) for a conservative launch.
    const minScore = Number(await this.adminRepo.getSetting('escrow.minReliabilityToApply')) || 0;
    if (minScore > 0 && !(await escrowService.canCreatorApply(creatorId, minScore))) {
      throw new AppError(
        getDict().campaign.reliabilityTooLowToApply,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  async apply(campaignId: string, userId: string, input: ApplyToCampaignInput) {
    const creator = await this.creatorRepo.findByUserId(userId);
    if (!creator) {
      throw new AppError(getDict().campaign.creatorProfileNotFound, HttpStatus.NOT_FOUND);
    }

    const campaign = await this.repo.findById(campaignId);
    // Admin-deactivated business, moderator-hidden event, or a block between
    // the two accounts → the event doesn't exist for new applicants.
    if (!campaign || !campaign.business.isActive || campaign.moderationHiddenAt || (await isBlockedEitherWay(userId, campaign.business.userId))) {
      throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    }

    if (campaign.status !== 'ACTIVE') {
      throw new AppError(getDict().campaign.campaignNotAcceptingApplications, HttpStatus.BAD_REQUEST);
    }
    // Late proposals are refused unless an admin reopened applications (which
    // moves applicationDeadline forward — see proposal-deadline.service).
    assertApplicationWindowOpen(campaign);

    // Requirement-scoped applications (multi-role campaigns) validate and
    // dedupe against that one requirement, not the whole campaign — a
    // multi-category provider can apply to two different roles on the same
    // campaign. Falls back to the simple whole-campaign check otherwise.
    let requirement: Awaited<ReturnType<typeof this.repo.findRequirementById>> = null;
    if (input.requirementId) {
      requirement = await this.repo.findRequirementById(input.requirementId);
      if (!requirement || requirement.campaignId !== campaignId) {
        throw new AppError(getDict().campaign.requirementNotFound, HttpStatus.NOT_FOUND);
      }
      const existingForRequirement = await this.repo.findApplicationForRequirement(input.requirementId, creator.id);
      if (existingForRequirement) {
        throw new AppError(getDict().campaign.alreadyAppliedToRole, HttpStatus.CONFLICT);
      }
    } else {
      const existingApplication = await this.repo.findApplication(campaignId, creator.id);
      if (existingApplication) {
        throw new AppError(getDict().campaign.alreadyAppliedToCampaign, HttpStatus.CONFLICT);
      }
    }

    await this.assertProposalSubmissionAllowed(creator.id);

    // Businesses judge a proposal by the creator's actual content, so at least
    // one social account must be connected at submission time. Checked on
    // every submit — disconnecting the last account re-arms the requirement.
    const socialAccountCount = await prisma.socialAccount.count({ where: { creatorProfileId: creator.id } });
    if (socialAccountCount === 0) {
      throw new AppError(getDict().campaign.socialAccountRequiredToApply, HttpStatus.FORBIDDEN, true, { code: 'SOCIAL_ACCOUNT_REQUIRED' });
    }

    const isFreeCampaign = (campaign as any).campaignType === 'OPEN_EVENT';
    if (requirement) {
      // Validate against the requirement's own budget, not the campaign's —
      // the campaign-level budgetMin/Max are informational summaries once
      // requirements exist (see createCampaignSchema's comment).
      if (requirement.budgetType === 'FIXED' && requirement.budgetFixed != null) {
        // A fixed budget is a ceiling, not an exact price — a creator may
        // underbid it, but never ask for more than the business set aside.
        if (input.proposedRate > requirement.budgetFixed) {
          throw new AppError(getDict().campaign.proposedRateExceedsRoleBudget(requirement.budgetFixed.toLocaleString()), HttpStatus.BAD_REQUEST);
        }
        if (!isFreeCampaign && requirement.budgetFixed > 0 && input.proposedRate <= 0) {
          throw new AppError(getDict().campaign.proposedRateMustBeGreaterThanZero, HttpStatus.BAD_REQUEST);
        }
      } else if (requirement.budgetType === 'RANGE' && requirement.budgetMin != null && requirement.budgetMax != null) {
        if (input.proposedRate < requirement.budgetMin || input.proposedRate > requirement.budgetMax) {
          throw new AppError(
            getDict().campaign.proposedRateMustBeBetween(requirement.budgetMin.toLocaleString(), requirement.budgetMax.toLocaleString()),
            HttpStatus.BAD_REQUEST,
          );
        }
      }
    } else if (!isFreeCampaign && campaign.budgetMax > 0) {
      if (campaign.budgetMin === campaign.budgetMax) {
        // Fixed budget: underbidding is allowed, overbidding is not.
        if (input.proposedRate > campaign.budgetMax) {
          throw new AppError(getDict().campaign.proposedRateExceedsBudget(campaign.budgetMax.toLocaleString()), HttpStatus.BAD_REQUEST);
        }
        if (input.proposedRate <= 0) {
          throw new AppError(getDict().campaign.proposedRateMustBeGreaterThanZero, HttpStatus.BAD_REQUEST);
        }
      } else if (input.proposedRate < campaign.budgetMin || input.proposedRate > campaign.budgetMax) {
        throw new AppError(
          getDict().campaign.proposedRateMustBeBetween(campaign.budgetMin.toLocaleString(), campaign.budgetMax.toLocaleString()),
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    // shareToken is attribution metadata, not an Application column.
    const { shareToken, ...applicationInput } = input;
    const rawApp = await this.repo.createApplication({
      campaignId,
      creatorId: creator.id,
      ...applicationInput,
      socialHandles: input.socialHandles as Record<string, string>,
    });
    const application = toApplicationDto(rawApp);

    // Share Opportunity attribution — strictly after the proposal exists and
    // never able to fail it.
    if (shareToken) {
      await opportunityShareService
        .attributeApplication({ applicationId: application.id, campaignId, applicantCreatorId: creator.id, shareToken })
        .catch((err) => logger.warn({ err: err instanceof Error ? err.message : err, applicationId: application.id }, 'opportunity-share application attribution failed'));
    }

    logActivity({ userId, action: ActivityAction.APPLICATION_CREATED, entityType: EntityType.APPLICATION, entityId: application.id, metadata: { campaignId, proposedRate: input.proposedRate, isFreeEvent: isFreeCampaign } });

    // Freeze the contract terms at submission time (paid campaigns only — a free
    // event has no price/deliverable-for-payment exchange to put under agreement).
    // Creator's e-signature (see submit-proposal.tsx, which gates this call behind
    // the contract modal's "I Agree" button) is implicit in successfully applying.
    // Awaited (not fire-and-forget) since a proposal without a contract would leave
    // the business with nothing to review/sign when they accept.
    const business = await this.businessRepo.findById(campaign.businessId);
    if (business && !isFreeCampaign) {
      await contractService.createForApplication({
        applicationId: application.id,
        campaign,
        business,
        creator,
        proposedRate: input.proposedRate,
        timeline:     input.timeline,
        requirement,
      });
    }

    // Notify the business about the new proposal
    const isFreeEvent = (campaign as any).campaignType === 'OPEN_EVENT';
    if (business) {
      analyticsService.incrProposalSubmitted(userId, business.userId);
      const creatorName = creator.fullName ?? 'A creator';
      const message = input.coverLetter?.trim() ?? '';
      // B2: only the first application in each window pushes; the rest land in
      // the bell and the reminder sweep sends one "N creators applied" push.
      // Gated on reminders.enabled too: the summary push comes from the reminder
      // sweep, so with reminders off every application must push on its own.
      const { enabled: remindersOn, applicationPushWindowMinutes } = await getReminderTimings();
      const pushThrottleKey = remindersOn && applicationPushWindowMinutes > 0
        ? applicationPushKey(campaign.id, applicationPushWindow(new Date(), applicationPushWindowMinutes).index)
        : undefined;
      void notify({
        pushThrottleKey,
        userId:  business.userId,
        type:    NotificationEvent.NEW_APPLICATION,
        title:   isFreeEvent
          ? `${creatorName} joined your event`
          : `${creatorName} submitted a proposal`,
        body:    isFreeEvent
          ? `${creatorName} submitted a participation request for "${campaign.title}". Tap to review.`
          : `${creatorName} has submitted a proposal for "${campaign.title}"`,
        refId:   campaign.id,
        refType: isFreeEvent ? 'event' : 'campaign',
        applicationId: application.id,
        campaignId:    campaign.id,
        // One email per campaign per hour — a popular campaign shouldn't flood
        // the inbox; the bell and push still show every application.
        emailDedupeKey: `campaign:${campaign.id}:proposal_received_email:${Math.floor(Date.now() / 3_600_000)}`,
        email: {
          subject: `New creator application for "${campaign.title}"`,
          heading: isFreeEvent ? 'New participation request' : 'New creator application',
          paragraphs: [
            `${creatorName} applied to "${campaign.title}".`,
            ...(message ? [`"${message.length > 300 ? `${message.slice(0, 300)}…` : message}"`] : []),
          ],
          details: [
            { label: 'Campaign', value: campaign.title },
            ...(!isFreeEvent && input.proposedRate ? [{ label: 'Proposed rate', value: `NPR ${input.proposedRate.toLocaleString()}` }] : []),
          ],
          cta: { label: 'Review Application', url: collaborationWebUrl('BUSINESS', NotificationEvent.NEW_APPLICATION, campaign.id) },
        },
      });
    }

    notificationService.createForAdmins({
      type:    'proposal_submitted',
      title:   'New Proposal Submitted',
      body:    `${creator.fullName ?? 'A creator'} applied to "${campaign.title}".`,
      refId:   campaign.id,
      refType: isFreeEvent ? 'event' : 'campaign',
    }).catch(() => {});

    return application;
  }

  async getCampaignApplications(campaignId: string, userId: string, page: number, limit: number) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) {
      throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    }

    const campaign = await this.repo.findById(campaignId);
    if (!campaign) {
      throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    }

    if (campaign.businessId !== business.id) {
      throw new AppError(getDict().campaign.notAuthorizedToViewApplications, HttpStatus.FORBIDDEN);
    }

    const { applications: raw, total } = await this.repo.findApplicationsByCampaign(
      campaignId,
      page,
      Math.min(limit, 50)
    );

    return { applications: raw.map(toApplicationDto), total, page, limit };
  }

  async getBusinessApplications(
    userId: string,
    page: number,
    limit: number,
    status?: ApplicationStatus,
    campaignType?: CampaignType,
  ) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    const { applications: raw, total } = await this.repo.findApplicationsByBusinessId(
      business.id, page, Math.min(limit, 100), status, campaignType
    );
    return { applications: raw.map(toApplicationDto), total, page, limit };
  }

  async acceptApplication(campaignId: string, appId: string, userId: string) {
    return this.updateApplicationStatus(campaignId, appId, userId, 'ACCEPTED');
  }

  async rejectApplication(campaignId: string, appId: string, userId: string) {
    return this.updateApplicationStatus(campaignId, appId, userId, 'REJECTED');
  }

  // §49 — a lightweight "under consideration" marker, distinct from the full
  // accept/reject flow above: no contract signing, no capacity enforcement,
  // just a status toggle + notification. Toggles PENDING <-> SHORTLISTED;
  // only notifies on the way in (SHORTLISTED), not when reverted, so a
  // business changing their mind a few times doesn't spam the provider.
  async shortlistApplication(campaignId: string, appId: string, userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const campaign = await this.repo.findById(campaignId);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);

    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (application.campaignId !== campaignId) throw new AppError(getDict().campaign.applicationNotInCampaign, HttpStatus.BAD_REQUEST);
    if (application.status !== 'PENDING' && application.status !== 'SHORTLISTED') {
      throw new AppError(getDict().campaign.onlyPendingCanBeShortlisted, HttpStatus.BAD_REQUEST);
    }

    const nextStatus = application.status === 'PENDING' ? 'SHORTLISTED' : 'PENDING';
    const rawUpdated = await this.repo.updateApplicationStatus(appId, nextStatus);
    const updated = toApplicationDto(rawUpdated);

    if (nextStatus === 'SHORTLISTED') {
      logActivity({ userId, action: ActivityAction.APPLICATION_SHORTLISTED, entityType: EntityType.APPLICATION, entityId: appId, metadata: { campaignId, creatorId: application.creatorId } });
    }

    if (nextStatus === 'SHORTLISTED' && application.creator?.userId) {
      notificationService.create({
        userId:  application.creator.userId,
        type:    'proposal_shortlisted',
        title:   `You've been shortlisted!`,
        body:    `${business.businessName ?? 'A business'} shortlisted your proposal for "${campaign.title}".`,
        refId:   campaign.id,
        refType: 'campaign',
      }).catch(() => {});
    }

    return updated;
  }

  private async updateApplicationStatus(
    campaignId: string,
    appId: string,
    userId: string,
    status: 'ACCEPTED' | 'REJECTED'
  ) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const campaign = await this.repo.findById(campaignId);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (campaign.status !== 'ACTIVE') throw new AppError(getDict().campaign.campaignNoLongerActive, HttpStatus.BAD_REQUEST);

    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (application.campaignId !== campaignId) throw new AppError(getDict().campaign.applicationNotInCampaign, HttpStatus.BAD_REQUEST);

    // A free event (OPEN_EVENT) ends at the acceptance itself: there are no
    // deliverables to submit and no work stage to start, so approving a
    // creator lands the application straight at the terminal COMPLETED
    // workStatus in the same write. Paid campaigns keep the full
    // start -> submit -> approve flow and stay at NONE here.
    const isFreeEvent = (campaign as any).campaignType === 'OPEN_EVENT';

    const rawUpdated = await this.repo.updateApplicationStatus(
      appId,
      status,
      status === 'ACCEPTED' && isFreeEvent ? { workStatus: WorkStatus.COMPLETED } : undefined,
    );
    const updated    = toApplicationDto(rawUpdated);

    if (status === 'ACCEPTED') {
      logActivity({ userId, action: ActivityAction.APPLICATION_HIRED, entityType: EntityType.APPLICATION, entityId: appId, metadata: { campaignId, creatorId: application.creatorId } });
    } else {
      logActivity({ userId, action: ActivityAction.APPLICATION_REJECTED, entityType: EntityType.APPLICATION, entityId: appId, metadata: { campaignId, creatorId: application.creatorId } });
    }
    recordCampaignEvent({
      campaignId,
      applicationId: appId,
      axis:          'application',
      fromStatus:    application.status,
      toStatus:      status,
      actorId:       userId,
      actorType:     'BUSINESS',
      metadata:      { creatorId: application.creatorId, isFreeEvent },
    });

    // Escrow spec §9–§10: selecting a creator on a paid campaign opens the
    // business's funding window. Stored absolute; the sweep job expires it.
    if (status === 'ACCEPTED' && !isFreeEvent) {
      const { paymentWindowHours } = await getEscrowTimings();
      await this.repo
        .setEngagementTiming(appId, { paymentDueAt: deadlineFromNow(paymentWindowHours) })
        .catch((err) => logger.warn({ err, appId }, 'failed to set paymentDueAt'));
    }

    // Business's e-signature (see campaign-proposals.tsx, which gates the accept
    // call behind the contract modal's "I Agree" button) — completes the
    // agreement and generates the downloadable PDF. Paid campaigns only; free
    // events never had a contract created for them in apply() above.
    // Not allowed to throw past this point — the application status above is
    // already committed, and everything below (notifications, the real-time
    // socket push, the auto-greeting chat message) still needs to run even if
    // e-signing hiccups. Otherwise the accept "worked" (correct on refresh)
    // but the creator never got a live notification/badge update for it.
    if (status === 'ACCEPTED' && (campaign as any).campaignType === 'PAID_CAMPAIGN') {
      try {
        await contractService.signAsBusiness(appId, business.id);
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : err, appId }, 'signAsBusiness failed after application was accepted');
      }
    }

    // Capacity enforcement branches on whether this application belongs to a
    // CampaignRequirement (multi-role campaign) or not (every campaign that
    // predates CampaignRequirement, and every simple single-category campaign
    // created since — requirementId stays null for these, and the two blocks
    // below run completely unchanged from before CampaignRequirement existed).
    const requirementId = (application as any).requirementId as string | null;

    if (requirementId == null) {
      // Capacity enforcement for OPEN_EVENT (uses capacity field)
      if (status === 'ACCEPTED') {
        const campaignCapacity = (campaign as any).capacity as number | null;
        if (campaignCapacity != null) {
          const acceptedCount = await this.repo.countAcceptedApplications(campaignId);
          if (acceptedCount >= campaignCapacity) {
            const rejected = await this.repo.rejectPendingApplications(campaignId, appId);
            await this.repo.closeCampaign(campaignId);
            // Invited creators who never applied: closed early, not their failure.
            void expireOpenInvitations([campaignId], 'The opportunity closed before a proposal was submitted').catch(() => 0);
            if (rejected.length > 0) {
              notificationService.createMany(
                rejected.map((a) => ({
                  userId:  a.creator.userId,
                  type:    'campaign_closed' as const,
                  title:   `"${campaign.title}" is now full`,
                  body:    'This event has reached its creator capacity.',
                  refId:   campaign.id,
                  // 'campaign_full' — not 'event'/'campaign' — because these go
                  // out to applicants we just auto-REJECTED. The client routes
                  // this refType to the creator's Rejected proposals tab, while
                  // a plain 'campaign' campaign_closed (a cancellation, which
                  // reaches ACCEPTED creators) still opens the activity timeline.
                  refType: 'campaign_full',
                }))
              ).catch(() => {});
            }
          }
        }
      }

      // Capacity enforcement for PAID_CAMPAIGN (uses creatorsNeeded field)
      if (status === 'ACCEPTED' && (campaign as any).campaignType === 'PAID_CAMPAIGN') {
        const needed: number = ((campaign as any).creatorsNeeded as number) ?? 1;
        const acceptedCount = await this.repo.countAcceptedApplications(campaignId);
        if (acceptedCount >= needed) {
          const rejected = await this.repo.rejectPendingApplications(campaignId, appId);
          await this.repo.closeCampaign(campaignId);
            // Invited creators who never applied: closed early, not their failure.
            void expireOpenInvitations([campaignId], 'The opportunity closed before a proposal was submitted').catch(() => 0);
          if (rejected.length > 0) {
            notificationService.createMany(
              rejected.map((a) => ({
                userId:  a.creator.userId,
                type:    'campaign_closed' as const,
                title:   `"${campaign.title}" is now full`,
                body:    'All creator slots for this campaign have been filled.',
                refId:   campaign.id,
                refType: 'campaign_full',
              }))
            ).catch(() => {});
          }
        }
      }
    } else if (status === 'ACCEPTED') {
      // Requirement-scoped: filling one role must never reject applicants for
      // a different, still-open role, and must never close the campaign until
      // every role is filled — see the "NOT YET WIRED" note this replaces in
      // CampaignRequirement's schema comment.
      const acceptedCount = await this.repo.countAcceptedApplicationsForRequirement(requirementId);
      const requirement = await this.repo.findRequirementById(requirementId);
      if (requirement && acceptedCount >= requirement.quantity) {
        const rejected = await this.repo.rejectPendingApplicationsForRequirement(requirementId, appId);
        if (rejected.length > 0) {
          notificationService.createMany(
            rejected.map((a) => ({
              userId:  a.creator.userId,
              type:    'campaign_closed' as const,
              title:   `"${campaign.title}" is now full`,
              body:    'This role has been filled.',
              refId:   campaign.id,
              refType: 'campaign_full',
            }))
          ).catch(() => {});
        }
        if (await this.repo.areAllRequirementsFilled(campaignId)) {
          await this.repo.closeCampaign(campaignId);
            // Invited creators who never applied: closed early, not their failure.
            void expireOpenInvitations([campaignId], 'The opportunity closed before a proposal was submitted').catch(() => 0);
        }
      }
    }

    const creatorUserId = application.creator?.userId as string | undefined;

    if (creatorUserId) {
      if (status === 'ACCEPTED') {
        analyticsService.incrProposalAccepted(creatorUserId, application.creatorId, business.userId, business.id, appId);

        // Accepting a proposal never opens a chat on its own. A free event
        // (OPEN_EVENT) ends at the acceptance itself — there is no work stage
        // and no conversation, only the bell notification below. A paid
        // campaign opens the chat once escrow is actually funded (see
        // finalizeApplicationPayment); until then the business is told in the
        // activity timeline that completing payment unlocks the chat.
      } else {
        analyticsService.incrProposalRejected(creatorUserId);
      }
    }

    if (isFreeEvent) {
      // Free event: only notify + email on ACCEPTED; silently decline
      if (status === 'ACCEPTED' && creatorUserId) {
        notificationService.create({
          userId:  creatorUserId,
          type:    'proposal_accepted',
          title:   `You're accepted for "${campaign.title}"!`,
          body:    `${business.businessName} accepted your proposal. Tap to view the event details.`,
          refId:   campaign.id,
          refType: 'event',
        }).catch(() => {});

        this.repo.getUserEmails([creatorUserId]).then(async (emailMap) => {
          const email = emailMap.get(creatorUserId);
          if (email) {
            await sendEventAcceptedEmail(
              email,
              application.creator?.fullName ?? 'Creator',
              campaign.title,
              business.businessName ?? 'Brand',
              (campaign as any).eventDate ?? null,
              (campaign as any).venue ?? null,
              Array.isArray((campaign as any).benefits) ? (campaign as any).benefits : [],
            );
          }
        }).catch(() => {});

        // Generate the creator's open-event invitation PNG. Fire-and-forget —
        // the acceptance above is already committed and must not be undone if
        // rendering or R2 upload hiccups; the GET /invitation endpoint also
        // self-heals by rendering on demand when this never ran.
        invitationService.generateAndStore(appId).catch((err) =>
          logger.warn({ err: err instanceof Error ? err.message : err, appId }, 'invitation: generate-on-accept failed'),
        );
      }
    } else {
      // Paid campaign: notify creator on both accept and reject
      if (creatorUserId) {
        const type  = status === 'ACCEPTED' ? 'proposal_accepted' : 'proposal_rejected';
        const title = status === 'ACCEPTED'
          ? `Your proposal was accepted!`
          : `Proposal update for "${campaign.title}"`;
        const body  = status === 'ACCEPTED'
          ? `Congratulations! ${business.businessName} accepted your proposal for "${campaign.title}". Payment is expected within 24 hours.`
          : `${business.businessName} has reviewed your proposal for "${campaign.title}".`;

        if (status === 'ACCEPTED') {
          const deadline = (campaign as any).deadline as Date | null | undefined;
          void notify({
            userId:  creatorUserId,
            type:    NotificationEvent.COLLABORATION_SELECTED,
            title,
            body,
            refId:   campaign.id,
            refType: 'campaign',
            applicationId: appId,
            campaignId:    campaign.id,
            email: {
              subject: `You've been selected for "${campaign.title}"`,
              heading: "You're selected!",
              paragraphs: [
                `${business.businessName} selected you for "${campaign.title}".`,
                "Once they fund the collaboration you'll get a notification — then tap \"Let's Start Work\" to confirm and begin.",
              ],
              details: [
                { label: 'Business', value: business.businessName ?? 'Business' },
                { label: 'Campaign', value: campaign.title },
                ...((campaign as any).deliverables ? [{ label: 'Deliverables', value: String((campaign as any).deliverables) }] : []),
                { label: 'Budget', value: `NPR ${application.proposedRate.toLocaleString()}` },
                ...(deadline ? [{ label: 'Deadline', value: new Date(deadline).toLocaleDateString('en-US', { timeZone: 'Asia/Kathmandu', dateStyle: 'medium' }) }] : []),
              ],
              cta: { label: 'View Collaboration', url: collaborationWebUrl('CREATOR', NotificationEvent.COLLABORATION_SELECTED, campaign.id) },
            },
          });
        } else {
          notificationService.create({
            userId:  creatorUserId,
            type,
            title,
            body,
            refId:   campaign.id,
            refType: 'campaign',
          }).catch(() => {});
        }
      }

      // Notify other pending applicants that the spot is filled. Requirement-
      // scoped when this application belongs to a CampaignRequirement — the
      // whole-campaign version below would otherwise wrongly tell applicants
      // for a completely different, still-open role that the campaign closed.
      if (status === 'ACCEPTED') {
        const pendingPromise = requirementId != null
          ? this.repo.findPendingApplicationsForRequirement(requirementId, appId)
          : this.repo.findPendingApplicationsByCampaign(campaignId, appId);
        pendingPromise.then((others) => {
          if (others.length === 0) return;
          return notificationService.createMany(
            others.map((a) => ({
              userId:  a.creator.userId,
              type:    'campaign_closed' as const,
              title:   requirementId != null
                ? `A role on "${campaign.title}" has been filled`
                : `"${campaign.title}" is no longer accepting proposals`,
              body:    requirementId != null
                ? `${business.businessName} has selected a provider for this role. Thank you for applying!`
                : `${business.businessName} has selected a creator for this campaign. Thank you for applying!`,
              refId:   campaign.id,
              refType: 'campaign',
            })),
          );
        }).catch(() => {});
      }
    }

    return updated;
  }

  async getMyApplications(userId: string, page: number, limit: number, status?: ApplicationStatus, needsAction = false, campaignType?: 'PAID_CAMPAIGN' | 'OPEN_EVENT') {
    const creator = await this.creatorRepo.findByUserId(userId);
    if (!creator) {
      throw new AppError(getDict().campaign.creatorProfileNotFound, HttpStatus.NOT_FOUND);
    }

    const { applications: raw, total } = await this.repo.findApplicationsByCreator(
      creator.id,
      page,
      Math.min(limit, 50),
      status,
      needsAction,
      campaignType,
    );

    return { applications: raw.map(toApplicationDto), total, page, limit };
  }

  async payForCampaign(campaignId: string, userId: string, method: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const campaign = await this.repo.findById(campaignId);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (campaign.paymentStatus === 'PAID' || campaign.paymentStatus === 'RELEASED') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForCampaign, HttpStatus.BAD_REQUEST);
    }

    const updated = await this.repo.payForCampaign(campaignId, method);

    // Notify + email accepted creator
    this.repo.findApplicationsByCampaign(campaignId, 1, 50).then(async ({ applications }) => {
      const accepted = applications.find((a) => a.status === 'ACCEPTED');
      if (!accepted) return;
      const creatorUserId = (accepted.creator as any).userId as string;
      await notificationService.create({
        userId:  creatorUserId,
        type:    'payment_released',
        title:   'Payment Secured!',
        body:    `${business.businessName} secured payment for "${campaign.title}". Tap to start creating!`,
        refId:   campaignId,
        refType: 'campaign',
      });
      const emailMap = await this.repo.getUserEmails([creatorUserId]);
      const creatorEmail = emailMap.get(creatorUserId);
      if (creatorEmail) {
        const { creatorConfirmWindowHours } = await getEscrowTimings();
        sendPaymentSecuredEmail(
          creatorEmail,
          (accepted.creator as any).fullName ?? 'Creator',
          campaign.title,
          business.businessName ?? 'Brand',
          campaign.budgetMin,
          creatorConfirmWindowHours,
        ).catch(() => {});
      }
    }).catch(() => {});

    return toCampaignDto(updated);
  }

  // Shared by the mock instant-pay path (payForApplication) and the real
  // Khalti path (confirmKhaltiPayment) — everything that happens once a
  // payment is actually confirmed, regardless of which method got it there.
  private async finalizeApplicationPayment(params: {
    appId: string;
    campaignId: string;
    campaignTitle: string;
    businessId: string;
    businessUserId: string;
    businessName: string;
    creatorId: string;
    creatorUserId?: string;
    proposedRate: number;
    method: string;
  }): Promise<'funded' | 'already' | 'late'> {
    // Funding is decided under the application's row lock, so it can't
    // interleave with the payment-timeout sweep expiring the same slot.
    //  - funded:  still ACCEPTED + NOT_FUNDED → escrow HELD, as normal.
    //  - already: someone else funded it first → nothing to do here.
    //  - late:    the slot expired before the money arrived. Gateway money has
    //             really moved, so it's recorded as received and immediately
    //             refunded (atomically — never left HELD on a dead slot).
    const outcome = await prisma.$transaction(async (tx) => {
      await lockApplication(tx, params.appId);
      const app = await tx.application.findUnique({
        where:  { id: params.appId },
        select: { status: true, escrowStatus: true, paymentStatus: true },
      });
      if (!app) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
      if (app.paymentStatus === 'PAID' || app.paymentStatus === 'RELEASED') return 'already' as const;

      const live = app.status === 'ACCEPTED' && app.escrowStatus === 'NOT_FUNDED';

      // Credits haven't moved yet, so a dead slot is refused outright rather
      // than debited and refunded. Debit and funding share this transaction.
      if (params.method === 'credits') {
        if (!live) throw new AppError(getDict().campaign.creatorMustBeAcceptedFirst, HttpStatus.BAD_REQUEST);
        await this.debitCreditsInTx(tx, params.businessId, params.appId, params.proposedRate);
      }

      const now = new Date();
      await tx.application.update({
        where: { id: params.appId },
        data: {
          // A late payment is still "paid" until an admin confirms the refund
          // transfer; the escrow parks at REFUND_PENDING with a refund request.
          paymentStatus:        'PAID',
          escrowStatus:         live ? 'HELD' : 'REFUND_PENDING',
          paidAt:               now,
          paymentMethod:        params.method,
          khaltiPidx:           null,
          esewaTransactionUuid: null,
        },
      });

      const txBase = {
        method:        params.method,
        applicationId: params.appId,
        campaignId:    params.campaignId,
        businessId:    params.businessId,
      };
      const escrowRef = `escrow:${params.appId}`;
      if (!(await tx.paymentTransaction.findUnique({ where: { reference: escrowRef } }))) {
        await tx.paymentTransaction.create({
          data: { ...txBase, type: 'ESCROW_IN', amount: params.proposedRate, creatorId: params.creatorId, reference: escrowRef },
        });
      }

      if (!live) {
        await createRefundRequestInTx(tx, {
          applicationId:      params.appId,
          campaignId:         params.campaignId,
          businessId:         params.businessId,
          creatorId:          params.creatorId,
          paymentMethod:      params.method,
          amount:             params.proposedRate,
          partial:            false,
          reasonCode:         REFUND_REASON.LATE_PAYMENT,
          reason:             'Payment arrived after the creator selection had expired',
          escrowStatusBefore: app.escrowStatus,
          actorType:          'SYSTEM',
        });
        await recordCampaignEventTx(tx, {
          campaignId: params.campaignId, applicationId: params.appId, axis: 'escrow',
          fromStatus: app.escrowStatus, toStatus: 'REFUND_PENDING', actorType: 'SYSTEM',
          reason:     'Payment arrived after the creator selection had expired',
          metadata:   { amount: params.proposedRate, method: params.method },
        });
      }

      return live ? 'funded' as const : 'late' as const;
    });

    if (outcome === 'already') return outcome;
    if (outcome === 'late') {
      reportError(new Error('Payment received for an expired application — auto-refunded'), {
        event: LogEvent.PAYMENT_LATE_REFUNDED, appId: params.appId, method: params.method, amount: params.proposedRate,
      });
      logActivity({
        userId: null, action: ActivityAction.PAYMENT_REFUNDED, entityType: EntityType.APPLICATION, entityId: params.appId,
        metadata: { campaignId: params.campaignId, amount: params.proposedRate, reason: 'late_payment' },
      });
      notificationService.create({
        userId:  params.businessUserId,
        type:    'payment_refunded',
        title:   'Payment refunded',
        body:    `Your payment for "${params.campaignTitle}" arrived after the creator selection had expired. A refund request for Rs. ${params.proposedRate.toLocaleString()} has been created and is awaiting processing — Kolab will notify you when the transfer is completed. You can select a creator again.`,
        refId:   params.campaignId,
        refType: 'campaign',
      }).catch(() => {});
      notificationService.createForAdmins({
        type:    'payment_refunded',
        title:   'Late payment needs a refund',
        body:    `${params.businessName} paid Rs. ${params.proposedRate.toLocaleString()} via ${params.method} for "${params.campaignTitle}" after the selection expired. Refund it through ${params.method}.`,
        refId:   params.campaignId,
        refType: 'campaign',
      }).catch(() => {});
      return outcome;
    }

    logActivity({
      userId:     params.businessUserId,
      action:     ActivityAction.PAYMENT_ESCROWED,
      entityType: EntityType.APPLICATION,
      entityId:   params.appId,
      metadata:   { campaignId: params.campaignId, amount: params.proposedRate, method: params.method },
    });

    recordCampaignEvent({
      campaignId:    params.campaignId,
      applicationId: params.appId,
      axis:          'escrow',
      fromStatus:    'NOT_FUNDED',
      toStatus:      'HELD',
      actorId:       params.businessUserId,
      actorType:     'BUSINESS',
      metadata:      { amount: params.proposedRate, method: params.method },
    });

    // Escrow spec §13: funding opens the creator's confirmation window. Clears
    // paymentDueAt (the funding window is satisfied).
    const { creatorConfirmWindowHours } = await getEscrowTimings();
    await this.repo
      .setEngagementTiming(params.appId, {
        paymentDueAt:             null,
        creatorConfirmationDueAt: deadlineFromNow(creatorConfirmWindowHours),
      })
      .catch((err) => logger.warn({ err, appId: params.appId }, 'failed to set creatorConfirmationDueAt'));

    if (params.creatorUserId) {
      analyticsService.incrPaymentPaid(params.creatorUserId, params.proposedRate);
      notificationService.create({
        userId:  params.creatorUserId,
        type:    'payment_released',
        title:   `Payment secured for "${params.campaignTitle}"`,
        body:    `${params.businessName} has made the payment. You can now start creating content!`,
        refId:   params.campaignId,
        refType: 'campaign',
      }).catch(() => {});
    }

    // Escrow is now funded — open (or resume) the chat with a greeting on the
    // business's behalf. For a paid campaign this is deferred to here rather
    // than to proposal-acceptance, so the creator isn't dropped into a chat
    // before the business has actually paid (free events open the chat on
    // acceptance instead — see acceptApplication).
    messagingService
      .sendProposalAcceptedMessage(
        params.creatorId,
        params.businessId,
        params.campaignId,
        params.businessUserId,
        `Payment for "${params.campaignTitle}" is complete and now secured with Kolab. You can message here anytime — it will be great working together!`,
      )
      .catch(() => {});

    return outcome;
  }

  // Kolab Rewards — pay for an accepted application entirely with Business
  // Credits, exclusive of any money gateway (never a combination with
  // eSewa/Khalti for one application — the business picks one method).
  // Runs inside finalizeApplicationPayment's transaction (lock the account,
  // verify the live balance, debit) so the debit and the escrow funding commit
  // or roll back together; two concurrent attempts can't both spend the same
  // credits — the second one's ledger insert collides on the same idempotency
  // key (referenceType 'application', referenceId appId) and is rejected.
  private async debitCreditsInTx(tx: Prisma.TransactionClient, businessId: string, appId: string, amount: number) {
    const account = await this.creditsRepo.lockAccount(tx, businessId);
    if ((account?.balance ?? 0) < amount) {
      throw new AppError(getDict().campaign.insufficientCredits, HttpStatus.BAD_REQUEST);
    }
    await recordCreditsTransaction(tx, {
      businessId,
      type:          'CAMPAIGN_BUDGET_SPEND',
      direction:     'DEBIT',
      amount,
      description:   'Applied to fund a creator payment',
      referenceType: 'application',
      referenceId:   appId,
    });
  }

  async payForApplication(appId: string, userId: string, method = 'esewa') {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);

    const campaign = await this.repo.findById(application.campaignId);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (application.status !== 'ACCEPTED') throw new AppError(getDict().campaign.creatorMustBeAcceptedFirst, HttpStatus.BAD_REQUEST);
    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForApplication, HttpStatus.BAD_REQUEST);
    }

    // Real gateways only ever finalize through their own verified callback —
    // never via this instant path, which would mark the escrow funded with no
    // money having moved.
    if (GATEWAY_METHODS.has(method)) {
      throw new AppError(getDict().campaign.gatewayMethodNeedsCheckout, HttpStatus.BAD_REQUEST);
    }

    const funding = await this.finalizeApplicationPayment({
      appId,
      campaignId:     application.campaignId,
      campaignTitle:  campaign.title,
      businessId:     business.id,
      businessUserId: userId,
      businessName:   business.businessName ?? 'Business',
      creatorId:      application.creatorId,
      creatorUserId:  (application.creator as any)?.userId,
      proposedRate:   application.proposedRate,
      method,
    });
    // A concurrent attempt funded it first — this one charged nothing.
    if (funding === 'already') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForApplication, HttpStatus.BAD_REQUEST);
    }
    if (funding === 'late') {
      throw new AppError(getDict().campaign.paymentAfterSelectionExpired, HttpStatus.CONFLICT);
    }

    return { success: true };
  }

  // Admin records a payment the business made to Kolab outside the app
  // (deposit into Kolab's bank account or eSewa wallet). Same funding path as
  // any gateway payment: escrow goes HELD, and the money reaches the creator's
  // wallet through the normal approve → auto-release flow. On top of the usual
  // creator notification, the creator is emailed and the business is told the
  // payment for this creator was received.
  async recordOfflinePayment(appId: string, adminUserId: string, method: string) {
    if (!(OFFLINE_PAYMENT_METHODS as readonly string[]).includes(method)) {
      throw new AppError(`method must be one of ${OFFLINE_PAYMENT_METHODS.join(', ')}`, HttpStatus.BAD_REQUEST);
    }
    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    const campaign = application.campaign;
    if (campaign.campaignType !== 'PAID_CAMPAIGN') {
      throw new AppError('Free events have no payment to record', HttpStatus.BAD_REQUEST);
    }
    if (application.status !== 'ACCEPTED') throw new AppError(getDict().campaign.creatorMustBeAcceptedFirst, HttpStatus.BAD_REQUEST);
    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForApplication, HttpStatus.BAD_REQUEST);
    }

    const business      = campaign.business;
    const businessName  = business.businessName ?? 'Business';
    const creatorUserId = application.creator?.userId;
    const creatorName   = application.creator?.fullName ?? 'Creator';

    const funding = await this.finalizeApplicationPayment({
      appId,
      campaignId:     campaign.id,
      campaignTitle:  campaign.title,
      businessId:     business.id,
      businessUserId: business.userId,
      businessName,
      creatorId:      application.creatorId,
      creatorUserId,
      proposedRate:   application.proposedRate,
      method,
    });
    if (funding === 'already') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForApplication, HttpStatus.BAD_REQUEST);
    }
    // finalizeApplicationPayment only reports 'late' after a state change it
    // made under lock — unreachable here since we checked ACCEPTED above, but
    // a concurrent sweep could expire it in between.
    if (funding === 'late') {
      throw new AppError(getDict().campaign.paymentAfterSelectionExpired, HttpStatus.CONFLICT);
    }

    logAudit({
      userId:     adminUserId,
      actorType:  'ADMIN',
      campaignId: campaign.id,
      action:     AuditAction.ADMIN_OFFLINE_PAYMENT_RECORDED,
      entityType: EntityType.APPLICATION,
      entityId:   appId,
      metadata:   { campaignId: campaign.id, amount: application.proposedRate, method, businessId: business.id },
    });

    notificationService.create({
      userId:  business.userId,
      type:    'payment_released',
      title:   `Payment received for ${creatorName}`,
      body:    `Kolab has received your payment of Rs. ${application.proposedRate.toLocaleString()} for ${creatorName} on "${campaign.title}". It's now secured with Kolab and the creator can start working.`,
      refId:   campaign.id,
      refType: 'campaign',
    }).catch(() => {});

    if (creatorUserId) {
      const creatorEmail = (await this.repo.getUserEmails([creatorUserId])).get(creatorUserId);
      if (creatorEmail) {
        const { creatorConfirmWindowHours } = await getEscrowTimings();
        sendPaymentSecuredEmail(
          creatorEmail, creatorName, campaign.title, businessName, application.proposedRate, creatorConfirmWindowHours,
        ).catch(() => {});
      }
    }

    return { success: true };
  }

  // Step 1 of the Khalti flow: validate + charge the same amount the pay modal
  // showed the business, hand back Khalti's hosted checkout URL. Nothing is
  // marked paid here — that only happens once confirmKhaltiPayment verifies the
  // payment actually completed (see khaltiCallback in the controller).
  async initiateKhaltiPayment(appId: string, userId: string, platform?: 'web' | 'mobile'): Promise<{ paymentUrl: string }> {
    if (!env.KHALTI_RETURN_URL) throw new AppError(getDict().khalti.notConfigured, HttpStatus.SERVICE_UNAVAILABLE);

    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);

    const campaign = await this.repo.findById(application.campaignId);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (application.status !== 'ACCEPTED') throw new AppError(getDict().campaign.creatorMustBeAcceptedFirst, HttpStatus.BAD_REQUEST);
    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForApplication, HttpStatus.BAD_REQUEST);
    }

    const businessUser = (business as any).user as { email?: string | null; phone?: string | null } | undefined;
    const totalNpr = await applicationTotalNpr(this.adminRepo, application.proposedRate);

    const { pidx, paymentUrl } = await khaltiInitiate({
      amountPaisa:       Math.round(totalNpr * 100),
      purchaseOrderId:   appId,
      purchaseOrderName: `Payment for "${campaign.title}"`,
      // Web checkouts return to the /callback/web variant, which redirects to
      // the web app's /payment-result page instead of the native deep link.
      returnUrl:         platform === 'web' ? `${env.KHALTI_RETURN_URL.replace(/\/+$/, '')}/web` : env.KHALTI_RETURN_URL,
      websiteUrl:        frontendBaseUrl,
      customerInfo: {
        name:  business.businessName ?? undefined,
        email: businessUser?.email ?? undefined,
        phone: businessUser?.phone ?? undefined,
      },
    });

    await this.repo.setKhaltiPidx(appId, pidx);

    return { paymentUrl };
  }

  // Step 2: the browser lands back on khaltiCallback with `pidx` — this looks
  // it up against Khalti's own server (never trusting the redirect's query
  // params alone) before finalizing anything.
  async confirmKhaltiPayment(appId: string, pidx: string): Promise<{ campaignId: string }> {
    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);

    // Already finalized — a reloaded callback or a double-redirect lands here
    // as a harmless no-op instead of double-charging the escrow ledger.
    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      logger.info({ event: LogEvent.PAYMENT_CALLBACK_ALREADY_PROCESSED, appId, method: 'khalti' }, 'Khalti callback: payment already processed');
      return { campaignId: application.campaignId };
    }

    if (!application.khaltiPidx || application.khaltiPidx !== pidx) {
      throw new AppError(getDict().campaign.khaltiPaymentMismatch, HttpStatus.BAD_REQUEST);
    }

    const result = await khaltiLookup(pidx);
    if (result.status !== 'Completed') {
      throw new AppError(getDict().campaign.khaltiPaymentStatus(result.status), HttpStatus.BAD_REQUEST);
    }

    const expectedPaisa = Math.round((await applicationTotalNpr(this.adminRepo, application.proposedRate)) * 100);
    if (result.totalAmountPaisa !== expectedPaisa) {
      reportError(new Error('Khalti payment amount mismatch'), { event: LogEvent.PAYMENT_AMOUNT_MISMATCH, method: 'khalti', appId, pidx, expectedPaisa, got: result.totalAmountPaisa });
      throw new AppError(getDict().campaign.paidAmountMismatch, HttpStatus.BAD_REQUEST);
    }

    const campaign = application.campaign as any;
    const funding = await this.finalizeApplicationPayment({
      appId,
      campaignId:     application.campaignId,
      campaignTitle:  campaign.title,
      businessId:     campaign.business.id,
      businessUserId: campaign.business.userId,
      businessName:   campaign.business.businessName ?? 'Business',
      creatorId:      application.creatorId,
      creatorUserId:  (application.creator as any)?.userId,
      proposedRate:   application.proposedRate,
      method:         'khalti',
    });
    if (funding === 'late') {
      throw new AppError(getDict().campaign.paymentAfterSelectionExpired, HttpStatus.CONFLICT);
    }
    return { campaignId: application.campaignId };
  }

  // Fee breakdown for the business's Confirm payment modal — the exact
  // amounts the gateways will charge (see computePaymentBreakdown).
  async getApplicationPaymentBreakdown(appId: string, userId: string): Promise<PaymentBreakdown> {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);
    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    const campaign = await this.repo.findById(application.campaignId);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    return computePaymentBreakdown(this.adminRepo, application.proposedRate);
  }

  // Shared validation for both payment initiate paths (Khalti above, eSewa
  // below) — business owns the campaign, the creator's already accepted, and
  // nothing's been paid yet.
  private async validatePendingPayment(appId: string, userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);

    const campaign = await this.repo.findById(application.campaignId);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (application.status !== 'ACCEPTED') throw new AppError(getDict().campaign.creatorMustBeAcceptedFirst, HttpStatus.BAD_REQUEST);
    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForApplication, HttpStatus.BAD_REQUEST);
    }

    return { business, application, campaign };
  }

  // Step 1 of the eSewa flow: unlike Khalti there's no "initiate" API call that
  // hands back a hosted URL — eSewa needs the browser to POST a signed form
  // directly to it, so this just records a fresh transaction_uuid and points
  // the client at our own checkout page (getEsewaCheckoutForm), which renders
  // that form. Nothing is marked paid here — see confirmEsewaPayment.
  async initiateEsewaPayment(appId: string, userId: string, platform?: 'web' | 'mobile'): Promise<{ paymentUrl: string }> {
    if (!env.ESEWA_RETURN_BASE_URL) throw new AppError(getDict().esewa.notConfigured, HttpStatus.SERVICE_UNAVAILABLE);

    await this.validatePendingPayment(appId, userId);

    const transactionUuid = randomUUID();
    await this.repo.setEsewaTransactionUuid(appId, transactionUuid);

    // Carried through to the checkout page below (a separate request, with no
    // other memory of who initiated) so it can build success/failure_url that
    // redirect back to the right place for web vs. the mobile app's deep link.
    const platformQuery = platform === 'web' ? '?platform=web' : '';
    return { paymentUrl: `${env.ESEWA_RETURN_BASE_URL}/api/payments/esewa/checkout/${appId}${platformQuery}` };
  }

  // Renders the auto-submitting form the checkout page opens — re-validates
  // the application is still pending so a stale/replayed checkout link can't
  // resurrect a transaction_uuid after payment already completed elsewhere.
  async getEsewaCheckoutForm(appId: string, platform?: 'web' | 'mobile'): Promise<EsewaFormFields> {
    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForApplication, HttpStatus.BAD_REQUEST);
    }
    if (!application.esewaTransactionUuid) {
      throw new AppError(getDict().campaign.noPendingEsewaPayment, HttpStatus.BAD_REQUEST);
    }

    return buildEsewaSignedFields({
      appId,
      transactionUuid: application.esewaTransactionUuid,
      totalAmountNpr: await applicationTotalNpr(this.adminRepo, application.proposedRate),
      platform,
    });
  }

  // Step 2: eSewa redirects the browser back with a signed `data` param — this
  // verifies the signature, matches it to our stored transaction_uuid, then
  // re-checks with eSewa's own status API (never trusting the redirect alone,
  // same principle as confirmKhaltiPayment's lookup call) before finalizing.
  async confirmEsewaPayment(appId: string, rawDataParam: string): Promise<{ campaignId: string }> {
    const application = await this.repo.findApplicationById(appId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);

    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      logger.info({ event: LogEvent.PAYMENT_CALLBACK_ALREADY_PROCESSED, appId, method: 'esewa' }, 'eSewa callback: payment already processed');
      return { campaignId: application.campaignId };
    }

    const decoded = decodeEsewaResponse(rawDataParam);
    verifyEsewaSignature(decoded);

    if (!application.esewaTransactionUuid || decoded.transaction_uuid !== application.esewaTransactionUuid) {
      throw new AppError(getDict().campaign.esewaPaymentMismatch, HttpStatus.BAD_REQUEST);
    }

    const expectedNpr = await applicationTotalNpr(this.adminRepo, application.proposedRate);
    const result = await checkEsewaStatus({ transactionUuid: application.esewaTransactionUuid, totalAmountNpr: expectedNpr });
    if (result.status !== 'COMPLETE') {
      throw new AppError(friendlyEsewaStatusMessage(result.status), HttpStatus.BAD_REQUEST);
    }

    if (decoded.total_amount && parseEsewaAmount(decoded.total_amount) !== expectedNpr) {
      reportError(new Error('eSewa payment amount mismatch'), { event: LogEvent.PAYMENT_AMOUNT_MISMATCH, method: 'esewa', appId, expectedNpr, got: decoded.total_amount });
      throw new AppError(getDict().campaign.paidAmountMismatch, HttpStatus.BAD_REQUEST);
    }

    const campaign = application.campaign as any;
    const funding = await this.finalizeApplicationPayment({
      appId,
      campaignId:     application.campaignId,
      campaignTitle:  campaign.title,
      businessId:     campaign.business.id,
      businessUserId: campaign.business.userId,
      businessName:   campaign.business.businessName ?? 'Business',
      creatorId:      application.creatorId,
      creatorUserId:  (application.creator as any)?.userId,
      proposedRate:   application.proposedRate,
      method:         'esewa',
    });
    if (funding === 'late') {
      throw new AppError(getDict().campaign.paymentAfterSelectionExpired, HttpStatus.CONFLICT);
    }

    return { campaignId: application.campaignId };
  }

  // Step 1 of the connectIPS flow. Before minting a new attempt, re-checks
  // this application's still-open attempts with NCHL: a business whose earlier
  // payment went through but never made it back to us (browser closed, timeout
  // during validation) gets that payment applied instead of being charged
  // twice. Otherwise records a fresh attempt — amount frozen now, TXNID
  // carrying the platform (NCHL's redirect URL is fixed per merchant) — and
  // points the client at our checkout page for that TXNID.
  async initiateConnectIpsPayment(
    appId: string,
    userId: string,
    platform?: 'web' | 'mobile',
  ): Promise<{ paymentUrl: string | null; alreadyPaid: boolean }> {
    if (!isConnectIpsConfigured()) throw new AppError(getDict().connectips.notConfigured, HttpStatus.SERVICE_UNAVAILABLE);

    const { application } = await this.validatePendingPayment(appId, userId);

    for (const open of await this.repo.findOpenConnectIpsPayments(appId)) {
      const { outcome } = await this.settleConnectIpsPayment(open.txnId).catch(() => ({ outcome: 'pending' as const }));
      if (outcome === 'success') return { paymentUrl: null, alreadyPaid: true };
    }

    const amountPaisa = toPaisa(await applicationTotalNpr(this.adminRepo, application.proposedRate));
    const txnId = newConnectIpsTxnId(platform === 'web' ? 'web' : 'mobile');
    await this.repo.createConnectIpsPayment({ txnId, applicationId: appId, amountPaisa });
    logger.info({ event: LogEvent.PAYMENT_CONNECTIPS_INITIATED, appId, txnId, amountPaisa }, 'connectIPS payment initiated');

    return { paymentUrl: `${env.CONNECTIPS_RETURN_BASE_URL}/api/payments/connectips/checkout/${txnId}`, alreadyPaid: false };
  }

  // Renders the form the checkout page auto-submits. Keyed by TXNID (not
  // application) so two tabs each post their own attempt. Refuses a finished
  // attempt or an already-funded application so a stale link can't reopen it.
  async getConnectIpsCheckoutForm(txnId: string): Promise<ConnectIpsFormFields> {
    const attempt = await this.repo.findConnectIpsPayment(txnId);
    if (!attempt || attempt.status !== 'INITIATED') {
      throw new AppError(getDict().campaign.noPendingConnectipsPayment, HttpStatus.BAD_REQUEST);
    }
    const application = await this.repo.findApplicationById(attempt.applicationId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      throw new AppError(getDict().campaign.paymentAlreadyMadeForApplication, HttpStatus.BAD_REQUEST);
    }
    return buildConnectIpsSignedFields({ txnId, amountPaisa: attempt.amountPaisa });
  }

  // The one place a connectIPS attempt is resolved — used by the success and
  // failure redirects, the retry re-check in initiate, and the reconcile job.
  // NCHL's redirect is unsigned (just TXNID), so nothing is trusted until
  // validatetxn confirms SUCCESS for this TXNID at the amount frozen on the
  // attempt. Outcomes:
  //  - success: escrow funded (now or earlier — idempotent)
  //  - failed:  not paid (NCHL FAILED, or not completed/not found yet)
  //  - pending: couldn't reach a verdict (NCHL unreachable) — left open for
  //             the reconcile job; never reported to the user as a failure.
  async settleConnectIpsPayment(txnId: string): Promise<{
    outcome: 'success' | 'failed' | 'pending';
    campaignId?: string;
    message?: string;
  }> {
    const attempt = await this.repo.findConnectIpsPayment(txnId);
    if (!attempt) throw new AppError(getDict().campaign.connectipsPaymentMismatch, HttpStatus.BAD_REQUEST);

    const application = await this.repo.findApplicationById(attempt.applicationId);
    if (!application) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    const campaignId = application.campaignId;

    if (attempt.status === 'SUCCESS') {
      logger.info({ event: LogEvent.PAYMENT_CALLBACK_ALREADY_PROCESSED, txnId, method: 'connectips' }, 'connectIPS attempt already settled');
      return { outcome: 'success', campaignId };
    }
    if (attempt.status !== 'INITIATED') return { outcome: 'failed', campaignId };

    let result;
    try {
      result = await validateConnectIpsTxn({ txnId, amountPaisa: attempt.amountPaisa });
    } catch (err) {
      logger.warn({ txnId, err }, 'connectIPS validation inconclusive — left open for reconciliation');
      return { outcome: 'pending', campaignId };
    }
    await this.repo.recordConnectIpsCheck(txnId, result.status, result.statusDesc);

    if (result.status === 'FAILED') {
      await this.repo.claimConnectIpsPayment(txnId, 'FAILED');
      return { outcome: 'failed', campaignId, message: friendlyConnectIpsStatusMessage(result) };
    }
    if (result.status !== 'SUCCESS') {
      // ERROR (NOT FOUND / INCOMPLETE): not paid yet, but the user may still be
      // finishing in an open tab — stays INITIATED until it expires.
      return { outcome: 'failed', campaignId, message: friendlyConnectIpsStatusMessage(result) };
    }

    // Only one concurrent settler wins the claim; the rest see it settled.
    if (!(await this.repo.claimConnectIpsPayment(txnId, 'SUCCESS'))) return { outcome: 'success', campaignId };

    if (application.paymentStatus === 'PAID' || application.paymentStatus === 'RELEASED') {
      // Money arrived for an application that was already funded (a second
      // tab, or another method) — keep the record, alert for a manual refund.
      reportError(new Error('connectIPS payment received for an already-funded application'), {
        event: LogEvent.PAYMENT_CONNECTIPS_DUPLICATE, appId: application.id, txnId, amountPaisa: attempt.amountPaisa,
      });
      return { outcome: 'success', campaignId };
    }

    const campaign = application.campaign as any;
    let funding: Awaited<ReturnType<CampaignService['finalizeApplicationPayment']>>;
    try {
      funding = await this.finalizeApplicationPayment({
        appId:          application.id,
        campaignId,
        campaignTitle:  campaign.title,
        businessId:     campaign.business.id,
        businessUserId: campaign.business.userId,
        businessName:   campaign.business.businessName ?? 'Business',
        creatorId:      application.creatorId,
        creatorUserId:  (application.creator as any)?.userId,
        proposedRate:   application.proposedRate,
        method:         'connectips',
      });
    } catch (err) {
      // NCHL has the money but we couldn't fund the escrow — reopen so the
      // reconcile job retries rather than stranding a confirmed payment.
      await this.repo.reopenConnectIpsPayment(txnId).catch(() => {});
      reportError(err, { event: LogEvent.PAYMENT_CONNECTIPS_FINALIZE_FAILED, txnId, appId: application.id });
      return { outcome: 'pending', campaignId };
    }
    if (funding === 'late') {
      return { outcome: 'failed', campaignId, message: getDict().campaign.paymentAfterSelectionExpired };
    }
    if (funding === 'already') {
      // Another payment funded it between our read above and the lock — this
      // TXNID's money is a second payment and needs a manual refund.
      reportError(new Error('connectIPS payment received for an already-funded application'), {
        event: LogEvent.PAYMENT_CONNECTIPS_DUPLICATE, appId: application.id, txnId, amountPaisa: attempt.amountPaisa,
      });
    }
    return { outcome: 'success', campaignId };
  }

  // Background reconciliation (jobs/reconcileConnectIps): settles attempts the
  // user never came back from, and expires ones still unpaid after the window.
  async reconcileConnectIpsPayments(): Promise<{ checked: number; funded: number; expired: number }> {
    if (!isConnectIpsConfigured()) return { checked: 0, funded: 0, expired: 0 };
    const now = Date.now();
    const due = await this.repo.findConnectIpsPaymentsToReconcile(new Date(now - CONNECTIPS_RECONCILE_AFTER_MS), 25);
    let funded = 0, expired = 0;
    for (const attempt of due) {
      const { outcome } = await this.settleConnectIpsPayment(attempt.txnId).catch(() => ({ outcome: 'pending' as const }));
      if (outcome === 'success') funded++;
      else if (outcome === 'failed' && now - attempt.createdAt.getTime() > CONNECTIPS_EXPIRE_AFTER_MS) {
        if (await this.repo.claimConnectIpsPayment(attempt.txnId, 'EXPIRED')) expired++;
      }
    }
    return { checked: due.length, funded, expired };
  }

  // Job/Application Activity tab — either participant (the applying creator
  // or the campaign's owning business) can read it, never a third party.
  async getApplicationActivity(appId: string, userId: string) {
    const app = await this.repo.findApplicationById(appId);
    if (!app) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);

    const [creator, business] = await Promise.all([
      this.creatorRepo.findByUserId(userId),
      this.businessRepo.findByUserId(userId),
    ]);
    const isCreator = creator != null && app.creatorId === creator.id;
    const isBusiness = business != null && app.campaign.business.id === business.id;
    if (!isCreator && !isBusiness) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);

    const logs = await getActivityForEntity(EntityType.APPLICATION, appId);
    return logs.map(toActivityLogDto);
  }

  async startWork(appId: string, userId: string) {
    const creator = await this.creatorRepo.findByUserId(userId);
    if (!creator) throw new AppError(getDict().campaign.creatorProfileNotFound, HttpStatus.NOT_FOUND);

    const app = await this.repo.findApplicationById(appId);
    if (!app) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (app.creatorId !== creator.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (app.status !== 'ACCEPTED') throw new AppError(getDict().campaign.applicationNotAccepted, HttpStatus.BAD_REQUEST);
    // A free event (OPEN_EVENT) has no work stage at all: being accepted is
    // itself the end of the flow (the application is already COMPLETED, see
    // updateApplicationStatus), so there is nothing to start.
    const isFreeEvent = app.campaign.campaignType === 'OPEN_EVENT';
    if (isFreeEvent) throw new AppError(getDict().campaign.freeEventsNoWorkStage, HttpStatus.BAD_REQUEST);
    if (app.paymentStatus !== 'PAID') throw new AppError(getDict().campaign.paymentNotYetSecured, HttpStatus.BAD_REQUEST);
    assertWorkTransition(app.workStatus, 'IN_PROGRESS');

    // Escrow spec §16/§37: confirming ("Let's Create Content") records the
    // commitment timestamp, closes the confirmation window, and snapshots an
    // absolute content deadline — max(campaign deadline, now + floor) — so a
    // later campaign edit can never move this creator's deadline.
    const { minContentWindowHours } = await getEscrowTimings();
    const floor = deadlineFromNow(minContentWindowHours);
    const contentDeadline = app.campaign.deadline && app.campaign.deadline > floor ? app.campaign.deadline : floor;

    const updated = await this.repo.startWork(appId, {
      creatorConfirmedAt:       new Date(),
      creatorConfirmationDueAt: null,
      contentDeadline,
    });
    analyticsService.incrCampaignStarted(userId);

    logActivity({ userId, action: ActivityAction.APPLICATION_WORK_STARTED, entityType: EntityType.APPLICATION, entityId: appId, metadata: { campaignId: app.campaignId } });
    recordCampaignEvent({ campaignId: app.campaignId, applicationId: appId, axis: 'work', fromStatus: app.workStatus, toStatus: 'IN_PROGRESS', actorId: userId, actorType: 'CREATOR' });

    // Notify + email business
    const businessUserId = app.campaign.business.userId;
    notificationService.create({
      userId:  businessUserId,
      type:    'work_started',
      title:   'Creator Started Working!',
      body:    `${creator.fullName ?? 'Creator'} has started working on "${app.campaign.title}".`,
      refId:   app.campaignId,
      refType: 'campaign',
    }).catch(() => {});

    messagingService
      .sendSystemMessage(app.creatorId, app.campaign.business.id, app.campaignId, userId, 'CREATOR', 'Collaboration started.')
      .catch(() => {});

    this.repo.getUserEmails([businessUserId]).then((emailMap) => {
      const email = emailMap.get(businessUserId);
      if (email) {
        sendWorkStartedEmail(email, app.campaign.business.businessName ?? 'Brand', app.campaign.title, creator.fullName ?? 'Creator').catch(() => {});
      }
    }).catch(() => {});

    return toApplicationDto(updated);
  }

  async submitWork(appId: string, userId: string, data: { note?: string; urls?: string }) {
    const creator = await this.creatorRepo.findByUserId(userId);
    if (!creator) throw new AppError(getDict().campaign.creatorProfileNotFound, HttpStatus.NOT_FOUND);

    const app = await this.repo.findApplicationById(appId);
    if (!app) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (app.creatorId !== creator.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (app.status !== 'ACCEPTED') throw new AppError(getDict().campaign.applicationNotAccepted, HttpStatus.BAD_REQUEST);
    // Free events never ask for a deliverable — see startWork above.
    if (app.campaign.campaignType === 'OPEN_EVENT') {
      throw new AppError(getDict().campaign.freeEventsNoDeliverablesToSubmit, HttpStatus.BAD_REQUEST);
    }
    // Deadline rules are enforced here, not just in the clients.
    assertDeliverableOpenForSubmission(app);
    assertWorkTransition(app.workStatus, 'SUBMITTED');

    // Deliverable links (Google Drive / Dropbox / YouTube — the path for files
    // too large to upload) are newline/comma separated. Normalize bare domains
    // to https:// like the clients do, and reject anything that isn't http(s).
    if (data.urls !== undefined) {
      const links = data.urls.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
        .map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`));
      for (const link of links) {
        let ok = false;
        try {
          const u = new URL(link);
          ok = (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.');
        } catch { /* invalid */ }
        if (!ok) throw new AppError(getDict().campaign.invalidDeliverableLink(link), HttpStatus.BAD_REQUEST);
      }
      data = { ...data, urls: links.length ? links.join('\n') : undefined };
    }

    // Conditional write: only lands while the deliverable is still open and the
    // deadline hasn't passed at this instant. A deadline sweep running at the
    // same moment either sees SUBMITTED (and backs off) or has already moved
    // the row, in which case this update matches nothing.
    const updated = await this.repo.submitWork(appId, data);
    if (!updated) {
      throw new AppError('The submission deadline has passed, so this deliverable can no longer be submitted. You can request an extension if it is still open.', HttpStatus.CONFLICT);
    }

    // Escrow spec §24/§26: opens the business's review window, clears the grace
    // deadline, and flags a late submission for reliability scoring (never
    // blocks payout).
    // Late submissions are refused above; this stays false for every new
    // submission and is kept for older rows/reporting.
    const wasLate = false;
    const { businessReviewHours } = await getEscrowTimings();
    await this.repo
      .setEngagementTiming(appId, {
        businessReviewDueAt:          deadlineFromNow(businessReviewHours),
        businessReviewReminderSentAt: null,
        contentGraceDeadline:         null,
        submittedLate:                wasLate,
      })
      .catch((err) => logger.warn({ err, appId }, 'failed to set businessReviewDueAt'));

    // Escrow spec §5: snapshot this submission as an immutable version, never
    // overwriting earlier ones.
    const version = await this.repo
      .createSubmissionVersion(appId, {
        note:   data.note,
        urls:   data.urls,
        videos: app.deliverableVideos,
        files:  app.deliverableFiles,
        late:   wasLate,
      })
      .catch((err) => { logger.warn({ err, appId }, 'failed to snapshot submission version'); return null; });

    logActivity({ userId, action: ActivityAction.APPLICATION_WORK_SUBMITTED, entityType: EntityType.APPLICATION, entityId: appId, metadata: { campaignId: app.campaignId, hasNote: !!data.note, late: wasLate, version } });
    recordCampaignEvent({ campaignId: app.campaignId, applicationId: appId, axis: 'work', fromStatus: app.workStatus, toStatus: 'SUBMITTED', actorId: userId, actorType: 'CREATOR', metadata: { hasNote: !!data.note, late: wasLate, version } });

    const businessUserId = app.campaign.business.userId;
    const isResubmission = app.workStatus === 'REVISION';
    void notify({
      userId:  businessUserId,
      type:    isResubmission ? NotificationEvent.REVISION_SUBMITTED : NotificationEvent.DELIVERABLE_SUBMITTED,
      title:   isResubmission ? 'Updated deliverable submitted' : 'Work Submitted for Review',
      body:    isResubmission
        ? `${creator.fullName ?? 'Creator'} resubmitted the "${app.campaign.title}" deliverable for review.`
        : `${creator.fullName ?? 'Creator'} submitted deliverables for "${app.campaign.title}". Review within ${Math.round(businessReviewHours / 24) || 1} days.`,
      refId:   app.campaignId,
      refType: 'campaign',
      applicationId: appId,
      campaignId:    app.campaignId,
    });

    messagingService
      .sendSystemMessage(app.creatorId, app.campaign.business.id, app.campaignId, userId, 'CREATOR', 'Deliverable submitted.')
      .catch(() => {});

    this.repo.getUserEmails([businessUserId]).then((emailMap) => {
      const email = emailMap.get(businessUserId);
      if (email) {
        sendWorkSubmittedEmail(email, app.campaign.business.businessName ?? 'Brand', app.campaign.title, creator.fullName ?? 'Creator', data.urls).catch(() => {});
      }
    }).catch(() => {});

    return toApplicationDto(updated);
  }

  async approveWork(appId: string, userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const app = await this.repo.findApplicationById(appId);
    if (!app) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (app.campaign.business.id !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (app.workStatus !== 'SUBMITTED') throw new AppError(getDict().campaign.workNotSubmittedYet, HttpStatus.BAD_REQUEST);
    if (app.escrowStatus === 'FROZEN') throw new AppError(getDict().campaign.engagementUnderDisputeApproving, HttpStatus.CONFLICT);

    return this.performApproval(app, userId, { auto: false });
  }

  // Escrow spec §26 — the review-window sweep calls this when the business
  // never acted and escrow.autoApproveOnReviewTimeout is on. Same effect as a
  // manual approval, attributed to the system.
  async systemApproveWork(appId: string) {
    const app = await this.repo.findApplicationById(appId);
    if (!app) return;
    if (app.workStatus !== 'SUBMITTED') return;
    if (app.escrowStatus === 'FROZEN') return;
    if (app.campaign.campaignType === 'OPEN_EVENT') return;

    logActivity({ userId: null, action: ActivityAction.BUSINESS_REVIEW_AUTO_APPROVED, entityType: EntityType.APPLICATION, entityId: appId, metadata: { campaignId: app.campaignId } });
    await this.performApproval(app, app.campaign.business.userId, { auto: true });
  }

  private async performApproval(
    app: NonNullable<Awaited<ReturnType<CampaignRepository['findApplicationById']>>>,
    actorUserId: string,
    opts: { auto: boolean },
  ) {
    const appId = app.id;
    const isFreeEvent = app.campaign.campaignType === 'OPEN_EVENT';
    const actorType = opts.auto ? 'SYSTEM' : 'BUSINESS';
    assertWorkTransition(app.workStatus, isFreeEvent ? 'COMPLETED' : 'APPROVED');

    if (!opts.auto) {
      logActivity({ userId: actorUserId, action: ActivityAction.APPLICATION_WORK_APPROVED, entityType: EntityType.APPLICATION, entityId: appId, metadata: { campaignId: app.campaignId } });
    }
    recordCampaignEvent({
      campaignId:    app.campaignId,
      applicationId: appId,
      axis:          'work',
      fromStatus:    'SUBMITTED',
      toStatus:      isFreeEvent ? 'COMPLETED' : 'APPROVED',
      actorId:       opts.auto ? null : actorUserId,
      actorType,
      reason:        opts.auto ? 'Review window elapsed' : undefined,
    });

    // The review window is satisfied — stop the sweep from acting again.
    await this.repo.setEngagementTiming(appId, { businessReviewDueAt: null }).catch(() => {});
    await this.repo.setLatestSubmissionOutcome(appId, 'APPROVED').catch(() => {});

    const creatorUserId = app.creator.userId;
    const businessName  = app.campaign.business.businessName ?? 'The business';

    // A free event has no escrow to release, so approval is itself the end of
    // the job — park it at COMPLETED rather than APPROVED.
    if (isFreeEvent) {
      const updated = await this.repo.completeWork(appId);
      notificationService.create({
        userId:  creatorUserId,
        type:    'work_approved',
        title:   'Your project has been approved!',
        body:    `${businessName} confirmed your work for "${app.campaign.title}". This collaboration is complete — thanks for taking part!`,
        refId:   app.campaignId,
        refType: 'event',
      }).catch(() => {});
      return toApplicationDto(updated);
    }

    // Escrow spec §19–§20: when the settlement hold is on, approval doesn't pay
    // out — it starts a protection window during which a dispute can still
    // freeze the funds. The settlement sweep releases once the window passes.
    const timings = await getEscrowTimings();
    const holdEnabled = timings.settlementHoldEnabled && timings.settlementHours > 0;
    if (holdEnabled) {
      assertEscrowTransition(app.escrowStatus, 'RELEASE_PENDING');
      // Conditional on the state we checked — a dispute raised in the meantime
      // has set FROZEN, and an unconditional write would thaw it into
      // RELEASE_PENDING for the settlement sweep to pay out.
      const { count } = await prisma.application.updateMany({
        where: { id: appId, escrowStatus: 'HELD', workStatus: 'SUBMITTED' },
        data: {
          workStatus:       'APPROVED',
          escrowStatus:     'RELEASE_PENDING',
          paymentReleaseAt: deadlineFromNow(timings.settlementHours),
        },
      });
      if (count === 0) {
        const now = await prisma.application.findUnique({ where: { id: appId }, select: { escrowStatus: true } });
        throw now?.escrowStatus === 'FROZEN'
          ? new AppError(getDict().campaign.engagementUnderDispute, HttpStatus.CONFLICT)
          : new AppError(getDict().campaign.workNotSubmittedYet, HttpStatus.CONFLICT);
      }
    }

    this.repo.getUserEmails([creatorUserId]).then((emailMap) => {
      const email = emailMap.get(creatorUserId);
      if (email) {
        sendWorkApprovedEmail(email, app.creator.fullName ?? 'Creator', app.campaign.title, app.proposedRate).catch(() => {});
      }
    }).catch(() => {});

    if (holdEnabled) {
      recordCampaignEvent({
        campaignId:    app.campaignId,
        applicationId: appId,
        axis:          'escrow',
        fromStatus:    app.escrowStatus,
        toStatus:      'RELEASE_PENDING',
        actorId:       opts.auto ? null : actorUserId,
        actorType,
        metadata:      { settlementHours: timings.settlementHours },
      });
      notificationService.create({
        userId:  creatorUserId,
        type:    'work_approved',
        title:   'Your work was approved',
        body:    `${businessName} approved your work for "${app.campaign.title}". Payment releases to your wallet in ${timings.settlementHours}h.`,
        refId:   app.campaignId,
        refType: 'campaign',
      }).catch(() => {});
      notificationService.create({
        userId:  app.campaign.business.userId,
        type:    'work_approved',
        title:   'Work approved',
        body:    `You approved "${app.campaign.title}". Payment releases to the creator in ${timings.settlementHours}h unless you raise an issue.`,
        refId:   app.campaignId,
        refType: 'campaign',
      }).catch(() => {});
      const held = await this.repo.findApplicationById(appId);
      return toApplicationDto(held!);
    }

    // Hold is off — approval releases the held escrow straight away.
    await escrowService.release({
      applicationId: appId,
      actor:         { userId: opts.auto ? null : actorUserId, type: actorType },
      reason:        opts.auto ? 'Review window elapsed' : undefined,
    });
    const released = await this.repo.findApplicationById(appId);
    return toApplicationDto(released!);
  }

  async requestRevision(appId: string, userId: string, note: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const app = await this.repo.findApplicationById(appId);
    if (!app) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (app.campaign.business.id !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    if (app.workStatus !== 'SUBMITTED') throw new AppError(getDict().campaign.workNotSubmittedYet, HttpStatus.BAD_REQUEST);
    if (app.escrowStatus === 'FROZEN') throw new AppError(getDict().campaign.engagementUnderDispute, HttpStatus.CONFLICT);
    assertWorkTransition(app.workStatus, 'IN_PROGRESS');

    // Escrow spec §22: only a configurable number of revisions is included.
    const { maxIncludedRevisions } = await getEscrowTimings();
    const usedRevisions = await this.repo.countRevisions(appId);
    if (usedRevisions >= maxIncludedRevisions) {
      throw new AppError(
        getDict().campaign.maxRevisionsUsed(maxIncludedRevisions),
        HttpStatus.CONFLICT,
      );
    }

    const existingVideos = await this.repo.getDeliverableVideos(appId);

    const updated = await this.repo.requestRevision(appId, note);

    // Escrow spec §5/§21: record how the business responded to this exact
    // submission version — the version snapshot itself is never mutated.
    await this.repo.setLatestSubmissionOutcome(appId, 'REVISION_REQUESTED', note).catch(() => {});

    // Escrow spec §22: a revision reopens the job — snapshot a fresh content
    // deadline for the revised work and stand the review window down.
    const { minContentWindowHours } = await getEscrowTimings();
    await this.repo
      .setEngagementTiming(appId, {
        businessReviewDueAt:  null,
        contentGraceDeadline: null,
        contentDeadline:      deadlineFromNow(minContentWindowHours),
      })
      .catch((err) => logger.warn({ err, appId }, 'failed to reset deadlines on revision'));

    logActivity({ userId, action: ActivityAction.APPLICATION_REVISION_REQUESTED, entityType: EntityType.APPLICATION, entityId: appId, metadata: { campaignId: app.campaignId } });
    recordCampaignEvent({ campaignId: app.campaignId, applicationId: appId, axis: 'work', fromStatus: 'SUBMITTED', toStatus: 'REVISION_REQUESTED', actorId: userId, actorType: 'BUSINESS', reason: note });

    // Send the revision note as a chat message, followed by a copy of each
    // currently-submitted video (see sendRevisionRequestMessage) — awaited
    // here, before the Cloudinary cleanup below, so the creator's in-chat
    // copy is dispatched with URLs that are still live rather than racing
    // the deletion below.
    await messagingService
      .sendRevisionRequestMessage(app.creatorId, business.id, app.campaignId, userId, note, existingVideos)
      .catch(() => {});

    // Clear the *current* deliverable slots so the creator has fresh capacity
    // for the revised submission (videos append, capped at 3). The underlying
    // Cloudinary/R2 assets are deliberately NOT deleted — the submission
    // version snapshotted at submitWork still references them (spec §5/§24:
    // never overwrite previous submissions).
    if (existingVideos.length > 0) await this.repo.clearDeliverableVideos(appId);
    const existingFiles = await this.repo.getDeliverableFiles(appId);
    if (existingFiles.length > 0) await this.repo.clearDeliverableFiles(appId);

    const creatorUserId = app.creator.userId;
    notificationService.create({
      userId:  creatorUserId,
      type:    'revision_requested',
      title:   'Feedback Requested',
      body:    `${business.businessName} requested changes for "${app.campaign.title}". Check the notes.`,
      refId:   app.campaignId,
      refType: 'campaign',
    }).catch(() => {});

    this.repo.getUserEmails([creatorUserId]).then((emailMap) => {
      const email = emailMap.get(creatorUserId);
      if (email) {
        sendRevisionRequestEmail(email, app.creator.fullName ?? 'Creator', app.campaign.title, note).catch(() => {});
      }
    }).catch(() => {});

    return toApplicationDto(updated);
  }

  // Escrow spec §27 — either party can raise a dispute, which freezes the
  // escrow until an admin resolves it. The heavy lifting (Dispute row, freeze,
  // events, notifications to the other party + admins) lives in
  // EscrowService.raiseDispute; this only resolves the caller's role.
  async raiseDispute(appId: string, userId: string, role: 'CREATOR' | 'BUSINESS' | 'ADMIN', reason: string) {
    if (!reason?.trim()) throw new AppError(getDict().campaign.pleaseDescribeIssue, HttpStatus.BAD_REQUEST);

    const app = await this.repo.findApplicationById(appId);
    if (!app) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);

    let raisedByRole: 'BUSINESS' | 'CREATOR';
    if (role === 'BUSINESS') {
      const business = await this.businessRepo.findByUserId(userId);
      if (!business || app.campaign.business.id !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
      raisedByRole = 'BUSINESS';
    } else if (role === 'CREATOR') {
      const creator = await this.creatorRepo.findByUserId(userId);
      if (!creator || app.creatorId !== creator.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
      raisedByRole = 'CREATOR';
    } else {
      throw new AppError(getDict().campaign.adminsDoNotRaiseDisputes, HttpStatus.BAD_REQUEST);
    }

    await escrowService.raiseDispute({ applicationId: appId, raisedByUserId: userId, raisedByRole, reason });

    messagingService
      .sendSystemMessage(app.creatorId, app.campaign.business.id, app.campaignId, userId, raisedByRole, `Dispute raised: ${reason}`)
      .catch(() => {});

    const fresh = await this.repo.findApplicationById(appId);
    return toApplicationDto(fresh!);
  }

  // Back-compat entry for the existing business-only "report issue" route.
  async reportIssue(appId: string, userId: string, reason: string) {
    return this.raiseDispute(appId, userId, 'BUSINESS', reason);
  }

  // ── Deliverable videos ───────────────────────────────────────────────────────
  // Mirrors messaging.service.ts's requestVideoUploadSignature/completeVideoAttachment
  // pair almost exactly (see that file for the "server verifies via Cloudinary's
  // own Admin API, never trusts client-submitted metadata" rationale) — the two
  // differences: no duration cap (deliverable content is legitimately longer than
  // a 2-minute chat clip; only the 500MB size cap applies, enforced both
  // client-side before upload and server-side in completeDeliverableVideo) and a
  // hard cap of 3 videos per application instead of unlimited messages.

  private async assertCanUploadDeliverable(appId: string, userId: string) {
    const creator = await this.creatorRepo.findByUserId(userId);
    if (!creator) throw new AppError(getDict().campaign.creatorProfileNotFound, HttpStatus.NOT_FOUND);

    const app = await this.repo.findApplicationById(appId);
    if (!app) throw new AppError(getDict().campaign.applicationNotFound, HttpStatus.NOT_FOUND);
    if (app.creatorId !== creator.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);
    // Free events have no deliverable stage at all (see submitWork) — checked
    // before the workStatus rule below so the error says why, rather than the
    // misleading "already approved" that COMPLETED would otherwise produce.
    if (app.campaign.campaignType === 'OPEN_EVENT') {
      throw new AppError(getDict().campaign.freeEventsNoDeliverablesToUpload, HttpStatus.BAD_REQUEST);
    }
    // Ownership alone (what submitWork checks) isn't enough here — workStatus
    // can advance to APPROVED/COMPLETED while `status` stays 'ACCEPTED' for the
    // application's entire lifetime, so a plain status check would let a creator
    // keep attaching videos after the business already signed off.
    if (['APPROVED', 'COMPLETED'].includes(app.workStatus)) {
      throw new AppError(getDict().campaign.projectAlreadyApprovedNoVideos, HttpStatus.BAD_REQUEST);
    }
    assertDeliverableOpenForSubmission(app);
    return app;
  }

  async requestDeliverableVideoSignature(
    appId: string,
    userId: string,
    sizeBytes: number,
    mimeType: 'video/mp4' | 'video/quicktime',
  ) {
    await this.assertCanUploadDeliverable(appId, userId);
    const existing = await this.repo.getDeliverableVideos(appId);
    if (existing.length >= 3) throw new AppError(getDict().campaign.maxVideosUploaded, HttpStatus.CONFLICT);
    if (sizeBytes > MAX_VIDEO_SIZE_BYTES) throw new AppError(getDict().campaign.videoExceeds500MB, HttpStatus.BAD_REQUEST);

    const ext = mimeType === 'video/quicktime' ? 'mov' : 'mp4';
    const publicId = `deliverable_${appId}_${Date.now()}_${randomUUID()}`;
    return createVideoUploadPlan(userId, ext, mimeType, sizeBytes, { folder: 'campaigns/deliverables', publicId });
  }

  // Cloudinary branch: unchanged — everything (duration/size/format/url) is
  // read back from Cloudinary's own Admin API. R2 branch: only object
  // existence + real byte size (HeadObject) can be independently verified —
  // duration is trusted from the client; the poster frame (if any) is the
  // client's own locally-extracted thumbnail, verified the same way as
  // chat's completeVideoAttachment (see below).
  async completeDeliverableVideo(
    appId: string,
    userId: string,
    ref: { publicId?: string; key?: string; uploadId?: string; thumbnailKey?: string },
    clientDurationSec?: number,
  ) {
    // Re-checked fresh here, not just at signature time — a 500MB upload can
    // take minutes, during which the business could approve the work.
    await this.assertCanUploadDeliverable(appId, userId);
    const existing = await this.repo.getDeliverableVideos(appId);

    let url:          string;
    let thumbnailUrl: string | undefined;
    let durationSec:  number;
    let format:       string;
    let sizeBytes:    number;
    let provider:     'CLOUDINARY' | 'R2';
    let storedId:     string;

    if (ref.key) {
      if (!ref.key.startsWith(`users/${userId}/videos/`)) {
        throw new AppError(getDict().campaign.invalidUploadReference, HttpStatus.BAD_REQUEST);
      }

      let result;
      try {
        result = ref.uploadId ? await completeR2Multipart(ref.key, ref.uploadId) : await finalizeR2Object(ref.key);
      } catch (err) {
        logger.error({ err, key: ref.key, uploadId: ref.uploadId, appId, userId }, 'deliverable video: R2 verification failed');
        if (ref.uploadId) await abortR2Multipart(ref.key, ref.uploadId);
        throw new AppError(getDict().campaign.couldNotVerifyVideo, HttpStatus.BAD_REQUEST);
      }
      if (!result.url) {
        await deleteR2Object(ref.key);
        throw new AppError(getDict().campaign.videoStorageNotConfigured, HttpStatus.INTERNAL_SERVER_ERROR);
      }
      if (result.sizeBytes > MAX_VIDEO_SIZE_BYTES) {
        await deleteR2Object(ref.key);
        throw new AppError(getDict().campaign.videoExceeds500MB, HttpStatus.BAD_REQUEST);
      }

      url          = result.url;
      durationSec  = Math.round(clientDurationSec || 0);
      format       = ref.key.endsWith('.mov') ? 'mov' : 'mp4';
      sizeBytes    = result.sizeBytes;
      provider     = 'R2';
      storedId     = ref.key;

      // Best-effort — same verification as messaging.service.ts's
      // completeVideoAttachment. A missing/unverifiable thumbnail never fails
      // the submission, the deliverable grid tile just falls back to a plain
      // placeholder.
      thumbnailUrl = undefined;
      if (ref.thumbnailKey?.startsWith(`users/${userId}/thumbnails/`)) {
        try {
          const thumb = await finalizeR2Object(ref.thumbnailKey);
          thumbnailUrl = thumb.url ?? undefined;
        } catch (err) {
          logger.warn({ err, thumbnailKey: ref.thumbnailKey }, 'Could not verify deliverable video thumbnail upload — saving without one');
        }
      }
    } else {
      const publicId = ref.publicId!;
      const expectedPrefix = 'campaigns/deliverables/deliverable_';
      if (!publicId.startsWith(expectedPrefix) || !publicId.includes(`_${appId}_`)) {
        throw new AppError(getDict().campaign.invalidUploadReference, HttpStatus.BAD_REQUEST);
      }

      let resource;
      try {
        resource = await cloudinary.api.resource(publicId, { resource_type: 'video' });
      } catch (err) {
        logger.error({ err, publicId, appId, userId }, 'deliverable video: Cloudinary verification failed');
        throw new AppError(getDict().campaign.couldNotVerifyVideo, HttpStatus.BAD_REQUEST);
      }

      if (!ALLOWED_DELIVERABLE_VIDEO_FORMATS.has((resource.format ?? '').toLowerCase())) {
        await deleteVideo(publicId);
        throw new AppError(getDict().campaign.unsupportedVideoFormat, HttpStatus.BAD_REQUEST);
      }

      // Client-side picker already caps size at 500MB, but that check is trivially
      // bypassable — the server is the only source of truth, same as the format check above.
      if ((resource.bytes ?? 0) > MAX_VIDEO_SIZE_BYTES) {
        await deleteVideo(publicId);
        throw new AppError(getDict().campaign.videoExceeds500MB, HttpStatus.BAD_REQUEST);
      }

      url          = videoPlaybackUrl(resource.secure_url);
      thumbnailUrl = videoThumbnailUrl(resource.secure_url);
      // Cloudinary's own duration wins when present — see messaging.service.ts's
      // completeVideoAttachment for why the client-reported value is the
      // fallback rather than always 0 while the asset is still being indexed.
      durationSec  = Math.round(resource.duration || clientDurationSec || 0);
      format       = 'mp4'; // matches url — always delivered as MP4 regardless of source format
      sizeBytes    = resource.bytes ?? 0;
      provider     = 'CLOUDINARY';
      storedId     = publicId;
    }

    const entry: DeliverableVideo = {
      publicId: storedId,
      url,
      thumbnailUrl,
      durationSec,
      format,
      sizeBytes,
      label:      `Video ${existing.length + 1}`,
      uploadedAt: new Date().toISOString(),
      // Set to READY synchronously here — the checks above (format/size, plus
      // the duration check for chat) are all we verify today, no async job
      // exists yet. See VideoAssetStatus's schema comment for the future path.
      status:     'READY',
      provider,
      uploadId:   ref.uploadId,
    };

    const appended = await this.repo.appendDeliverableVideo(appId, entry);
    if (!appended) {
      if (provider === 'R2') await deleteR2Object(storedId);
      else await deleteVideo(storedId);
      throw new AppError(getDict().campaign.maxVideosUploaded, HttpStatus.CONFLICT);
    }

    return entry;
  }

  async removeDeliverableVideo(appId: string, userId: string, publicId: string) {
    await this.assertCanUploadDeliverable(appId, userId);
    const existing = await this.repo.getDeliverableVideos(appId);
    const entry = existing.find((v) => v.publicId === publicId);
    // A reported deliverable's media is moderation evidence — detach it from
    // the draft but keep the stored asset.
    if (!(await this.isDeliverableReported(appId))) {
      if (entry?.provider === 'R2') await deleteR2Object(publicId).catch(() => {});
      else await deleteVideo(publicId).catch(() => {});
    }
    const updated = await this.repo.removeDeliverableVideo(appId, publicId);
    return toApplicationDto(updated);
  }

  // Any content report (open or closed) on this engagement's deliverable.
  private async isDeliverableReported(appId: string): Promise<boolean> {
    const r = await prisma.report.findFirst({ where: { targetType: 'DELIVERABLE', targetId: appId }, select: { id: true } });
    return !!r;
  }

  async renameDeliverableVideo(appId: string, userId: string, publicId: string, label: string) {
    await this.assertCanUploadDeliverable(appId, userId);
    const updated = await this.repo.renameDeliverableVideo(appId, publicId, label.trim());
    return toApplicationDto(updated);
  }

  // ── Deliverable files (images / PDF / DOCX) ─────────────────────────────────
  // Unlike deliverable videos, these are small enough (<=5MB, enforced by
  // multer's uploadDeliverableFile) to proxy straight through this server —
  // no signing/direct-to-Cloudinary flow needed, and no async verification
  // step since the file is already fully in hand by the time this runs.

  // `isClientDisconnected` reflects the creator tapping X mid-upload on the
  // mobile client — aborting the client's connection doesn't stop this async
  // handler from running (Node has no built-in "cancel my work" for that), so
  // this is checked explicitly at both points where it still matters: before
  // ever touching Cloudinary, and again right after (in case the cancel
  // landed while that call was in flight) so a cancelled upload never ends up
  // live in Cloudinary or appended to deliverables.
  async uploadDeliverableFile(
    appId: string, userId: string, file: Express.Multer.File, isClientDisconnected: () => boolean = () => false,
  ): Promise<DeliverableFile> {
    await this.assertCanUploadDeliverable(appId, userId);

    const existing = await this.repo.getDeliverableFiles(appId);
    if (existing.length >= 10) throw new AppError(getDict().campaign.maxFilesUploaded, HttpStatus.CONFLICT);

    if (isClientDisconnected()) throw new AppError('Upload cancelled', HttpStatus.CLIENT_CLOSED_REQUEST);

    const isImage = file.mimetype.startsWith('image/');
    const publicId = `deliverable_${appId}_${Date.now()}_${randomUUID()}`;
    const url = isImage
      ? await uploadImageToCloudinary(file.buffer, 'campaigns/deliverables', publicId, DELIVERABLE_IMAGE_TRANSFORMATION)
      : await uploadRawFile(file.buffer, 'campaigns/deliverables', publicId);

    if (isClientDisconnected()) {
      // Fire-and-forget: the client is already gone, so there's no response
      // left to hold up waiting on Cloudinary's delete API round-trip for.
      void (isImage ? deleteImage(deliverableFileCloudinaryId(publicId)) : deleteRawFile(deliverableFileCloudinaryId(publicId)));
      throw new AppError('Upload cancelled', HttpStatus.CLIENT_CLOSED_REQUEST);
    }

    const entry: DeliverableFile = {
      id:               randomUUID(),
      publicId,
      url,
      fileType:         isImage ? 'IMAGE' : 'DOCUMENT',
      originalFileName: file.originalname,
      mimeType:         file.mimetype,
      sizeBytes:        file.size,
      uploadedAt:       new Date().toISOString(),
    };

    const appended = await this.repo.appendDeliverableFile(appId, entry);
    if (!appended) {
      await (isImage ? deleteImage(deliverableFileCloudinaryId(publicId)) : deleteRawFile(deliverableFileCloudinaryId(publicId)));
      throw new AppError(getDict().campaign.maxFilesUploaded, HttpStatus.CONFLICT);
    }

    return entry;
  }

  async removeDeliverableFile(appId: string, userId: string, fileId: string) {
    await this.assertCanUploadDeliverable(appId, userId);
    const existing = await this.repo.getDeliverableFiles(appId);
    const target = existing.find((f) => f.id === fileId);
    if (target && !(await this.isDeliverableReported(appId))) {
      await (target.fileType === 'IMAGE' ? deleteImage(deliverableFileCloudinaryId(target.publicId)) : deleteRawFile(deliverableFileCloudinaryId(target.publicId))).catch(() => {});
    }
    const updated = await this.repo.removeDeliverableFile(appId, fileId);
    return toApplicationDto(updated);
  }

  async cancelCampaign(campaignId: string, userId: string) {
    const business = await this.businessRepo.findByUserId(userId);
    if (!business) throw new AppError(getDict().campaign.businessProfileNotFound, HttpStatus.NOT_FOUND);

    const campaign = await this.repo.findById(campaignId);
    if (!campaign) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
    if (campaign.businessId !== business.id) throw new AppError(getDict().campaign.notAuthorized, HttpStatus.FORBIDDEN);

    const updated = await this.repo.cancelCampaign(campaignId);
    if (campaign.status !== 'CANCELLED') {
      this.closeChatsForCancelledCampaign(campaignId).catch(() => {});
      // Invited creators who hadn't applied yet didn't miss anything — the
      // opportunity closed early.
      expireOpenInvitations([campaignId], 'The business cancelled this opportunity').catch(() => {});
    }

    recordCampaignEvent({
      campaignId,
      axis:       'campaign',
      fromStatus: campaign.status,
      toStatus:   'CANCELLED',
      actorId:    userId,
      actorType:  'BUSINESS',
      metadata:   { wasPaid: campaign.paymentStatus === 'PAID' },
    });

    // Notify all accepted creators
    this.repo.findApplicationsByCampaign(campaignId, 1, 50).then(async ({ applications }) => {
      const accepted = applications.filter((a) => a.status === 'ACCEPTED');
      for (const app of accepted) {
        const creatorUserId = (app.creator as any).userId as string;
        const wasPaid = campaign.paymentStatus === 'PAID';
        const refundNote = wasPaid
          ? 'A partial refund (80% of payment) will be processed to your original payment method within 3–5 business days. The 20% deduction covers the platform cancellation fee.'
          : undefined;

        await notificationService.create({
          userId:  creatorUserId,
          type:    'campaign_closed',
          title:   'Campaign Cancelled',
          body:    `${business.businessName} cancelled "${campaign.title}".${wasPaid ? ' A partial refund is being processed.' : ''}`,
          refId:   campaignId,
          refType: 'campaign',
        });

        const emailMap = await this.repo.getUserEmails([creatorUserId]);
        const email = emailMap.get(creatorUserId);
        if (email) {
          sendCampaignCancelledEmail(email, (app.creator as any).fullName ?? 'Creator', campaign.title, true, refundNote).catch(() => {});
        }
      }
    }).catch(() => {});

    return toCampaignDto(updated);
  }

  // Called by the campaign-expiry cron (see jobs/expireCampaigns.ts). Cascades
  // a past-deadline campaign's expiry onto its still-PENDING applications only
  // — ACCEPTED/REJECTED applications are untouched, so an accepted
  // collaboration keeps working normally (submitWork/approveWork/requestRevision
  // have no campaign-status guard) even after its parent campaign expires.
  async expireCampaignsPastDeadline() {
    const { campaigns, applications } = await this.repo.expireCampaignsPastDeadline();
    if (campaigns.length === 0) return { campaignCount: 0, applicationCount: 0 };

    const campaignById = new Map(campaigns.map((c) => [c.id, c]));
    await expireOpenInvitations(campaigns.map((c) => c.id), 'The opportunity ended before a proposal was submitted').catch(() => 0);

    for (const campaign of campaigns) {
      notificationService.createForAdmins({
        type:    'campaign_expired',
        title:   '⏰ Event Expired',
        body:    `"${campaign.title}" by ${campaign.business.businessName} passed its deadline and was closed.`,
        refId:   campaign.id,
        refType: 'campaign',
      }).catch(() => {});

      notificationService.create({
        userId:  campaign.business.userId,
        type:    'event_expired',
        title:   'Your event has expired',
        body:    `"${campaign.title}" passed its deadline and was automatically closed.`,
        refId:   campaign.id,
        refType: campaign.campaignType === 'OPEN_EVENT' ? 'event' : 'campaign',
      }).catch(() => {});

      logActivity({ userId: null, action: ActivityAction.CAMPAIGN_EXPIRED, entityType: EntityType.CAMPAIGN, entityId: campaign.id, metadata: { title: campaign.title } });
      recordCampaignEvent({ campaignId: campaign.id, axis: 'campaign', fromStatus: 'ACTIVE', toStatus: 'EXPIRED', actorType: 'SYSTEM', reason: 'Past deadline' });
    }

    if (applications.length > 0) {
      notificationService.createMany(
        applications.map((a) => ({
          userId:  a.creator.userId,
          type:    'proposal_expired' as const,
          title:   'Your proposal expired',
          body:    `"${campaignById.get(a.campaignId)?.title ?? 'This event'}" reached its deadline before a decision was made on your proposal.`,
          refId:   a.campaignId,
          refType: campaignById.get(a.campaignId)?.campaignType === 'OPEN_EVENT' ? 'event' : 'campaign',
        }))
      ).catch(() => {});

      for (const app of applications) {
        logActivity({ userId: null, action: ActivityAction.APPLICATION_EXPIRED, entityType: EntityType.APPLICATION, entityId: app.id, metadata: { campaignId: app.campaignId } });
        recordCampaignEvent({ campaignId: app.campaignId, applicationId: app.id, axis: 'application', fromStatus: 'PENDING', toStatus: 'EXPIRED', actorType: 'SYSTEM', reason: 'Campaign past deadline' });
      }
    }

    return { campaignCount: campaigns.length, applicationCount: applications.length };
  }

  // ─── Event Q&A ("Ask Organizer") ──────────────────────────────────────────
  // A shared per-event Q&A page for free events (OPEN_EVENT), which never open
  // a chat. Visible to the owning business and every accepted creator; only
  // accepted creators may post questions, only the business may answer/edit.

  // Resolves the caller's relationship to the event, throwing 403/404 as
  // needed. Returns the campaign plus flags/ids the three methods below share.
  private async resolveEventQAViewer(campaignId: string, userId: string) {
    const campaign = await this.repo.findById(campaignId);
    if (!campaign) throw new AppError(getDict().campaign.eventNotFound, HttpStatus.NOT_FOUND);
    if (campaign.campaignType !== 'OPEN_EVENT') {
      throw new AppError(getDict().campaign.qaOnlyForFreeEvents, HttpStatus.BAD_REQUEST);
    }

    const business = await this.businessRepo.findByUserId(userId);
    const isBusinessOwner = !!business && business.id === campaign.businessId;

    let creatorId: string | undefined;
    if (!isBusinessOwner) {
      const creator = await this.creatorRepo.findByUserId(userId);
      if (creator) {
        const accepted = await this.repo.findAcceptedApplication(campaignId, creator.id);
        if (accepted) creatorId = creator.id;
      }
    }

    if (!isBusinessOwner && !creatorId) {
      throw new AppError(getDict().campaign.onlyOrganizerAndCreatorsCanView, HttpStatus.FORBIDDEN);
    }

    return { campaign, isBusinessOwner, creatorId };
  }

  async listEventQuestions(campaignId: string, userId: string) {
    const { isBusinessOwner, creatorId } = await this.resolveEventQAViewer(campaignId, userId);
    const questions = await this.repo.findEventQuestions(campaignId);
    return questions.map((q) =>
      toEventQuestionDto(q, { includeAsker: isBusinessOwner, viewerCreatorId: creatorId }),
    );
  }

  async askEventQuestion(campaignId: string, userId: string, question: string) {
    const { campaign, isBusinessOwner, creatorId } = await this.resolveEventQAViewer(campaignId, userId);
    if (isBusinessOwner || !creatorId) {
      throw new AppError(getDict().campaign.onlyAcceptedCreatorsCanAsk, HttpStatus.FORBIDDEN);
    }

    const raw = await this.repo.createEventQuestion({ campaignId, creatorId, question });

    const business = await this.businessRepo.findById(campaign.businessId);
    if (business) {
      notificationService.create({
        userId:  business.userId,
        type:    'event_question_asked',
        title:   `New question about "${campaign.title}"`,
        body:    `${raw.creator.fullName ?? 'A creator'} asked a question about your event. Tap to answer it.`,
        refId:   campaign.id,
        refType: 'event',
      }).catch(() => {});
    }

    return toEventQuestionDto(raw, { includeAsker: false, viewerCreatorId: creatorId });
  }

  async answerEventQuestion(campaignId: string, questionId: string, userId: string, answer: string) {
    const { campaign, isBusinessOwner } = await this.resolveEventQAViewer(campaignId, userId);
    if (!isBusinessOwner) {
      throw new AppError(getDict().campaign.onlyOrganizerCanAnswer, HttpStatus.FORBIDDEN);
    }

    const existing = await this.repo.findEventQuestionById(questionId);
    if (!existing || existing.campaignId !== campaignId) {
      throw new AppError(getDict().campaign.questionNotFound, HttpStatus.NOT_FOUND);
    }

    const firstAnswer = existing.answeredAt === null;
    const raw = await this.repo.updateEventQuestionAnswer(questionId, answer, firstAnswer);

    // The answer is useful to every accepted creator, not just the asker — the
    // page is shared, so fan the notification out to all of them.
    const creatorUserIds = await this.repo.findAcceptedCreatorUserIds(campaignId);
    const snippet = raw.question.length > 80 ? `${raw.question.slice(0, 80)}…` : raw.question;
    if (creatorUserIds.length > 0) {
      notificationService.createMany(
        creatorUserIds.map((uid) => ({
          userId:  uid,
          type:    'event_question_answered',
          title:   `The organizer answered a question about "${campaign.title}"`,
          body:    `Q: "${snippet}" — tap to see the answer.`,
          refId:   campaign.id,
          refType: 'event',
        })),
      ).catch(() => {});
    }

    return toEventQuestionDto(raw, { includeAsker: true });
  }
}
