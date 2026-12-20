import { Request, Response, NextFunction } from 'express';
import { CampaignStatus, ApplicationStatus, CampaignType } from '@prisma/client';
import { CampaignService } from './campaign.service';
import { campaignReviewService, PUBLISHED_VERIFIED_MESSAGE, SUBMITTED_FOR_REVIEW_MESSAGE } from './campaign-review.service';
import { toCampaignDto } from './campaign.dto';
import { recordCampaignView } from './campaign-views';
import { isCreatorVisible } from './campaign-review.rules';
import { analyticsService } from '../analytics/analytics.service';
import { success, paginated } from '../../utils/response';
import { uploadImage as uploadToCloudinary } from '../../utils/cloudinary';
import { AppError } from '../../middleware/error';
import { getDict } from '../../i18n';
import { storeCampaignAttachment } from './campaign-attachments';
import { assertCampaignAttachmentSize } from '../../middleware/upload';
import { env, frontendBaseUrl } from '../../config/env';
import { logger } from '../../config/logger';
import { LogEvent } from '../../config/observability';
import { buildEsewaCheckoutHtml, decodeEsewaResponse, esewaCheckoutCsp } from '../../utils/esewa';
import { buildConnectIpsCheckoutHtml, connectIpsCheckoutCsp, platformFromTxnId } from '../../utils/connectips';
import type { SubmitReviewInput, DeliverableVideoSignatureRequestInput, DeliverableVideoCompleteInput, RenameDeliverableVideoInput, AskEventQuestionInput, AnswerEventQuestionInput } from './campaign.schema';

import { HttpStatus } from '../../constants/httpStatus';
import { sendAppRedirect } from '../../utils/appRedirect';

const campaignService = new CampaignService();
const FEATURE_IMAGE_TRANSFORMATION = [{ width: 800, height: 450, crop: 'fill' }];

// Web landing for eSewa / connectIPS / Khalti results — see web's PaymentResultPage.
function webPaymentResultUrl(payment: 'success' | 'failed' | 'pending', campaignId?: string, error?: string): string {
  const qs = new URLSearchParams({ payment });
  if (campaignId) qs.set('campaignId', campaignId);
  if (error) qs.set('paymentError', error);
  return `${frontendBaseUrl}/payment-result?${qs.toString()}`;
}

