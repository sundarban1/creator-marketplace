import { CampaignStatus, ReferralStatus } from '@prisma/client';
import { AdminRepository } from './admin.repository';
import { ReferralRepository } from '../referral/referral.repository';
import { isCreatorProfileComplete, REFERRED_FIRST_EVENT_BONUS } from '../referral/referral.service';
import { recordWalletTransactionIdempotent } from '../wallet/wallet.ledger';
import { BusinessReferralRepository } from '../business-referral/business-referral.repository';
import { isBusinessProfileComplete, REFERRAL_HOLD_DAYS } from '../business-referral/business-referral.service';
import { CampaignService } from '../campaign/campaign.service';
import { escrowService } from '../campaign/escrow.service';
import { toCampaignDto } from '../campaign/campaign.dto';
import { campaignReviewService, type AdminEventAction } from '../campaign/campaign-review.service';

const ADMIN_EVENT_ACTIONS = new Set<string>(['ACTIVE', 'PAUSED', 'CLOSED', 'CANCELLED', 'EXPIRED']);
function isAdminEventAction(status: string): status is Exclude<AdminEventAction, 'DELETED'> {
  return ADMIN_EVENT_ACTIONS.has(status);
}
import type { UpdateCampaignInput } from '../campaign/campaign.schema';
import { notificationService } from '../notifications/notification.service';
import { sendAccountVerifiedEmail, sendVerificationRejectedEmail } from '../../utils/email';
import { AppError } from '../../middleware/error';
import { invalidateSettingsCache } from '../../utils/settingsCache';
import { logActivity } from '../logging/activity.service';
import { logAudit } from '../logging/audit.service';
import { ActivityAction, AuditAction, EntityType } from '../logging/logging.constants';

import { HttpStatus } from '../../constants/httpStatus';
import { AuthRepository } from '../auth/auth.repository';
import { toUserDto } from '../auth/auth.dto';
import { signImpersonationToken, IMPERSONATION_TTL_SEC } from '../../utils/jwt';
import prisma from '../../prisma';
import { emitToAll, emitToUser } from '../../socket';
import { invalidatePublicBusinessProfile } from '../business/business.service';

export class AdminService {
  private repo: AdminRepository;
  private referralRepo: ReferralRepository;
  private businessReferralRepo: BusinessReferralRepository;
  private campaignService: CampaignService;

  constructor() {
    this.repo = new AdminRepository();
    this.referralRepo = new ReferralRepository();
    this.businessReferralRepo = new BusinessReferralRepository();
    this.campaignService = new CampaignService();
  }

  getStats() {
    return this.repo.getStats();
  }

  getUsers(page: number, limit: number, role?: string, search?: string) {
    return this.repo.getAllUsers(page, limit, role, search);
  }

  getCreators(page: number, limit: number, search?: string) {
    return this.repo.getAllCreators(page, limit, search);
  }

  getBusinesses(page: number, limit: number, search?: string) {
    return this.repo.getAllBusinesses(page, limit, search);
  }

  getCampaigns(page: number, limit: number, status?: string, search?: string) {
    return this.repo.getAllCampaigns(page, limit, status, search);
  }

  async getActivityLogs(page: number, limit: number, filters: { userId?: string; action?: string; from?: Date; to?: Date }) {
    const { logs, total } = await this.repo.getAllActivityLogs(page, limit, filters);
    const ids = Array.from(new Set(logs.map((l) => l.userId).filter((id): id is string => !!id)));
    const users = await this.repo.getUserEmailsByIds(ids);
    const emailById = new Map(users.map((u) => [u.id, u.email]));
    return {
      logs: logs.map((l) => ({ ...l, userEmail: l.userId ? emailById.get(l.userId) ?? null : null })),
      total,
    };
  }

  async getAuditLogs(page: number, limit: number, filters: { userId?: string; action?: string; from?: Date; to?: Date }) {
    const { logs, total } = await this.repo.getAllAuditLogs(page, limit, filters);
    const ids = Array.from(new Set(
      logs.flatMap((l) => [l.userId, l.performedBy]).filter((id): id is string => !!id)
    ));
    const users = await this.repo.getUserEmailsByIds(ids);
    const emailById = new Map(users.map((u) => [u.id, u.email]));
    return {
      logs: logs.map((l) => ({
        ...l,
        userEmail:        l.userId      ? emailById.get(l.userId)      ?? null : null,
        performedByEmail: l.performedBy ? emailById.get(l.performedBy) ?? null : null,
      })),
      total,
    };
  }

