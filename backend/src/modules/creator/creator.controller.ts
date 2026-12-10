import { Request, Response, NextFunction } from 'express';
import { CreatorService } from './creator.service';
import { AuthService } from '../auth/auth.service';
import { analyticsService } from '../analytics/analytics.service';
import { success } from '../../utils/response';
import { uploadImage as uploadToCloudinary } from '../../utils/cloudinary';
import { AppError } from '../../middleware/error';
import { getDict } from '../../i18n';
import { env, frontendBaseUrl } from '../../config/env';
import { peekOAuthStatePlatform, peekOAuthStatePurpose } from '../../utils/jwt';

import { HttpStatus } from '../../constants/httpStatus';
import type { PublicCreatorSearchQuery } from './creator.schema';

const creatorService = new CreatorService();
const authService = new AuthService();

export class CreatorController {
  async listCreators(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(String(req.query.page ?? '1'), 10);
      const limit = parseInt(String(req.query.limit ?? '10'), 10);
      const search = req.query.search as string | undefined;
      const location = req.query.location as string | undefined;
      const categoriesRaw = req.query.categories as string | undefined;
      const platformsRaw = req.query.platforms as string | undefined;
      const categories = categoriesRaw ? categoriesRaw.split(',').filter(Boolean) : undefined;
      const platforms = platformsRaw ? platformsRaw.split(',').filter(Boolean) : undefined;
      const priceMin = req.query.priceMin ? parseFloat(String(req.query.priceMin)) : undefined;
      const priceMax = req.query.priceMax ? parseFloat(String(req.query.priceMax)) : undefined;
      const sortRaw = req.query.sort as string | undefined;
      const sort = sortRaw === 'oldest' || sortRaw === 'followers' ? sortRaw : 'newest';
      const result = await creatorService.listCreators({ page, limit, search, categories, location, platforms, priceMin, priceMax, sort, lang: req.language, viewerUserId: req.user?.id });
      success(res, result, getDict().creator.creatorsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async getRecommendedCreators(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const category = req.query.category as string | undefined;
      if (!category) throw new AppError(getDict().creator.categoryRequired, HttpStatus.BAD_REQUEST);
      const lat = req.query.lat ? parseFloat(String(req.query.lat)) : undefined;
      const lng = req.query.lng ? parseFloat(String(req.query.lng)) : undefined;
      const budgetMin = req.query.budgetMin ? parseFloat(String(req.query.budgetMin)) : undefined;
      const budgetMax = req.query.budgetMax ? parseFloat(String(req.query.budgetMax)) : undefined;
      const platforms = req.query.platforms ? String(req.query.platforms).split(',').filter(Boolean) : undefined;
      const minFollowers = req.query.minFollowers ? parseInt(String(req.query.minFollowers), 10) : undefined;
      const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : undefined;
      const creators = await creatorService.getRecommendedForCampaign({ category, lat, lng, budgetMin, budgetMax, platforms, minFollowers, limit, lang: req.language, viewerUserId: req.user?.id });
      success(res, creators, getDict().creator.recommendedCreatorsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async getCreatorPublicProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.getCreatorPublicProfile(req.params.id, req.language, req.user?.id);
      success(res, profile, getDict().creator.creatorProfileRetrieved);
    } catch (err) {
      next(err);
    }
  }

  // ── Public marketplace (unauthenticated — mounted under /api/public) ────────
  // Same shape as listCreators. No viewer, no analytics.
  async listPublicCreators(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(String(req.query.page ?? '1'), 10);
      const limit = parseInt(String(req.query.limit ?? '12'), 10);
      const search = req.query.search as string | undefined;
      const location = req.query.location as string | undefined;
      const categoriesRaw = req.query.categories as string | undefined;
      const platformsRaw = req.query.platforms as string | undefined;
      const categories = categoriesRaw ? categoriesRaw.split(',').filter(Boolean) : undefined;
      const platforms = platformsRaw ? platformsRaw.split(',').filter(Boolean) : undefined;
      const priceMin = req.query.priceMin ? parseFloat(String(req.query.priceMin)) : undefined;
      const priceMax = req.query.priceMax ? parseFloat(String(req.query.priceMax)) : undefined;
      const sortRaw = req.query.sort as string | undefined;
      const sort = sortRaw === 'oldest' || sortRaw === 'followers' ? sortRaw : 'newest';
      // Landing "Verified Profiles" slider: verified creators with a real
      // photo, and only those who left their profile public (their face is
      // shown on the marketing page).
      const verified = req.query.verified === 'true';
      // `avatarFirst=true` is sent by both mobile guest screens (same request
      // shape in shipped builds), told apart by page size: the guest home
      // "Discover creators" rail asks for ≤10 with no search, the guest
      // Discover tab pages 20 at a time.
      //  - home rail: only creators with a profile photo (social/portfolio
      //    no longer required), a fresh random pick on every request;
      //  - Discover tab: every public creator, those with a photo first.
      const guestAvatarFirst = req.query.avatarFirst === 'true';
      const guestHomeRail = guestAvatarFirst && limit <= 10 && !search;
      const hasAvatar = req.query.hasAvatar === 'true' || guestHomeRail;
      const result = await creatorService.listCreators({
        page, limit, search, categories, location, platforms, priceMin, priceMax,
        sort: guestHomeRail ? 'random' : sort,
        fullyVerified: verified || undefined, hasAvatar: hasAvatar || undefined,
        // `publicOnly=true` — mobile guest browsing: only creators who opted
        // into a public profile. Opt-in so the web listing is unchanged.
        publicOnly: verified || req.query.publicOnly === 'true' || undefined,
        // `completeFirst=true` — only creators who completed most of their
        // profile (2+ of photo / social / portfolio), fully complete first.
        completeFirst: req.query.completeFirst === 'true' || undefined,
        avatarFirst: (guestAvatarFirst && !guestHomeRail) || undefined,
        lang: req.language,
        viewerUserId: req.user?.id,
      });
      success(res, result, getDict().creator.creatorsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  // Anonymous natural-language search from the landing hero. Query already
  // validated/coerced by publicCreatorSearchQuerySchema on the route.
  async searchPublicCreators(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { q, page, limit, location, platform, category, minFollowers, sort } =
        req.query as unknown as PublicCreatorSearchQuery;
      const result = await creatorService.searchPublicCreators({
        q, page, limit, location, platform, category, minFollowers, sort, lang: req.language,
      });
      success(res, result, getDict().creator.creatorsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async getPopularSearches(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const searches = await creatorService.getPopularSearches();
      success(res, { searches }, getDict().creator.creatorsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  // Public creator profile by username-or-id. 404s when the handle doesn't
  // resolve; the service still applies the showPublicProfile gate.
  async getPublicCreatorByHandle(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = await creatorService.resolveHandleToId(req.params.handle);
      if (!id) throw new AppError(getDict().creator.creatorNotFound, HttpStatus.NOT_FOUND);
      const profile = await creatorService.getCreatorPublicProfile(id, req.language, req.user?.id);
      success(res, profile, getDict().creator.creatorProfileRetrieved);
    } catch (err) {
      next(err);
    }
  }

  // Creator browsing OTHER creators (not businesses) — mirrors listCreators/
  // getCreatorPublicProfile above but excludes the viewer's own profile, since
  // unlike the business use case, a creator's own profile can otherwise appear
  // in their own results.
  async listPeerCreators(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(String(req.query.page ?? '1'), 10);
      const limit = parseInt(String(req.query.limit ?? '10'), 10);
      const search = req.query.search as string | undefined;
      const location = req.query.location as string | undefined;
      const categoriesRaw = req.query.categories as string | undefined;
      const platformsRaw = req.query.platforms as string | undefined;
      const categories = categoriesRaw ? categoriesRaw.split(',').filter(Boolean) : undefined;
      const platforms = platformsRaw ? platformsRaw.split(',').filter(Boolean) : undefined;
      const priceMin = req.query.priceMin ? parseFloat(String(req.query.priceMin)) : undefined;
      const priceMax = req.query.priceMax ? parseFloat(String(req.query.priceMax)) : undefined;
      const viewer = await creatorService.findByUserId(req.user!.id);
      const result = await creatorService.listCreators({
        page, limit, search, categories, location, platforms, priceMin, priceMax,
        excludeId: viewer?.id, lang: req.language, viewerUserId: req.user!.id,
      });
      success(res, result, getDict().creator.creatorsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async getPeerCreatorProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // viewerUserId is passed only so the service can detect "viewing your own
      // profile" and bypass the showPublicProfile gate — it won't trigger the
      // business-side profile-view analytics counter since that branch looks up
      // a business record for this id, which a creator's userId never matches.
      const profile = await creatorService.getCreatorPublicProfile(req.params.id, req.language, req.user!.id);
      success(res, profile, getDict().creator.creatorProfileRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async getCreatorFilterOptions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const options = await creatorService.getFilterOptions();
      success(res, options, getDict().creator.filterOptionsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async checkUsernameAvailability(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const username = req.query.username as string | undefined;
      if (!username) throw new AppError(getDict().creator.usernameQueryRequired, HttpStatus.BAD_REQUEST);
      const result = await creatorService.isUsernameAvailable(username);
      success(res, result, getDict().creator.usernameAvailabilityChecked);
    } catch (err) {
      next(err);
    }
  }

  async getProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.getProfile(req.user!.id);
      success(res, profile, getDict().creator.profileRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async updateProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.updateProfile(req.user!.id, req.body);
      success(res, profile, getDict().creator.profileUpdated);
    } catch (err) {
      next(err);
    }
  }

  async generateBio(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bio = await creatorService.generateBio(req.user!.id);
      success(res, { bio }, getDict().creator.bioGenerated);
    } catch (err) {
      next(err);
    }
  }

  async addPortfolioLink(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.addPortfolioLink(req.user!.id, req.body);
      success(res, profile, getDict().creator.portfolioLinkAdded, 201);
    } catch (err) {
      next(err);
    }
  }

  async removePortfolioLink(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.removePortfolioLink(req.user!.id, req.params.id);
      success(res, profile, getDict().creator.portfolioLinkRemoved);
    } catch (err) {
      next(err);
    }
  }

  async updateSocialLinks(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.updateSocialLinks(req.user!.id, req.body);
      success(res, profile, getDict().creator.socialLinksUpdated);
    } catch (err) {
      next(err);
    }
  }

  async getSocialAccounts(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const accounts = await creatorService.getSocialAccounts(req.user!.id);
      success(res, accounts, getDict().creator.socialAccountsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async addSocialAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const account = await creatorService.addSocialAccount(req.user!.id, req.body);
      success(res, account, getDict().creator.socialAccountAdded, 201);
    } catch (err) {
      next(err);
    }
  }

  async updateSocialAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const account = await creatorService.updateSocialAccount(req.user!.id, req.params.id, req.body);
      success(res, account, getDict().creator.socialAccountUpdated);
    } catch (err) {
      next(err);
    }
  }

  async deleteSocialAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await creatorService.deleteSocialAccount(req.user!.id, req.params.id);
      success(res, null, getDict().creator.socialAccountRemoved);
    } catch (err) {
      next(err);
    }
  }

  async connectYoutubeAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const account = await creatorService.connectYoutubeAccount(
        req.user!.id, req.body.accessToken, req.body.refreshToken, req.body.expiresIn, req.body.clientPlatform,
      );
      success(res, account, getDict().creator.youtubeAccountConnected, 201);
    } catch (err) {
      next(err);
    }
  }

  async getTiktokAuthorizeUrl(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const clientPlatform = req.query.platform === 'web' ? 'web' : 'mobile';
      const url = await creatorService.getTiktokAuthorizeUrl(req.user!.id, 'CREATOR', clientPlatform);
      success(res, { url }, getDict().creator.tiktokAuthorizeUrlGenerated);
    } catch (err) {
      next(err);
    }
  }

  // Public — TikTok's browser redirect lands here (no auth header), so unlike every
  // other handler in this file, failures are reported back as a 302 instead of a
  // JSON error response — to the app's custom URL scheme for the mobile app, or to
  // the web app's own callback page (opened in a popup, closes itself) for web.
  //
  // TikTok's Developer Portal has exactly one registered redirect URI, so this
  // one route is shared by two unrelated flows: an already-logged-in creator
  // connecting their TikTok profile for stats (the original/default meaning,
  // handled by creatorService below), and TikTok *login* (see auth.service.ts's
  // tiktokLoginCallback) — distinguished by the `purpose` field peeked
  // (unverified — safe, see peekOAuthStatePurpose's doc comment) off the signed
  // `state` before either branch's own signature-checked verify runs.
  async tiktokCallback(req: Request, res: Response): Promise<void> {
    const { code, state, error } = req.query as { code?: string; state?: string; error?: string };
    const purpose = state ? peekOAuthStatePurpose(state) : 'connect';
    const webBase = frontendBaseUrl;
    const isWeb = !!state && peekOAuthStatePlatform(state) === 'web';
    const redirectBase =
      purpose === 'login'
        ? (isWeb ? `${webBase}/oauth/callback/tiktok-login` : `${env.APP_SCHEME}://tiktok-login-callback`)
        : isWeb
          ? `${webBase}/oauth/callback/tiktok`
          : `${env.APP_SCHEME}://tiktok-callback`;

    if (error || !code || !state) {
      res.redirect(`${redirectBase}?success=false&error=${encodeURIComponent(error ?? 'missing_code')}`);
      return;
    }
    try {
      if (purpose === 'login') {
        const { handoff } = await authService.tiktokLoginCallback(code, state);
        res.redirect(`${redirectBase}?success=true&handoff=${encodeURIComponent(handoff)}`);
      } else {
        await creatorService.handleTiktokCallback(code, state);
        res.redirect(`${redirectBase}?success=true`);
      }
    } catch (err) {
      const message = err instanceof AppError ? err.message : getDict().creator.couldNotConnectTiktokAccount;
      res.redirect(`${redirectBase}?success=false&error=${encodeURIComponent(message)}`);
    }
  }

  async getInstagramLoginAuthorizeUrl(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const url = await creatorService.getInstagramLoginAuthorizeUrl(req.user!.id);
      success(res, { url }, getDict().creator.instagramAuthorizeUrlGenerated);
    } catch (err) {
      next(err);
    }
  }

  // Public — Instagram's browser redirect lands here (no auth header), so like
  // tiktokCallback above, failures are reported back as a 302 to the app's custom
  // URL scheme instead of a JSON error response.
  async instagramLoginCallback(req: Request, res: Response): Promise<void> {
    const { code, state, error } = req.query as { code?: string; state?: string; error?: string };
    const redirectBase = `${env.APP_SCHEME}://instagram-login-callback`;

    if (error || !code || !state) {
      res.redirect(`${redirectBase}?success=false&error=${encodeURIComponent(error ?? 'missing_code')}`);
      return;
    }
    try {
      await creatorService.handleInstagramLoginCallback(code, state);
      res.redirect(`${redirectBase}?success=true`);
    } catch (err) {
      const message = err instanceof AppError ? err.message : getDict().creator.couldNotConnectInstagramAccount;
      res.redirect(`${redirectBase}?success=false&error=${encodeURIComponent(message)}`);
    }
  }

  async getFacebookPages(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const pages = await creatorService.listFacebookPages(req.body.accessToken);
      success(res, pages, getDict().creator.facebookPagesRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async connectFacebookPage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const account = await creatorService.connectFacebookPage(req.user!.id, req.body.accessToken, req.body.pageId);
      success(res, account, getDict().creator.facebookPageConnected, 201);
    } catch (err) {
      next(err);
    }
  }

  async connectInstagramAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const account = await creatorService.connectInstagramAccount(req.user!.id, req.body.accessToken, req.body.pageId);
      success(res, account, getDict().creator.instagramAccountConnected, 201);
    } catch (err) {
      next(err);
    }
  }

  async getEarnings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const summary = await creatorService.getEarningsSummary(req.user!.id);
      success(res, summary, getDict().creator.earningsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async updatePaymentMethods(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.updatePaymentMethods(req.user!.id, req.body);
      success(res, { paymentMethods: profile.paymentMethods }, getDict().creator.paymentMethodsUpdated);
    } catch (err) {
      next(err);
    }
  }

  async updateCampaignPrefs(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.updateCampaignPrefs(req.user!.id, req.body);
      success(res, {
        categories:    profile.categories,
        prefPlatforms: profile.prefPlatforms,
        prefLocations: profile.prefLocations,
        prefBudgetMin: profile.prefBudgetMin,
        prefBudgetMax: profile.prefBudgetMax,
      }, getDict().creator.campaignPreferencesUpdated);
    } catch (err) {
      next(err);
    }
  }

  async uploadAvatar(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) throw new AppError(getDict().creator.noImageFileProvided, HttpStatus.BAD_REQUEST);
      const avatarUrl = await uploadToCloudinary(
        req.file.buffer,
        'creators/avatars',
        `creator_${req.user!.id}`,
      );
      const profile = await creatorService.updateProfile(req.user!.id, { avatarUrl });
      success(res, { avatarUrl: profile.avatarUrl }, getDict().creator.avatarUpdated);
    } catch (err) {
      next(err);
    }
  }

  async uploadCoverImage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) throw new AppError(getDict().creator.noImageFileProvided, HttpStatus.BAD_REQUEST);
      const coverImageUrl = await uploadToCloudinary(
        req.file.buffer,
        'creators/covers',
        `creator_cover_${req.user!.id}`,
      );
      const profile = await creatorService.updateProfile(req.user!.id, { coverImageUrl });
      success(res, { coverImageUrl: profile.coverImageUrl }, getDict().creator.coverImageUpdated);
    } catch (err) {
      next(err);
    }
  }

  async uploadCitizenship(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) throw new AppError(getDict().creator.noImageFileProvided, HttpStatus.BAD_REQUEST);
      const docUrl = await uploadToCloudinary(
        req.file.buffer,
        'creators/citizenship',
        `citizenship_${req.user!.id}`,
        [],
      );
      const profile = await creatorService.uploadCitizenship(req.user!.id, docUrl);
      success(res, { docUrl: profile.citizenshipDocUrl, citizenshipStatus: profile.citizenshipStatus }, getDict().creator.citizenshipDocumentUploaded);
    } catch (err) {
      next(err);
    }
  }

  async uploadCompanyRegDoc(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // Guard first: rejecting after the upload would orphan a Cloudinary file.
      await creatorService.assertCanUploadCompanyRegDoc(req.user!.id);
      if (!req.file) throw new AppError(getDict().creator.noImageFileProvided, HttpStatus.BAD_REQUEST);
      const docUrl = await uploadToCloudinary(
        req.file.buffer,
        'creators/company-registration',
        `company_reg_${req.user!.id}`,
        [],
      );
      const profile = await creatorService.uploadCompanyRegDoc(req.user!.id, docUrl);
      success(res, { docUrl: profile.companyRegDocUrl, companyRegDocStatus: profile.companyRegDocStatus }, getDict().creator.companyRegistrationDocumentUploaded);
    } catch (err) {
      next(err);
    }
  }

  async uploadPan(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) throw new AppError(getDict().creator.noImageFileProvided, HttpStatus.BAD_REQUEST);
      const docUrl = await uploadToCloudinary(
        req.file.buffer,
        'creators/pan',
        `pan_${req.user!.id}`,
        [],
      );
      const profile = await creatorService.uploadPan(req.user!.id, docUrl);
      success(res, { docUrl: profile.panDocUrl, panDocStatus: profile.panDocStatus }, getDict().creator.panDocumentUploaded);
    } catch (err) {
      next(err);
    }
  }

  async getMyAnalytics(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await analyticsService.getCreatorAnalytics(req.user!.id, req.query['range']);
      success(res, result, getDict().creator.analyticsRetrieved);
    } catch (err) {
      next(err);
    }
  }

  async updateAvailabilityStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await creatorService.updateAvailabilityStatus(req.user!.id, req.body);
      success(res, { availabilityStatus: profile.availabilityStatus }, getDict().creator.availabilityUpdated);
    } catch (err) { next(err); }
  }

  async getAvailabilitySchedule(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const schedule = await creatorService.getAvailabilitySchedule(req.user!.id);
      success(res, schedule, getDict().creator.availabilityScheduleRetrieved);
    } catch (err) { next(err); }
  }

  async updateAvailabilitySchedule(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const schedule = await creatorService.updateAvailabilitySchedule(req.user!.id, req.body);
      success(res, schedule, getDict().creator.availabilityScheduleUpdated);
    } catch (err) { next(err); }
  }

  async listInvitations(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const invitations = await creatorService.listInvitations(req.user!.id);
      success(res, invitations, getDict().creator.invitationsRetrieved);
    } catch (err) { next(err); }
  }

  async respondToInvitation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const invitation = await creatorService.respondToInvitation(req.user!.id, req.params.id, req.body);
      success(res, invitation, getDict().creator.invitationResponseRecorded);
    } catch (err) { next(err); }
  }
}