export class CampaignController {
  async uploadFeatureImage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) throw new AppError(getDict().campaign.noImageFileProvided, HttpStatus.BAD_REQUEST);
      const imageUrl = await uploadToCloudinary(
        req.file.buffer,
        'campaigns/features',
        `feature_${req.user!.id}_${Date.now()}`,
        FEATURE_IMAGE_TRANSFORMATION,
      );
      success(res, { imageUrl }, 'Image uploaded');
    } catch (err) {
      next(err);
    }
  }

  async uploadAttachment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) throw new AppError(getDict().campaign.noImageFileProvided, HttpStatus.BAD_REQUEST);
      assertCampaignAttachmentSize(req.file, req.language);
      success(res, await storeCampaignAttachment(req.user!.id, req.file), 'Attachment uploaded', 201);
    } catch (err) {
      next(err);
    }
  }

  async listTemplates(req: Request, res: Response, next: NextFunction): Promise<void> {
    try { success(res, await campaignService.listTemplates(req.user!.id)); } catch (err) { next(err); }
  }

  async saveTemplate(req: Request, res: Response, next: NextFunction): Promise<void> {
    try { success(res, await campaignService.saveTemplate(req.user!.id, req.body), 'Template saved', 201); } catch (err) { next(err); }
  }

  async deleteTemplate(req: Request, res: Response, next: NextFunction): Promise<void> {
    try { success(res, await campaignService.deleteTemplate(req.user!.id, req.params.id), 'Template deleted'); } catch (err) { next(err); }
  }

  async createDraftFrom(req: Request, res: Response, next: NextFunction): Promise<void> {
    try { success(res, await campaignService.createDraftFrom(req.user!.id, req.body), 'Draft created', 201); } catch (err) { next(err); }
  }

  async validateCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      success(res, campaignService.validateCampaign(req.body));
    } catch (err) {
      next(err);
    }
  }

  async createDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      success(res, await campaignService.createDraft(req.user!.id, req.body), 'Draft saved', 201);
    } catch (err) {
      next(err);
    }
  }

  async getLatestDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      success(res, await campaignService.getLatestDraft(req.user!.id));
    } catch (err) {
      next(err);
    }
  }

  async updateDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      success(res, await campaignService.updateDraft(req.params.id, req.user!.id, req.body), 'Draft saved');
    } catch (err) {
      next(err);
    }
  }

  async publishDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      success(res, await campaignService.publishDraft(req.params.id, req.user!.id), 'Campaign published');
    } catch (err) {
      next(err);
    }
  }

  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const campaign = await campaignService.create(req.user!.id, req.body);
      const message = campaign.status === 'PENDING_APPROVAL' ? SUBMITTED_FOR_REVIEW_MESSAGE
        : campaign.status === 'ACTIVE' ? PUBLISHED_VERIFIED_MESSAGE
        : 'Campaign created successfully';
      success(res, campaign, message, 201);
    } catch (err) {
      next(err);
    }
  }

  async getCategories(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const categories = await campaignService.getCategories();
      success(res, categories, 'Categories retrieved successfully');
    } catch (err) {
      next(err);
    }
  }

  getMasterCategories(req: Request, res: Response, next: NextFunction): void {
    try {
      const categories = campaignService.getMasterCategories();
      success(res, categories, 'Master categories retrieved successfully');
    } catch (err) {
      next(err);
    }
  }

  async getPlatforms(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const platforms = await campaignService.getPlatforms();
      success(res, platforms, 'Platforms retrieved successfully');
    } catch (err) {
      next(err);
    }
  }

  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { campaigns, total, page, limit } = await campaignService.list(req.query as any, req.language, req.user?.id);
      paginated(res, campaigns, total, page, limit);
    } catch (err) {
      next(err);
    }
  }

  async nearby(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { campaigns, total, page, limit } = await campaignService.nearby(req.query as any, req.language, req.user?.id);
      paginated(res, campaigns, total, page, limit);
    } catch (err) {
      next(err);
    }
  }

  async getRecommended(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const limit = parseInt(req.query.limit as string) || 10;
      const campaigns = await campaignService.getRecommendedForCreator(req.user!.id, limit, req.language);
      paginated(res, campaigns, campaigns.length, 1, campaigns.length);
    } catch (err) {
      next(err);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const campaign = await campaignService.getById(req.params.id, req.language, req.user ?? null);
      // App views count too — but only creators browsing a live event, so the
      // owning business (or an admin) checking its own page doesn't inflate it.
      if (req.user?.role === 'CREATOR' && isCreatorVisible(campaign.status)
        && (await recordCampaignView(campaign.id, req, req.user.id))) campaign.viewCount += 1;
      success(res, campaign, 'Campaign retrieved successfully');
    } catch (err) {
      next(err);
    }
  }

  // Public event detail (unauthenticated, mounted under /api/public/events).
  // Only surfaces campaigns in a publicly-visible state — a DRAFT or
  // PENDING_APPROVAL campaign 404s here even if its id is known.
  async getPublicById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // :id may be a slug (kolab.com.np/events/food-photography-collab-...)
      // or a raw id (older links) — see CampaignService.resolveSlugToId.
      const id = await campaignService.resolveSlugToId(req.params.id);
      if (!id) throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
      const campaign = await campaignService.getById(id, req.language, req.user ? { id: req.user.id, role: req.user.role } : null);
      const PUBLIC_STATUSES: CampaignStatus[] = [
        CampaignStatus.ACTIVE,
        CampaignStatus.PAUSED,
        CampaignStatus.CLOSED,
        CampaignStatus.EXPIRED,
      ];
      if (!PUBLIC_STATUSES.includes(campaign.status as CampaignStatus)) {
        throw new AppError(getDict().campaign.campaignNotFound, HttpStatus.NOT_FOUND);
      }
      // Reflect this visit in the count we return, so a first-time viewer sees it tick.
      if (await recordCampaignView(id, req)) campaign.viewCount += 1;
      success(res, campaign, 'Campaign retrieved successfully');
    } catch (err) {
      next(err);
    }
  }

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const campaign = await campaignService.update(req.params.id, req.user!.id, req.body);
      success(res, campaign, campaign.status === 'PENDING_APPROVAL' ? SUBMITTED_FOR_REVIEW_MESSAGE : 'Campaign updated successfully');
    } catch (err) {
      next(err);
    }
  }

  // POST /api/campaigns/:id/resubmit — CHANGES_REQUESTED / resubmittable
  // REJECTED → PENDING_APPROVAL without further edits.
  async resubmitForReview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const raw = await campaignReviewService.resubmit(req.params.id, req.user!.id);
      success(res, toCampaignDto(raw), SUBMITTED_FOR_REVIEW_MESSAGE);
    } catch (err) {
      next(err);
    }
  }

  // GET /api/campaigns/:id/review-history — owner business or admin only.
  async getReviewHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      success(res, await campaignReviewService.history(req.params.id, req.user!));
    } catch (err) {
      next(err);
    }
  }

  async delete(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await campaignService.delete(req.params.id, req.user!.id);
      success(res, result, 'Campaign deleted successfully');
    } catch (err) {
      next(err);
    }
  }

  async getMyCampaigns(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 10;
      // `status=REVIEW` = every event in moderation (pending, changes
      // requested, rejected) — the business "In review" tab.
      const rawStatus = req.query.status as string | undefined;
      const status: CampaignStatus | CampaignStatus[] | undefined = rawStatus === 'REVIEW'
        ? [CampaignStatus.PENDING_APPROVAL, CampaignStatus.CHANGES_REQUESTED, CampaignStatus.REJECTED]
        : rawStatus && (Object.values(CampaignStatus) as string[]).includes(rawStatus) ? rawStatus as CampaignStatus : undefined;
      const search = (req.query.search as string)?.trim() || undefined;
      // Optional Paid / Open split for the mobile "My Work" top menu.
      const rawType = req.query.campaignType as string | undefined;
      const campaignType = rawType === 'PAID_CAMPAIGN' || rawType === 'OPEN_EVENT' ? rawType : undefined;
      const { campaigns, total } = await campaignService.getMyCampaigns(req.user!.id, page, limit, req.language, status, search, campaignType);
      paginated(res, campaigns, total, page, limit);
    } catch (err) {
      next(err);
    }
  }

  async getFeaturedQuota(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const quota = await campaignService.getFeaturedQuota(req.user!.id);
      success(res, quota);
    } catch (err) {
      next(err);
    }
  }

  async apply(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const application = await campaignService.apply(req.params.id, req.user!.id, req.body);
      success(res, application, 'Application submitted successfully', 201);
    } catch (err) {
      next(err);
    }
  }

  async getCampaignApplications(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 10;
      const { applications, total } = await campaignService.getCampaignApplications(
        req.params.id,
        req.user!.id,
        page,
        limit
      );
      paginated(res, applications, total, page, limit);
    } catch (err) {
      next(err);
    }
  }

  async acceptApplication(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const application = await campaignService.acceptApplication(
        req.params.id,
        req.params.appId,
        req.user!.id
      );
      success(res, application, 'Application accepted');
    } catch (err) {
      next(err);
    }
  }

  async rejectApplication(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const application = await campaignService.rejectApplication(
        req.params.id,
        req.params.appId,
        req.user!.id
      );
      success(res, application, 'Application rejected');
    } catch (err) {
      next(err);
    }
  }

  async shortlistApplication(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const application = await campaignService.shortlistApplication(
        req.params.id,
        req.params.appId,
        req.user!.id
      );
      success(res, application, 'Application shortlist status updated');
    } catch (err) {
      next(err);
    }
  }

  async getBusinessApplications(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 50;
      const status = req.query.status as ApplicationStatus | undefined;
      const campaignType = req.query.campaignType as CampaignType | undefined;
      const { applications, total } = await campaignService.getBusinessApplications(
        req.user!.id, page, limit, status, campaignType
      );
      paginated(res, applications, total, page, limit);
    } catch (err) {
      next(err);
    }
  }

  async getMyApplications(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 10;
      const status = req.query.status as ApplicationStatus | undefined;
      const needsAction = req.query.filter === 'action';
      // Optional; anything other than the two known types is ignored.
      const rawType = req.query.campaignType;
      const campaignType = rawType === 'PAID_CAMPAIGN' || rawType === 'OPEN_EVENT' ? rawType : undefined;
      const { applications, total } = await campaignService.getMyApplications(
        req.user!.id,
        page,
        limit,
        status,
        needsAction,
        campaignType,
      );
      paginated(res, applications, total, page, limit);
    } catch (err) {
      next(err);
    }
  }

  async payForCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { method } = req.body as { method?: string };
      const result = await campaignService.payForCampaign(
        req.params.id,
        req.user!.id,
        method ?? 'ESEWA'
      );
      success(res, result, 'Payment successful');
    } catch (err) {
      next(err);
    }
  }

  async submitWork(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await campaignService.submitWork(
        req.params.appId,
        req.user!.id,
        req.body as { note?: string; urls?: string }
      );
      success(res, result, 'Work submitted successfully');
    } catch (err) {
      next(err);
    }
  }

  async approveWork(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await campaignService.approveWork(req.params.appId, req.user!.id);
      success(res, result, 'Work approved');
    } catch (err) {
      next(err);
    }
  }

  async reportIssue(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { reason } = req.body as { reason?: string };
      const role = (req.user!.role === 'CREATOR' ? 'CREATOR' : 'BUSINESS') as 'CREATOR' | 'BUSINESS';
      const result = await campaignService.raiseDispute(req.params.appId, req.user!.id, role, reason ?? '');
      success(res, result, 'Dispute raised');
    } catch (err) {
      next(err);
    }
  }

  async requestRevision(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { note } = req.body as { note?: string };
      const result = await campaignService.requestRevision(
        req.params.appId,
        req.user!.id,
        note ?? ''
      );
      success(res, result, 'Feedback sent');
    } catch (err) {
      next(err);
    }
  }

  async getDeliverableVideoSignature(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { sizeBytes, mimeType } = req.body as DeliverableVideoSignatureRequestInput;
      const result = await campaignService.requestDeliverableVideoSignature(req.params.appId, req.user!.id, sizeBytes, mimeType);
      success(res, result, 'Upload signature issued');
    } catch (err) {
      next(err);
    }
  }

  async completeDeliverableVideo(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { publicId, key, uploadId, thumbnailKey, clientDurationSec } = req.body as DeliverableVideoCompleteInput;
      const result = await campaignService.completeDeliverableVideo(req.params.appId, req.user!.id, { publicId, key, uploadId, thumbnailKey }, clientDurationSec);
      success(res, result, 'Video attached', 201);
    } catch (err) {
      next(err);
    }
  }

  // publicId is folder-qualified (e.g. "campaigns/deliverables/deliverable_xxx")
  // — it contains a literal "/", so it travels as a query param rather than a
  // path segment (an Express path param would only capture up to the first "/").
  async removeDeliverableVideo(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const publicId = req.query.publicId as string;
      if (!publicId) throw new AppError(getDict().campaign.publicIdRequired, HttpStatus.BAD_REQUEST);
      const result = await campaignService.removeDeliverableVideo(req.params.appId, req.user!.id, publicId);
      success(res, result, 'Video removed');
    } catch (err) {
      next(err);
    }
  }

  async renameDeliverableVideo(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { publicId, label } = req.body as RenameDeliverableVideoInput;
      const result = await campaignService.renameDeliverableVideo(req.params.appId, req.user!.id, publicId, label);
      success(res, result, 'Video renamed');
    } catch (err) {
      next(err);
    }
  }

  async uploadDeliverableFile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) throw new AppError(getDict().campaign.noFileProvided, HttpStatus.BAD_REQUEST);
      // Must listen on res (not req) for 'close': by this point multer has
      // already fully consumed the request body, so req's readable stream
      // closes on its own almost immediately regardless of the socket —
      // listening there fires a false positive on every single upload. res
      // stays tied to the actual outgoing connection, so its 'close' only
      // fires early (before writableEnded) on a genuine client disconnect.
      let clientDisconnected = false;
      res.on('close', () => { if (!res.writableEnded) clientDisconnected = true; });
      const result = await campaignService.uploadDeliverableFile(
        req.params.appId, req.user!.id, req.file, () => clientDisconnected,
      );
      success(res, result, 'File uploaded', 201);
    } catch (err) {
      next(err);
    }
  }

  // fileId is our own generated id (not a Cloudinary publicId), but travels as
  // a query param for the same reason removeDeliverableVideo's publicId does —
  // consistency with that endpoint's shape rather than a technical necessity here.
  async removeDeliverableFile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const fileId = req.query.fileId as string;
      if (!fileId) throw new AppError(getDict().campaign.fileIdRequired, HttpStatus.BAD_REQUEST);
      const result = await campaignService.removeDeliverableFile(req.params.appId, req.user!.id, fileId);
      success(res, result, 'File removed');
    } catch (err) {
      next(err);
    }
  }

  async payForApplication(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { method } = req.body as { method?: string };
      const result = await campaignService.payForApplication(req.params.appId, req.user!.id, method);
      res.json({ success: true, data: result });
    } catch (e) { next(e); }
  }

  async getPaymentBreakdown(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await campaignService.getApplicationPaymentBreakdown(req.params.appId, req.user!.id);
      success(res, result, 'Payment breakdown');
    } catch (err) {
      next(err);
    }
  }

  async initiateKhaltiPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const platform = req.query.platform === 'web' ? 'web' : undefined;
      const result = await campaignService.initiateKhaltiPayment(req.params.appId, req.user!.id, platform);
      success(res, result, 'Khalti payment initiated');
    } catch (err) {
      next(err);
    }
  }

  // Public — Khalti redirects the user's browser here directly after payment,
  // with no Authorization header (same pattern as CreatorController.tiktokCallback).
  // Identity is carried via `purchase_order_id`, which is the application id we
  // passed at initiate time; the pidx query param is then verified against
  // Application.khaltiPidx and re-checked with Khalti's own lookup API before
  // anything is marked paid — see CampaignService.confirmKhaltiPayment.
  async khaltiCallback(req: Request, res: Response): Promise<void> {
    await this.handleKhaltiCallback(req, res, 'mobile');
  }

  // Web variant — initiateKhaltiPayment hands Khalti a `/callback/web`
  // return_url when the web app started the payment.
  async khaltiCallbackWeb(req: Request, res: Response): Promise<void> {
    await this.handleKhaltiCallback(req, res, 'web');
  }

  private async handleKhaltiCallback(req: Request, res: Response, platform: 'web' | 'mobile'): Promise<void> {
    const { pidx, purchase_order_id: appId } = req.query as { pidx?: string; purchase_order_id?: string };
    const redirectBase = `${env.APP_SCHEME}://khalti-callback`;
    const redirect = (result: { success: boolean; error?: string; campaignId?: string }) => {
      if (platform === 'web') {
        res.redirect(webPaymentResultUrl(result.success ? 'success' : 'failed', result.campaignId, result.error));
        return;
      }
      const qs = new URLSearchParams({ success: String(result.success) });
      if (result.error) qs.set('error', result.error);
      sendAppRedirect(res, `${redirectBase}?${qs.toString()}`);
    };

    logger.info({ event: LogEvent.PAYMENT_KHALTI_CALLBACK_RECEIVED, appId, hasPidx: !!pidx, platform }, 'Khalti callback hit');

    if (!pidx || !appId) {
      redirect({ success: false, error: 'missing_payment_reference' });
      return;
    }
    try {
      const { campaignId } = await campaignService.confirmKhaltiPayment(appId, pidx);
      redirect({ success: true, campaignId });
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'Could not confirm the Khalti payment';
      logger.warn({ appId, err }, 'Khalti callback: confirmation failed');
      redirect({ success: false, error: message });
    }
  }

  async initiateEsewaPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const platform = req.query.platform === 'web' ? 'web' : undefined;
      const result = await campaignService.initiateEsewaPayment(req.params.appId, req.user!.id, platform);
      success(res, result, 'eSewa payment initiated');
    } catch (err) {
      next(err);
    }
  }

  // Public — this is the page the mobile WebBrowser session actually opens: an
  // auto-submitting HTML form that POSTs straight to eSewa's hosted checkout
  // (eSewa's ePay v2 flow has no "give me a hosted URL" API the way Khalti does).
  // Errors here render as a plain HTML message rather than going through the
  // JSON error handler — the user is looking at a browser tab, not an API call.
  async esewaCheckoutPage(req: Request, res: Response): Promise<void> {
    // Override Helmet's default production CSP for this response — the
    // auto-submitting form needs an inline script and a cross-origin POST to
    // eSewa, both of which the default policy blocks (leaving a blank page).
    res.setHeader('Content-Security-Policy', esewaCheckoutCsp());
    try {
      const platform = req.query.platform === 'web' ? 'web' : undefined;
      const fields = await campaignService.getEsewaCheckoutForm(req.params.appId, platform);
      logger.info(
        {
          appId:            req.params.appId,
          esewaFormAction:  env.ESEWA_BASE_URL,
          total_amount:     fields.total_amount,
          transaction_uuid: fields.transaction_uuid,
          product_code:     fields.product_code,
          success_url:      fields.success_url,
          failure_url:      fields.failure_url,
        },
        'eSewa checkout page rendered — auto-submitting form to eSewa',
      );
      res.type('html').send(buildEsewaCheckoutHtml(fields));
    } catch (err) {
      logger.warn({ appId: req.params.appId, err }, 'eSewa checkout page could not render');
      const message = err instanceof AppError ? err.message : 'Could not start the eSewa payment. Please try again.';
      res.status(err instanceof AppError ? err.statusCode : 500).type('html').send(
        `<!doctype html><html><head><meta charset="utf-8" /><title>Payment error</title></head><body style="font-family:sans-serif;text-align:center;padding:48px 24px;color:#374151;"><p>${message}</p></body></html>`
      );
    }
  }

  // Public — eSewa redirects the user's browser here directly after payment,
  // with no Authorization header (same pattern as khaltiCallback above). The
  // appId travels in the URL path (not the query string) since eSewa appends
  // its own `data` query param to whatever success_url we gave it. Split into
  // mobile (native deep link) / web (a real page on the web app) variants —
  // buildEsewaSignedFields picks which success_url/failure_url eSewa gets
  // based on the `platform` the checkout page was opened with.
  async esewaSuccessCallback(req: Request, res: Response): Promise<void> {
    await this.handleEsewaSuccess(req, res, 'mobile');
  }

  async esewaSuccessCallbackWeb(req: Request, res: Response): Promise<void> {
    await this.handleEsewaSuccess(req, res, 'web');
  }

  private async handleEsewaSuccess(req: Request, res: Response, platform: 'web' | 'mobile'): Promise<void> {
    const { appId } = req.params;
    const { data } = req.query as { data?: string };

    logger.info({ appId, hasData: !!data, platform }, 'eSewa success callback hit');

    if (!data) {
      this.redirectEsewaResult(res, platform, { success: false, error: 'missing_payment_reference' });
      return;
    }
    try {
      const { campaignId } = await campaignService.confirmEsewaPayment(appId, data);
      this.redirectEsewaResult(res, platform, { success: true, campaignId });
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'Could not confirm the eSewa payment';
      logger.warn({ appId, err }, 'eSewa success callback: confirmation failed');
      this.redirectEsewaResult(res, platform, { success: false, error: message });
    }
  }

  // Public — eSewa's failure redirect. The payment didn't complete, so there's
  // nothing to finalize — decode eSewa's `data` payload (when present) into the
  // logs for diagnosis, then bounce straight back to the app/web, which shows a
  // generic "eSewa is having issues" toast (the raw reason isn't user-facing).
  async esewaFailureCallback(req: Request, res: Response): Promise<void> {
    this.logEsewaFailure(req);
    this.redirectEsewaResult(res, 'mobile', { success: false, error: 'payment_failed' });
  }

  async esewaFailureCallbackWeb(req: Request, res: Response): Promise<void> {
    this.logEsewaFailure(req);
    this.redirectEsewaResult(res, 'web', { success: false, error: 'payment_failed' });
  }

  private logEsewaFailure(req: Request): void {
    const { appId } = req.params;
    const { data } = req.query as { data?: string };
    if (data) {
      try {
        const decoded = decodeEsewaResponse(data);
        logger.warn({ appId, esewa: decoded }, 'eSewa payment failed / not completed');
      } catch (err) {
        logger.warn({ appId, err, rawData: data }, 'eSewa failure callback: could not decode data payload');
      }
    } else {
      logger.warn({ appId, query: req.query }, 'eSewa failure callback with no data payload');
    }
  }

  // Mobile lands back on the app via its custom URL scheme; web lands on the
  // marketplace app's /payment-result page (checkout ran in its own tab), which
  // hands the result back to the tab the business paid from and closes itself
  // — or, if no tab claims it, forwards to the event page with the same
  // `payment` query param.
  private redirectEsewaResult(
    res: Response,
    platform: 'web' | 'mobile',
    result: { success: boolean; error?: string; campaignId?: string },
  ): void {
    if (platform === 'web') {
      res.redirect(webPaymentResultUrl(result.success ? 'success' : 'failed', result.campaignId, result.error));
      return;
    }
    const qs = new URLSearchParams({ success: String(result.success) });
    if (result.error) qs.set('error', result.error);
    sendAppRedirect(res, `${env.APP_SCHEME}://esewa-callback?${qs.toString()}`);
  }

  async initiateConnectIpsPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const platform = req.query.platform === 'web' ? 'web' : undefined;
      const result = await campaignService.initiateConnectIpsPayment(req.params.appId, req.user!.id, platform);
      success(res, result, result.alreadyPaid ? 'connectIPS payment already completed' : 'connectIPS payment initiated');
    } catch (err) {
      next(err);
    }
  }

  // Public — same role as esewaCheckoutPage: an auto-submitting HTML form that
  // POSTs the signed fields for this TXNID's attempt to connectIPS's login page.
  async connectIpsCheckoutPage(req: Request, res: Response): Promise<void> {
    res.setHeader('Content-Security-Policy', connectIpsCheckoutCsp());
    try {
      const fields = await campaignService.getConnectIpsCheckoutForm(req.params.txnId);
      logger.info(
        { txnId: fields.TXNID, txnAmt: fields.TXNAMT, txnDate: fields.TXNDATE },
        'connectIPS checkout page rendered — auto-submitting form to connectIPS',
      );
      res.type('html').send(buildConnectIpsCheckoutHtml(fields));
    } catch (err) {
      logger.warn({ txnId: req.params.txnId, err }, 'connectIPS checkout page could not render');
      const message = err instanceof AppError ? err.message : 'Could not start the connectIPS payment. Please try again.';
      res.status(err instanceof AppError ? err.statusCode : 500).type('html').send(
        `<!doctype html><html><head><meta charset="utf-8" /><title>Payment error</title></head><body style="font-family:sans-serif;text-align:center;padding:48px 24px;color:#374151;"><p>${message}</p></body></html>`
      );
    }
  }

  // Public — NCHL redirects here (URLs registered with them, not sent per
  // request) appending only `?TXNID=`: the success URL after OTP, the failure
  // URL when the user clicks "Return" / "Return to Creditor Site" (merchant
  // interface §3.5). The latter can follow a completed payment, so BOTH are
  // settled the same way — validatetxn decides, never the redirect itself.
  // GET and POST accepted since the spec only promises the param. The TXNID's
  // prefix says whether to land on the web app or the mobile deep link.
  async connectIpsSuccessCallback(req: Request, res: Response): Promise<void> {
    await this.handleConnectIpsReturn(req, res, 'success');
  }

  async connectIpsFailureCallback(req: Request, res: Response): Promise<void> {
    await this.handleConnectIpsReturn(req, res, 'failure');
  }

  private async handleConnectIpsReturn(req: Request, res: Response, via: 'success' | 'failure'): Promise<void> {
    const raw = (req.query.TXNID ?? req.body?.TXNID) as unknown;
    const txnId = typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
    logger.info({ txnId, via }, 'connectIPS return hit');
    if (!txnId) {
      this.redirectConnectIpsResult(res, 'mobile', { outcome: 'failed', error: 'missing_payment_reference' });
      return;
    }
    const platform = platformFromTxnId(txnId);
    try {
      const result = await campaignService.settleConnectIpsPayment(txnId);
      logger.info({ txnId, via, outcome: result.outcome }, 'connectIPS return settled');
      this.redirectConnectIpsResult(res, platform, {
        outcome: result.outcome,
        campaignId: result.campaignId,
        // A plain "Return" click is a cancellation, not an error worth a reason.
        error: via === 'failure' ? undefined : result.message,
      });
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'Could not confirm the connectIPS payment';
      logger.warn({ txnId, err }, 'connectIPS return could not be settled');
      this.redirectConnectIpsResult(res, platform, { outcome: 'failed', error: message });
    }
  }

  // Same landing spots as redirectEsewaResult, plus a third "pending" state
  // (couldn't verify yet — reconciliation will finish it) so an unknown result
  // is never shown as a failure.
  private redirectConnectIpsResult(
    res: Response,
    platform: 'web' | 'mobile',
    result: { outcome: 'success' | 'failed' | 'pending'; error?: string; campaignId?: string },
  ): void {
    if (platform === 'web') {
      res.redirect(webPaymentResultUrl(result.outcome, result.campaignId, result.outcome === 'failed' ? result.error : undefined));
      return;
    }
    const qs = new URLSearchParams({ success: String(result.outcome === 'success') });
    if (result.outcome === 'pending') qs.set('pending', 'true');
    if (result.error) qs.set('error', result.error);
    sendAppRedirect(res, `${env.APP_SCHEME}://connectips-callback?${qs.toString()}`);
  }

  async getApplicationActivity(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await campaignService.getApplicationActivity(req.params.appId, req.user!.id);
      success(res, result);
    } catch (err) {
      next(err);
    }
  }

  async startWork(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await campaignService.startWork(req.params.appId, req.user!.id);
      success(res, result, 'Work started');
    } catch (err) {
      next(err);
    }
  }

  async cancelCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await campaignService.cancelCampaign(req.params.id, req.user!.id);
      success(res, result, 'Campaign cancelled');
    } catch (err) {
      next(err);
    }
  }

  async submitReview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { rating, comment } = req.body as SubmitReviewInput;
      const result = await analyticsService.submitReview(req.params.appId, req.user!.id, rating, comment);
      success(res, result, 'Review submitted', 201);
    } catch (err) {
      next(err);
    }
  }

  // Lets the client show "Leave a review" vs. the already-submitted review
  // without a blind POST-then-409 — returns null rather than 404 when the
  // caller hasn't reviewed yet, since "not reviewed" is a normal state here.
  async getMyReview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const review = await analyticsService.getMyReview(req.params.appId, req.user!.id);
      success(res, review, 'Review fetched');
    } catch (err) {
      next(err);
    }
  }

  // The review the other party left for the caller on this application — null
  // when they haven't rated yet. Feeds the "review received" card on the
  // activity timeline (and the review_received bell notification lands here).
  async getReviewReceived(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const review = await analyticsService.getReviewReceivedForApp(req.params.appId, req.user!.id);
      success(res, review, 'Review fetched');
    } catch (err) {
      next(err);
    }
  }

  async listEventQuestions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const questions = await campaignService.listEventQuestions(req.params.id, req.user!.id);
      success(res, questions, 'Questions fetched');
    } catch (err) {
      next(err);
    }
  }

  async getInvitation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const invitation = await campaignService.getInvitation(req.params.id, req.user!.id);
      success(res, { invitation }, 'Invitation ready');
    } catch (err) {
      next(err);
    }
  }

  async askEventQuestion(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { question } = req.body as AskEventQuestionInput;
      const created = await campaignService.askEventQuestion(req.params.id, req.user!.id, question);
      success(res, created, 'Question posted', 201);
    } catch (err) {
      next(err);
    }
  }

  async answerEventQuestion(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { answer } = req.body as AnswerEventQuestionInput;
      const updated = await campaignService.answerEventQuestion(
        req.params.id,
        req.params.questionId,
        req.user!.id,
        answer,
      );
      success(res, updated, 'Answer saved');
    } catch (err) {
      next(err);
    }
  }
}