  verifyUser(userId: string, verified: boolean) {
    return this.repo.updateUserVerification(userId, verified);
  }

  async suspendUser(userId: string, isActive: boolean) {
    const updated = await this.repo.updateUserActiveStatus(userId, isActive);
    if (!isActive) {
      // Revoke every open session and tell connected apps to sign out now —
      // refresh() also rejects inactive users, so a client that ignores the
      // event is still out once its access token expires.
      await new AuthRepository().deleteAllSessions(userId);
      emitToUser(userId, 'session:revoked', { reason: 'suspended' });
    }
    return updated;
  }

  getUser(userId: string) {
    return this.repo.getUserById(userId);
  }

  getCampaignDetail(campaignId: string) {
    return this.repo.getCampaignDetail(campaignId);
  }

  async updateCampaign(campaignId: string, input: UpdateCampaignInput) {
    const before = await this.repo.findCampaignForApproval(campaignId);
    const updated = await this.campaignService.updateAsAdmin(campaignId, input);
    // A status change made through the admin edit form reaches the business
    // like one made from the status control.
    if (before && updated.status !== before.status && isAdminEventAction(updated.status)) {
      campaignReviewService.notifyBusinessOfAdminAction(campaignId, updated.status, updated.updatedAt ?? String(Date.now()));
    }
    return updated;
  }

  async setCampaignStatus(campaignId: string, status: CampaignStatus) {
    // Moderation statuses only move through approve / request-changes / reject,
    // so every decision has a reason, history row and business email.
    const REVIEW: CampaignStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'CHANGES_REQUESTED', 'REJECTED'];
    const current = await this.repo.findCampaignForApproval(campaignId);
    if (!current) throw new AppError('Campaign not found', HttpStatus.NOT_FOUND);
    if (REVIEW.includes(status) || (REVIEW.includes(current.status) && status !== 'CANCELLED')) {
      throw new AppError('Use Approve, Request Changes or Reject to change the review status of an event.', HttpStatus.CONFLICT);
    }
    if (status === 'CLOSED') {
      const campaign = await this.repo.findCampaignForClose(campaignId);
      if (!campaign) throw new AppError('Campaign not found', HttpStatus.NOT_FOUND);

      // Every proposal must be resolved before the event can close: a
      // rejected proposal is already a closed matter, but a pending one
      // still needs a decision and an accepted one still needs its work
      // completed (workStatus COMPLETED) or its payment released — either
      // signals the engagement is actually done.
      const hasUnfinishedProposal = campaign.applications.some((a) =>
        a.status !== 'REJECTED' && a.status !== 'EXPIRED' && a.workStatus !== 'COMPLETED' && a.paymentStatus !== 'RELEASED'
      );
      if (hasUnfinishedProposal) {
        throw new AppError(
          'This event still has proposals that are pending or in progress — every proposal must be completed (or declined) before it can be closed.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    const updated = await this.repo.updateCampaignStatus(campaignId, status);
    this.campaignService.broadcastCampaignUpdated(campaignId);
    if (status === 'CANCELLED' && current.status !== 'CANCELLED') {
      this.campaignService.closeChatsForCancelledCampaign(campaignId).catch(() => {});
    }
    if (status !== current.status && isAdminEventAction(status)) {
      const { updatedAt } = await this.repo.findCampaignForApproval(campaignId) ?? {};
      campaignReviewService.notifyBusinessOfAdminAction(campaignId, status, updatedAt?.toISOString() ?? String(Date.now()));
    }
    return updated;
  }

  // ── Event review (campaign-review.service.ts owns the transition, history,
  // concurrency guard and business email/bell) ───────────────────────────────

  async approveCampaign(campaignId: string, adminId: string) {
    const { campaign, previouslyApproved } = await campaignReviewService.decide(campaignId, adminId, 'APPROVE');
    const dto = toCampaignDto(campaign);
    // Followers hear about an event once — not again when a material edit is re-approved.
    if (!previouslyApproved) {
      this.campaignService.fanOutNewCampaign(dto, campaign.business, campaign.business.userId);
    } else {
      // Re-approved after an edit — it left creator feeds while pending, so
      // open feeds need to refetch to show it again.
      this.campaignService.broadcastCampaignUpdated(campaignId);
    }
    return dto;
  }

  async requestCampaignChanges(campaignId: string, adminId: string, feedback: unknown) {
    const { campaign } = await campaignReviewService.decide(campaignId, adminId, 'REQUEST_CHANGES', { feedback });
    return toCampaignDto(campaign);
  }

  async rejectCampaign(campaignId: string, adminId: string, reason: unknown, allowResubmission: unknown) {
    const { campaign } = await campaignReviewService.decide(campaignId, adminId, 'REJECT', { feedback: reason, allowResubmission });
    return toCampaignDto(campaign);
  }

  getCampaignReviewHistory(campaignId: string, adminId: string) {
    return campaignReviewService.history(campaignId, { id: adminId, role: 'ADMIN' });
  }

  getCampaignReviewCounts() {
    return campaignReviewService.queueCounts();
  }

  // Force-delete — no status guard (unlike setCampaignStatus('CLOSED')
  // above), by design: an admin removing an event should work regardless of
  // whether proposals are pending, accepted, paid, or in progress.
  async deleteCampaign(campaignId: string) {
    const campaign = await this.repo.findCampaignForDeletion(campaignId);
    if (!campaign) throw new AppError('Campaign not found', HttpStatus.NOT_FOUND);
    if (campaign.deletedAt) throw new AppError('Event is already deleted', HttpStatus.BAD_REQUEST);

    const affectedUserIds = campaign.applications.map((a) => a.creator.userId);

    const result = await this.repo.softDeleteCampaignCascade(campaignId);
    // Once per event — a soft-deleted event can't be deleted again.
    campaignReviewService.notifyBusinessOfAdminAction(campaignId, 'DELETED', 'once');
    this.campaignService.broadcastCampaignUpdated(campaignId);

    if (affectedUserIds.length > 0) {
      notificationService.createMany(
        affectedUserIds.map((userId) => ({
          userId,
          type:    'campaign_deleted',
          title:   'Event removed',
          body:    `"${campaign.title}" was removed by an admin. Any accepted proposals or work for it were removed too.`,
          refId:   campaignId,
          refType: 'campaign',
        })),
      ).catch(() => {});
    }

    return { ...result, title: campaign.title };
  }

  async removeUser(userId: string) {
    const result = await this.repo.deleteUser(userId);
    if (!result.deleted) {
      // Evidence hold (moderation/evidenceHold.ts): deleting would cascade
      // away reported content. Admins should suspend instead.
      throw new AppError(
        `This account can't be deleted: it has ${result.hold.openReports} open report(s) and ${result.hold.confirmedSerious} confirmed serious report(s). Its content is kept as evidence — suspend the account from Moderation instead.`,
        HttpStatus.CONFLICT, true, { code: 'EVIDENCE_HOLD' },
      );
    }
    emitToUser(userId, 'session:revoked', { reason: 'deleted' });
    return result;
  }

  // ── Settings ────────────────────────────────────────────────────────────────

  getSettings() {
    return this.repo.getSettings();
  }

  async updateSettings(settings: Record<string, unknown>) {
    await this.repo.upsertSettings(settings);
    // So a saved change (e.g. a rate-limit max) takes effect immediately
    // rather than waiting out settingsCache's TTL.
    invalidateSettingsCache();
    // Tell already-open web/mobile sessions to re-pull /public/platform-flags,
    // so e.g. a new platform fee/tax shows up in a business's pay modal
    // without them logging out or reloading.
    emitToAll('settings:updated', {});
  }

  getSetting(key: string) {
    return this.repo.getSetting(key);
  }

  // ── Conversations ────────────────────────────────────────────────────────────

  getConversationStats() {
    return this.repo.getConversationStats();
  }

  getConversations(page: number, limit: number, status?: string, search?: string) {
    return this.repo.getAllConversations(page, limit, status, search);
  }

  async removeConversation(id: string) {
    const deleted = await this.repo.deleteConversation(id);
    // Drop it from both participants' open inboxes and chat badges.
    for (const p of [deleted.creator, deleted.creator2, deleted.business]) {
      if (p) emitToUser(p.userId, 'conversation:update', { conversationId: id });
    }
    return deleted;
  }

  // ── Referrals ────────────────────────────────────────────────────────────────

  async listReferrals(status?: ReferralStatus) {
    const rows = await this.referralRepo.listAllForAdmin(status);

    return Promise.all(rows.map(async (raw) => {
      let row = raw;
      if (row.status === 'PENDING' && new Date() > row.expiresAt) {
        const updated = await this.referralRepo.updateReferralStatus(row.id, { status: 'EXPIRED' });
        row = { ...row, ...updated };
      }
      const firstEventCompleted = await this.referralRepo.hasApprovedApplication(row.referredId);
      const profileComplete = isCreatorProfileComplete(row.referred);

      return {
        id: row.id,
        referrer: { id: row.referrer.id, name: row.referrer.fullName ?? row.referrer.username },
        referred: { id: row.referred.id, name: row.referred.fullName ?? row.referred.username, isVerified: row.referred.isVerified },
        code: row.code,
        status: row.status,
        linkedAt: row.linkedAt,
        expiresAt: row.expiresAt,
        completedAt: row.completedAt,
        rewardAmount: row.rewardAmount,
        eligibility: {
          verified: row.referred.isVerified,
          profileComplete,
          firstEventCompleted,
          notExpired: row.status !== 'EXPIRED',
        },
      };
    }));
  }

  async releaseReferral(referralId: string, adminUserId: string) {
    const referral = await this.referralRepo.findReferralById(referralId);
    if (!referral) throw new AppError('Referral not found', HttpStatus.NOT_FOUND);
    if (referral.status !== 'PENDING') throw new AppError('Referral is not pending', HttpStatus.BAD_REQUEST);
    if (new Date() > referral.expiresAt) {
      await this.referralRepo.updateReferralStatus(referralId, { status: 'EXPIRED' });
      throw new AppError('Referral has expired', HttpStatus.BAD_REQUEST);
    }

    const referred = await this.referralRepo.findCreatorProfileById(referral.referredId);
    if (!referred) throw new AppError('Referred creator not found', HttpStatus.NOT_FOUND);
    if (!referred.isVerified) throw new AppError('Referred creator is not verified yet', HttpStatus.BAD_REQUEST);
    if (!isCreatorProfileComplete(referred)) throw new AppError('Referred creator profile is not complete yet', HttpStatus.BAD_REQUEST);

    const firstEventCompleted = await this.referralRepo.hasApprovedApplication(referral.referredId);
    if (!firstEventCompleted) throw new AppError('Referred creator has not completed a first event yet', HttpStatus.BAD_REQUEST);

    const updated = await this.referralRepo.updateReferralStatus(referralId, {
      status: 'COMPLETED',
      completedAt: new Date(),
      reviewedBy: adminUserId,
    });

    // Credit the creator wallet ledger — both the referrer's Rs. 500 reward and
    // the referred creator's one-time first-event bonus become real here.
    // Idempotent via WalletTransaction's (referenceId, type) unique index.
    await recordWalletTransactionIdempotent({
      creatorId:        referral.referrerId,
      type:             'REFERRAL_REWARD',
      direction:        'CREDIT',
      amount:           Number(referral.rewardAmount),
      description:      'Referral reward',
      referenceType:    'referral',
      referenceId:      referral.id,
      createdByAdminId: adminUserId,
    });
    await recordWalletTransactionIdempotent({
      creatorId:        referral.referredId,
      type:             'REFERRAL_BONUS',
      direction:        'CREDIT',
      amount:           REFERRED_FIRST_EVENT_BONUS,
      description:      'First event bonus',
      referenceType:    'referral',
      referenceId:      referral.id,
      createdByAdminId: adminUserId,
    });

    // Both creators' wallets just changed — tell them (and refresh their open
    // wallet screens via the bell's notification:new).
    const referrer = await this.referralRepo.findCreatorProfileById(referral.referrerId);
    const rewards = [
      referrer && { userId: referrer.userId, amount: Number(referral.rewardAmount), body: 'Your referral reward has been added to your wallet.' },
      { userId: referred.userId, amount: REFERRED_FIRST_EVENT_BONUS, body: 'Your first event bonus has been added to your wallet.' },
    ].filter((r): r is { userId: string; amount: number; body: string } => !!r);
    notificationService.createMany(rewards.map((r) => ({
      userId:  r.userId,
      type:    'referral_reward',
      title:   `Rs. ${r.amount} added to your wallet`,
      body:    r.body,
      refId:   referral.id,
      refType: 'referral',
    }))).catch(() => {});

    return updated;
  }

  // Escrow release is no longer an admin action — the business approving the
  // work now releases the payment straight to the creator's wallet. See
  // CampaignService.releaseEscrowToCreator (called from approveWork).

  async setCreatorVerified(creatorId: string, verified: boolean, adminUserId: string) {
    const updated = await this.repo.updateCreatorVerification(creatorId, verified);

    if (verified) {
      logActivity({ userId: updated.userId, action: ActivityAction.ACCOUNT_VERIFIED, entityType: EntityType.CREATOR_PROFILE, entityId: updated.id, metadata: { profileId: updated.id, profileType: 'creator' } });
    }
    logAudit({
      userId:      updated.userId,
      action:      verified ? AuditAction.VERIFICATION_APPROVED : AuditAction.VERIFICATION_REJECTED,
      performedBy: adminUserId,
      newValue:    { profileId: updated.id, profileType: 'creator', verified },
    });

    if (verified && updated.user) {
      const name = updated.fullName ?? 'there';
      notificationService.create({
        userId:  updated.userId,
        type:    'account_verified',
        title:   "You're verified!",
        body:    'Your creator profile has been verified — a verified badge now appears next to your name.',
        refId:   updated.id,
        refType: 'creator',
      }).catch(() => {});
      sendAccountVerifiedEmail(updated.user.email, name, 'creator').catch(() => {});
    }
    return updated;
  }

  async setCreatorDocumentStatus(creatorId: string, doc: 'citizenship' | 'pan' | 'companyReg', approved: boolean) {
    return this.repo.setCreatorDocumentStatus(creatorId, doc, approved);
  }

  async setBusinessDocumentStatus(businessId: string, doc: 'pan' | 'companyReg' | 'identity', approved: boolean) {
    return this.repo.setBusinessDocumentStatus(businessId, doc, approved);
  }

  // Marketplace visibility only — the owner keeps full login access. Listings
  // aren't cached, so only the public profile cache needs dropping; the
  // catalog:updated broadcast makes open creator/business screens refetch.
  /**
   * Admin "Log in as" a business: a short-lived access token for the
   * business's own account, tagged with the admin's id (see
   * signImpersonationToken). Silent by design — no notification to the owner,
   * no Session row, no entry in their devices list — but audited here, and
   * everything done with the token is tagged via the request context.
   */
  async impersonateBusiness(businessId: string, adminUserId: string) {
    const business = await prisma.businessProfile.findUnique({
      where: { id: businessId },
      select: { id: true, userId: true, businessName: true },
    });
    if (!business) throw new AppError('Business not found', HttpStatus.NOT_FOUND);
    const user = await new AuthRepository().findUserById(business.userId);
    if (!user || user.role !== 'BUSINESS') throw new AppError('Business account not found', HttpStatus.NOT_FOUND);

    const accessToken = signImpersonationToken({ id: user.id, email: user.email, role: user.role }, adminUserId);
    logAudit({
      userId:      user.id,
      actorType:   'ADMIN',
      action:      AuditAction.BUSINESS_IMPERSONATED,
      entityType:  EntityType.BUSINESS_PROFILE,
      entityId:    business.id,
      performedBy: adminUserId,
      metadata:    { expiresInSec: IMPERSONATION_TTL_SEC },
    });
    return {
      accessToken,
      expiresAt: new Date(Date.now() + IMPERSONATION_TTL_SEC * 1000).toISOString(),
      businessName: business.businessName,
      role: 'BUSINESS' as const,
      displayName: business.businessName,
      user: toUserDto(user),
    };
  }

  /**
   * Admin "Log in as" a creator — same contract as impersonateBusiness: a
   * short-lived, silent, audited access token for the creator's own account.
   */
  async impersonateCreator(creatorId: string, adminUserId: string) {
    const creator = await prisma.creatorProfile.findUnique({
      where: { id: creatorId },
      select: { id: true, userId: true, fullName: true },
    });
    if (!creator) throw new AppError('Creator not found', HttpStatus.NOT_FOUND);
    const user = await new AuthRepository().findUserById(creator.userId);
    if (!user || user.role !== 'CREATOR') throw new AppError('Creator account not found', HttpStatus.NOT_FOUND);

    const accessToken = signImpersonationToken({ id: user.id, email: user.email, role: user.role }, adminUserId);
    logAudit({
      userId:      user.id,
      actorType:   'ADMIN',
      action:      AuditAction.CREATOR_IMPERSONATED,
      entityType:  EntityType.CREATOR_PROFILE,
      entityId:    creator.id,
      performedBy: adminUserId,
      metadata:    { expiresInSec: IMPERSONATION_TTL_SEC },
    });
    return {
      accessToken,
      expiresAt: new Date(Date.now() + IMPERSONATION_TTL_SEC * 1000).toISOString(),
      role: 'CREATOR' as const,
      displayName: creator.fullName,
      user: toUserDto(user),
    };
  }

  async setBusinessActive(businessId: string, isActive: boolean, adminUserId: string) {
    const updated = await this.repo.updateBusinessActiveStatus(businessId, isActive);
    logAudit({
      userId:      updated.userId,
      action:      isActive ? AuditAction.BUSINESS_ACTIVATED : AuditAction.BUSINESS_DEACTIVATED,
      performedBy: adminUserId,
      newValue:    { profileId: updated.id, isActive },
    });
    await invalidatePublicBusinessProfile(updated.id);
    emitToAll('catalog:updated', { kind: 'businesses' });
    return updated;
  }

  async setBusinessVerified(businessId: string, verified: boolean, adminUserId: string) {
    const updated = await this.repo.updateBusinessVerification(businessId, verified);

    if (verified) {
      logActivity({ userId: updated.userId, action: ActivityAction.ACCOUNT_VERIFIED, entityType: EntityType.BUSINESS_PROFILE, entityId: updated.id, metadata: { profileId: updated.id, profileType: 'business' } });
    }
    logAudit({
      userId:      updated.userId,
      action:      verified ? AuditAction.VERIFICATION_APPROVED : AuditAction.VERIFICATION_REJECTED,
      performedBy: adminUserId,
      newValue:    { profileId: updated.id, profileType: 'business', verified },
    });

    if (verified && updated.user) {
      const name = updated.businessName ?? 'there';
      notificationService.create({
        userId:  updated.userId,
        type:    'account_verified',
        title:   "You're verified!",
        body:    'Your business profile has been verified — a verified badge now appears next to your name.',
        refId:   updated.id,
        refType: 'business',
      }).catch(() => {});
      sendAccountVerifiedEmail(updated.user.email, name, 'business').catch(() => {});
    }
    return updated;
  }

  getProviderVerificationQueue(page: number, limit: number) {
    return this.repo.getProviderVerificationQueue(page, limit);
  }

  getBusinessVerificationQueue(page: number, limit: number) {
    return this.repo.getBusinessVerificationQueue(page, limit);
  }

  async rejectCreator(creatorId: string, reason: string, adminUserId: string) {
    const updated = await this.repo.rejectCreatorVerification(creatorId, reason);

    logAudit({
      userId:      updated.userId,
      action:      AuditAction.VERIFICATION_REJECTED,
      performedBy: adminUserId,
      newValue:    { profileId: updated.id, profileType: 'creator', reason },
    });

    if (updated.user) {
      const name = updated.fullName ?? 'there';
      notificationService.create({
        userId:  updated.userId,
        type:    'verification_rejected',
        title:   'Verification not approved',
        body:    `Your verification was not approved: ${reason}`,
        refId:   updated.id,
        refType: 'creator',
      }).catch(() => {});
      sendVerificationRejectedEmail(updated.user.email, name, reason, 'creator').catch(() => {});
    }
    return updated;
  }

  async rejectBusiness(businessId: string, reason: string, adminUserId: string) {
    const updated = await this.repo.rejectBusinessVerification(businessId, reason);

    logAudit({
      userId:      updated.userId,
      action:      AuditAction.VERIFICATION_REJECTED,
      performedBy: adminUserId,
      newValue:    { profileId: updated.id, profileType: 'business', reason },
    });

    if (updated.user) {
      const name = updated.businessName ?? 'there';
      notificationService.create({
        userId:  updated.userId,
        type:    'verification_rejected',
        title:   'Verification not approved',
        body:    `Your business verification was not approved: ${reason}`,
        refId:   updated.id,
        refType: 'business',
      }).catch(() => {});
      sendVerificationRejectedEmail(updated.user.email, name, reason, 'business').catch(() => {});
    }
    return updated;
  }

  // ── Business Referrals ───────────────────────────────────────────────────────

  async listBusinessReferrals(status?: ReferralStatus) {
    const rows = await this.businessReferralRepo.listAllForAdmin(status);

    return Promise.all(rows.map(async (raw) => {
      let row = raw;
      if (row.status === 'PENDING' && new Date() > row.expiresAt) {
        const updated = await this.businessReferralRepo.updateReferralStatus(row.id, { status: 'EXPIRED' });
        row = { ...row, ...updated };
      }

      const qualifyingCampaign = await this.businessReferralRepo.findQualifyingCampaign(row.referredId);
      const fundedCampaignStable = !!qualifyingCampaign
        && Date.now() - qualifyingCampaign.createdAt.getTime() >= REFERRAL_HOLD_DAYS * 24 * 60 * 60 * 1000;
      const profileComplete = isBusinessProfileComplete(row.referred);

      const samePan = !!row.referred.panNo && (
        row.referred.panNo === row.referrer.panNo
        || await this.businessReferralRepo.hasCompletedReferralForPanNo(row.referred.panNo, row.referredId)
      );
      const samePayout = row.referred.paymentMethods.length > 0
        && row.referred.paymentMethods.some((m) => row.referrer.paymentMethods.includes(m));
      const sameDevice = !!(row.referrer.user?.deviceId && row.referred.user?.deviceId
        && row.referrer.user.deviceId === row.referred.user.deviceId);

      return {
        id: row.id,
        referrer: { id: row.referrer.id, name: row.referrer.businessName },
        referred: { id: row.referred.id, name: row.referred.businessName, isVerified: row.referred.isVerified },
        code: row.code,
        status: row.status,
        linkedAt: row.linkedAt,
        expiresAt: row.expiresAt,
        completedAt: row.completedAt,
        rewardAmount: row.rewardAmount,
        eligibility: {
          verified: row.referred.isVerified,
          profileComplete,
          fundedCampaignStable,
          notExpired: row.status !== 'EXPIRED',
        },
        flags: { samePan, samePayout, sameDevice },
      };
    }));
  }

  async releaseBusinessReferral(referralId: string, adminUserId: string) {
    const referral = await this.businessReferralRepo.findReferralById(referralId);
    if (!referral) throw new AppError('Referral not found', HttpStatus.NOT_FOUND);
    if (referral.status !== 'PENDING') throw new AppError('Referral is not pending', HttpStatus.BAD_REQUEST);
    if (new Date() > referral.expiresAt) {
      await this.businessReferralRepo.updateReferralStatus(referralId, { status: 'EXPIRED' });
      throw new AppError('Referral has expired', HttpStatus.BAD_REQUEST);
    }

    const referrer = await this.businessReferralRepo.findBusinessProfileById(referral.referrerId);
    const referred = await this.businessReferralRepo.findBusinessProfileById(referral.referredId);
    if (!referrer || !referred) throw new AppError('Business not found', HttpStatus.NOT_FOUND);

    if (!referred.isVerified) throw new AppError('Referred business is not verified yet', HttpStatus.BAD_REQUEST);
    if (!isBusinessProfileComplete(referred)) throw new AppError('Referred business profile is not complete yet', HttpStatus.BAD_REQUEST);

    const qualifyingCampaign = await this.businessReferralRepo.findQualifyingCampaign(referral.referredId);
    if (!qualifyingCampaign) throw new AppError('Referred business has not published a funded campaign yet', HttpStatus.BAD_REQUEST);
    const ageMs = Date.now() - qualifyingCampaign.createdAt.getTime();
    if (ageMs < REFERRAL_HOLD_DAYS * 24 * 60 * 60 * 1000) {
      throw new AppError(`The funded campaign must be at least ${REFERRAL_HOLD_DAYS} days old before releasing (anti-collusion hold)`, HttpStatus.BAD_REQUEST);
    }

    if (referred.panNo) {
      if (referred.panNo === referrer.panNo) throw new AppError('Referred business shares a PAN/VAT number with the referrer', HttpStatus.BAD_REQUEST);
      const panReused = await this.businessReferralRepo.hasCompletedReferralForPanNo(referred.panNo, referral.referredId);
      if (panReused) throw new AppError('This PAN/VAT number has already collected a referral reward', HttpStatus.BAD_REQUEST);
    }

    const sharedPayout = referred.paymentMethods.length > 0
      && referred.paymentMethods.some((m) => referrer.paymentMethods.includes(m));
    if (sharedPayout) throw new AppError('Referred business shares a payout account with the referrer', HttpStatus.BAD_REQUEST);

    if (referrer.user?.deviceId && referred.user?.deviceId && referrer.user.deviceId === referred.user.deviceId) {
      throw new AppError('Referred business signed up from the same device as the referrer', HttpStatus.BAD_REQUEST);
    }

    return this.businessReferralRepo.updateReferralStatus(referralId, {
      status: 'COMPLETED',
      completedAt: new Date(),
      reviewedBy: adminUserId,
    });
  }

  // ── Payments ────────────────────────────────────────────────────────────────

  async getPayments(page: number, limit: number, type?: string, search?: string) {
    const { transactions, total } = await this.repo.getAllPaymentTransactions(page, limit, type, search);

    // "From"/"To" resolve the platform-as-escrow leg that has no profile of its
    // own — an ESCROW_IN goes business -> platform, a PAYOUT goes platform -> creator.
    const rows = transactions.map((t) => ({
      id:        t.id,
      type:      t.type,
      amount:    t.amount,
      method:    t.method,
      campaign:  t.campaign.title,
      from:      t.type === 'ESCROW_IN' ? (t.business.businessName ?? 'Business') : 'Kolab (Escrow)',
      to:        t.type === 'ESCROW_IN' ? 'Kolab (Escrow)' : (t.creator?.fullName ?? 'Creator'),
      createdAt: t.createdAt,
    }));

    return { transactions: rows, total };
  }

  // ── Disputes (escrow spec §28) ──────────────────────────────────────────────

  async getDisputes(page: number, limit: number, status?: string) {
    return this.repo.listDisputes(page, limit, status);
  }

  async resolveDispute(
    disputeId: string,
    adminUserId: string,
    body: {
      outcome: 'CREATOR_WON' | 'BUSINESS_WON' | 'PARTIAL' | 'DISMISSED';
      note: string;
      creatorAmount?: number;
      businessAmount?: number;
    },
  ) {
    const before = await this.repo.findDisputeById(disputeId);
    if (!before) throw new AppError('Dispute not found', HttpStatus.NOT_FOUND);

    await escrowService.resolveDispute({
      disputeId,
      adminUserId,
      outcome:        body.outcome,
      note:           body.note,
      creatorAmount:  body.creatorAmount,
      businessAmount: body.businessAmount,
    });

    // Admin overrides of the money flow must be audited with the reason (§35).
    logAudit({
      userId:      adminUserId,
      action:      AuditAction.DISPUTE_RESOLVED,
      performedBy: adminUserId,
      oldValue:    { status: before.status },
      newValue:    { status: 'RESOLVED', outcome: body.outcome, note: body.note, creatorAmount: body.creatorAmount, businessAmount: body.businessAmount },
    });

    return this.repo.findDisputeById(disputeId);
  }
}
