import crypto from 'crypto';
import { suspensionActive } from '../moderation/suspension';
import { AuthProvider, Prisma, Role } from '@prisma/client';
import { AppError, AuthErrorCode } from '../../middleware/error';
import { getDict } from '../../i18n';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { LogEvent } from '../../config/observability';
import { hashPassword, comparePassword } from '../../utils/hash';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  signPasswordResetToken,
  verifyPasswordResetToken,
  signAppleLinkToken,
  verifyAppleLinkToken,
  signBiometricChallenge,
  verifyAndConsumeBiometricChallenge,
  signOAuthState,
  verifyOAuthState,
  signTiktokPendingToken,
  verifyTiktokPendingToken,
  mintLoginHandoff,
  redeemLoginHandoff,
} from '../../utils/jwt';
import { verifyAppleIdentityToken, exchangeAppleAuthCode, revokeAppleToken, verifyAppleNotification } from '../../utils/apple';
import { verifyGoogleAccessToken, exchangeGoogleCode } from '../../utils/google';
import { synthesizePlaceholderEmail } from '../../utils/placeholderEmail';
import { sendPasswordResetOtpEmail, sendOtpEmail, sendWelcomeEmail } from '../../utils/email';
import { isSmsConfigured, sendOtpSms, sendPasswordResetOtpSms } from '../../utils/sms';
import { AuthRepository } from './auth.repository';
import { AdminRepository } from '../admin/admin.repository';
import { ReferralService } from '../referral/referral.service';
import { BusinessReferralService } from '../business-referral/business-referral.service';
import { notificationService } from '../notifications/notification.service';
import { logActivity } from '../logging/activity.service';
import { logAudit } from '../logging/audit.service';
import { ActivityAction, AuditAction } from '../logging/logging.constants';
import { toUserDto } from './auth.dto';
import { isRefreshTokenDenied } from '../../utils/tokenDenylist';
import { moderateDisplayName, logModerationRejection } from '../../moderation';
import { HttpStatus } from '../../constants/httpStatus';
import type {
  RegisterInput,
  LoginInput,
  RefreshTokenInput,
  ForgotPasswordInput,
  ResetPasswordInput,
  ChangePasswordInput,
  VerifyOtpInput,
  ResendOtpInput,
  VerifyResetOtpInput,
  RequestPhoneOtpInput,
  VerifyPhoneOtpInput,
  RequestEmailOtpInput,
  VerifyEmailOtpInput,
  GoogleAuthInput,
  FacebookAuthInput,
  AppleAuthInput,
  AppleLinkInput,
  UnlinkProviderInput,
  AppleNotificationInput,
  BiometricRegisterInput,
  BiometricVerifyInput,
  TiktokSessionInput,
} from './auth.schema';

type Channel = 'email' | 'phone';

// TikTok login's raw API response shapes (a separate, minimal copy of the ones
// creator.service.ts keeps for the unrelated "connect my TikTok profile"
// feature — login only ever reads open_id/display_name, never stats).
interface TiktokLoginTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface TiktokLoginUserInfoResponse {
  data?: { user?: { open_id?: string; display_name?: string } };
  error?: { code?: string; message?: string };
}

// Fixed dev code for phone-delivered OTPs when no SMS gateway is configured
// (isSmsConfigured() === false) — keeps the signup / forgot-password flows fully
// testable end-to-end. When Sparrow SMS is configured a real random code is
// generated and texted instead.
const PHONE_OTP_CODE = '123456';
const PLACEHOLDER_EMAIL_DOMAIN = 'phone.kolab.internal';
// How old a refresh token gets before refresh() swaps in a new one.
const REFRESH_ROTATE_AFTER_MS = 24 * 60 * 60 * 1000;

function generateOtp(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function normalizePhone(phone: string): string {
  return phone.trim();
}

// Phone-only signups still need a value in the (required) `email` column. This
// placeholder is never sent to, never shown as a real email in the UI, and is
// replaced the moment the user adds & verifies a real one (see requestEmailOtp).
function makePlaceholderEmail(phone: string): string {
  return `${normalizePhone(phone)}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

export class AuthService {
  private repo: AuthRepository;
  private adminRepo: AdminRepository;
  private referralService: ReferralService;
  private businessReferralService: BusinessReferralService;

  constructor() {
    this.repo = new AuthRepository();
    this.adminRepo = new AdminRepository();
    this.referralService = new ReferralService();
    this.businessReferralService = new BusinessReferralService();
  }

  private async assertRegistrationEnabled(role: 'CREATOR' | 'BUSINESS'): Promise<void> {
    const key = role === 'CREATOR' ? 'creator.registrationEnabled' : 'business.registrationEnabled';
    const enabled = await this.adminRepo.getSetting(key);
    if (enabled === false) {
      throw new AppError(
        role === 'CREATOR'
          ? getDict().auth.registrationClosedCreator
          : getDict().auth.registrationClosedBusiness,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  // Issues + persists an account-verification OTP for the given channel. Email
  // always sends. Phone sends via SMS only when a gateway is configured;
  // otherwise it falls back to the fixed dev code and just logs.
  private async issueOtp(userId: string, channel: Channel, destination: string): Promise<void> {
    const smsLive = channel === 'phone' && isSmsConfigured();
    const code = channel === 'email' || smsLive ? generateOtp() : PHONE_OTP_CODE;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await this.repo.saveOtp(userId, code, expiresAt);

    if (channel === 'email') {
      await sendOtpEmail(destination, code);
    } else if (smsLive) {
      await sendOtpSms(destination, code);
    } else if (env.NODE_ENV !== 'production') {
      logger.debug({ phone: destination }, 'Phone OTP issued (SMS stub — not actually sent, see PHONE_OTP_CODE)');
    }
  }

  async register(input: RegisterInput, deviceId?: string) {
    await this.assertRegistrationEnabled(input.role);

    // Moderation runs before any DB work — neither field is required at
    // registration (both are usually collected later during onboarding, see
    // creator.service.ts/business.service.ts updateProfile), but a caller
    // that does send one straight to this endpoint can't bypass the check by
    // going around onboarding.
    const displayNameInput = input.role === 'CREATOR' ? input.fullName : input.businessName;
    if (displayNameInput) {
      const displayNameModeration = moderateDisplayName(displayNameInput);
      if (!displayNameModeration.allowed) {
        logModerationRejection({ field: 'displayName', result: displayNameModeration });
        throw new AppError(getDict().auth.displayNameNotAllowed, HttpStatus.BAD_REQUEST, true, { code: 'DISPLAY_NAME_NOT_ALLOWED' });
      }
    }

    const channel: Channel = input.email ? 'email' : 'phone';

    if (channel === 'email') {
      const existing = await this.repo.findUserByEmail(input.email!);
      if (existing) throw new AppError(getDict().auth.emailAlreadyExists, HttpStatus.CONFLICT);
    } else {
      const existing = await this.repo.findUserByPhone(normalizePhone(input.phone!));
      if (existing) throw new AppError(getDict().auth.phoneAlreadyExists, HttpStatus.CONFLICT);
    }

    const hashedPassword = await hashPassword(input.password);
    const emailForRecord = channel === 'email' ? input.email! : makePlaceholderEmail(input.phone!);
    const phoneForRecord = channel === 'phone' ? normalizePhone(input.phone!) : undefined;

    let user;
    if (input.role === 'CREATOR') {
      user = await this.repo.createUserWithCreatorProfile({
        email: emailForRecord, phone: phoneForRecord, password: hashedPassword,
        role: Role.CREATOR, fullName: input.fullName,
      });
    } else {
      user = await this.repo.createUserWithBusinessProfile({
        email: emailForRecord, phone: phoneForRecord, password: hashedPassword,
        role: Role.BUSINESS, businessName: input.businessName,
      });
    }

    if (input.referralCode && 'creatorProfile' in user && user.creatorProfile) {
      // Best-effort: an invalid/expired code shouldn't block account creation.
      this.referralService.linkCreatorToReferrer(user.creatorProfile.id, input.referralCode)
        .catch((err) => logger.error({ err, userId: user.id }, 'Referral code linking failed at signup'));
    }
    if (input.referralCode && 'businessProfile' in user && user.businessProfile) {
      this.businessReferralService.linkBusinessToReferrer(user.businessProfile.id, input.referralCode)
        .catch((err) => logger.error({ err, userId: user.id }, 'Business referral code linking failed at signup'));
    }
    if (deviceId) await this.repo.setDeviceId(user.id, deviceId);

    logActivity({ userId: user.id, action: ActivityAction.USER_REGISTERED, metadata: { role: input.role, channel, referralCode: input.referralCode } });

    await this.issueOtp(user.id, channel, channel === 'email' ? emailForRecord : phoneForRecord!);

    const joinedName = input.role === 'CREATOR' ? input.fullName : input.businessName;
    notificationService.createForAdmins({
      type:    input.role === 'CREATOR' ? 'creator_joined' : 'business_joined',
      title:   input.role === 'CREATOR' ? 'New Creator Joined' : 'New Brand Joined',
      // Fall back to the phone number, never the `<phone>@phone.kolab.internal`
      // placeholder that fills the required email column on a phone-only signup.
      body:    `${joinedName ?? phoneForRecord ?? emailForRecord} just signed up as a ${input.role === 'CREATOR' ? 'creator' : 'brand'}.`,
      refId:   user.id,
      refType: 'user',
    }).catch(() => {});

    return channel === 'email' ? { channel, email: emailForRecord } : { channel, phone: phoneForRecord };
  }

  async verifyOtp(input: VerifyOtpInput) {
    const channel: Channel = input.email ? 'email' : 'phone';
    const user = channel === 'email'
      ? await this.repo.findUserByEmail(input.email!)
      : await this.repo.findUserByPhone(normalizePhone(input.phone!));
    if (!user) throw new AppError(channel === 'email' ? getDict().auth.accountNotFoundEmail : getDict().auth.accountNotFoundPhone, HttpStatus.NOT_FOUND);

    const alreadyVerified = channel === 'email' ? user.isEmailVerified : user.isPhoneVerified;
    if (alreadyVerified) throw new AppError(getDict().auth.alreadyVerified, HttpStatus.BAD_REQUEST);

    const otp = await this.repo.findValidOtp(user.id, input.code);
    if (!otp) throw new AppError(getDict().auth.invalidOrExpiredVerificationCode, HttpStatus.BAD_REQUEST);

    const verifiedUser = channel === 'email'
      ? await this.repo.verifyEmail(user.id)
      : await this.repo.verifyPhoneFlag(user.id);
    await this.repo.deleteOtpsByUserId(user.id);

    const tokenPayload = { id: verifiedUser.id, email: verifiedUser.email, role: verifiedUser.role };
    const accessToken  = signAccessToken(tokenPayload);
    const refreshToken = signRefreshToken(tokenPayload);
    await this.repo.createSession(verifiedUser.id, refreshToken);

    const verifiedDisplayName = verifiedUser.creatorProfile?.fullName
      ?? verifiedUser.businessProfile?.businessName
      ?? verifiedUser.email.split('@')[0];

    // Only fire a welcome email when we actually have a real, verified email —
    // a phone-signup account still holds a placeholder at this point.
    if (channel === 'email') {
      sendWelcomeEmail(verifiedUser.email, verifiedDisplayName, verifiedUser.role as 'CREATOR' | 'BUSINESS')
        .catch((err) => logger.error({ err, userId: verifiedUser.id }, 'Welcome email failed'));
    }

    notificationService.createForAdmins({
      type:    'account_verified',
      title:   'Account Verified',
      body:    `${verifiedDisplayName} verified their ${channel === 'email' ? 'email' : 'phone number'}.`,
      refId:   verifiedUser.id,
      refType: 'user',
    }).catch(() => {});

    return { user: toUserDto(verifiedUser), accessToken, refreshToken };
  }

  async resendOtp(input: ResendOtpInput) {
    const channel: Channel = input.email ? 'email' : 'phone';
    const user = channel === 'email'
      ? await this.repo.findUserByEmail(input.email!)
      : await this.repo.findUserByPhone(normalizePhone(input.phone!));
    if (!user) throw new AppError(channel === 'email' ? getDict().auth.accountNotFoundEmail : getDict().auth.accountNotFoundPhone, HttpStatus.NOT_FOUND);

    const alreadyVerified = channel === 'email' ? user.isEmailVerified : user.isPhoneVerified;
    if (alreadyVerified) throw new AppError(getDict().auth.alreadyVerified, HttpStatus.BAD_REQUEST);

    await this.issueOtp(user.id, channel, channel === 'email' ? user.email : normalizePhone(input.phone!));

    return { message: channel === 'email' ? getDict().auth.verificationResentEmail : getDict().auth.verificationResentPhone };
  }

  async login(input: LoginInput, deviceId?: string) {
    const channel: Channel = input.email ? 'email' : 'phone';
    const user = channel === 'email'
      ? await this.repo.findUserByEmail(input.email!)
      : await this.repo.findUserByPhone(normalizePhone(input.phone!));
    if (!user) throw new AppError(channel === 'email' ? getDict().auth.invalidCredentialsEmail : getDict().auth.invalidCredentialsPhone, HttpStatus.UNAUTHORIZED);

    const isValidPassword = await comparePassword(input.password, user.password);
    if (!isValidPassword) {
      const failedCount = await this.repo.incrementFailedLogin(user.id);
      // Off by default (see AdminRepository DEFAULTS) — this only adds a flag
      // to the error response once the threshold is hit; there's no CAPTCHA
      // challenge UI or provider verification wired up yet, so turning it on
      // has no visible effect until that ships.
      const captchaEnabled = await this.adminRepo.getSetting('rateLimit.captcha.enabled');
      const captchaThreshold = Number(await this.adminRepo.getSetting('rateLimit.captcha.failedAttemptThreshold')) || 3;
      const captchaRequired = captchaEnabled === true && failedCount >= captchaThreshold;
      logger.warn({ event: LogEvent.AUTH_LOGIN_FAILED, userId: user.id, channel, failedCount }, 'Login failed');
      throw new AppError(
        channel === 'email' ? getDict().auth.invalidCredentialsEmail : getDict().auth.invalidCredentialsPhone,
        HttpStatus.UNAUTHORIZED,
        true,
        captchaRequired ? { captchaRequired: true } : undefined,
      );
    }
    if (user.failedLoginCount > 0) await this.repo.resetFailedLogin(user.id);

    const isVerified = channel === 'email' ? user.isEmailVerified : user.isPhoneVerified;
    if (!isVerified) {
      // Give the user a way back to verification instead of just dead-ending
      // here — same issueOtp() signup/resendOtp already use. Guarded by
      // hasValidOtp so a repeated login click doesn't re-send an OTP email
      // every time while a still-valid one is already pending.
      if (!(await this.repo.hasValidOtp(user.id))) {
        await this.issueOtp(user.id, channel, channel === 'email' ? user.email : normalizePhone(input.phone!));
      }
      throw new AppError(channel === 'email' ? getDict().auth.verifyBeforeLoginEmail : getDict().auth.verifyBeforeLoginPhone, HttpStatus.FORBIDDEN, true, { code: AuthErrorCode.ACCOUNT_NOT_VERIFIED });
    }

    // Admin-suspended accounts are blocked outright — never silently
    // reactivated. Self-deactivated accounts (suspendedAt null) still
    // auto-reactivate on next login, per deactivateAccount()'s promise.
    let activeUser = user;
    let reactivated = false;
    if (!user.isActive) {
      if (suspensionActive(user)) {
        throw new AppError(getDict().auth.accountSuspended, HttpStatus.FORBIDDEN, true, { code: AuthErrorCode.ACCOUNT_SUSPENDED });
      }
      activeUser = await this.repo.reactivateAccount(user.id);
      reactivated = true;
    }

    const tokenPayload = { id: activeUser.id, email: activeUser.email, role: activeUser.role };
    const accessToken  = signAccessToken(tokenPayload);
    const refreshToken = signRefreshToken(tokenPayload);
    await this.repo.createSession(activeUser.id, refreshToken, deviceId);
    if (deviceId) await this.repo.setDeviceId(activeUser.id, deviceId);

    logActivity({ userId: activeUser.id, action: ActivityAction.USER_LOGIN, metadata: { channel, reactivated, deviceId } });
    logger.info({ event: LogEvent.AUTH_LOGIN, userId: activeUser.id, channel }, 'Login succeeded');

    return { user: toUserDto(activeUser), accessToken, refreshToken, reactivated };
  }

  async completeOnboarding(userId: string) {
    await this.repo.setOnboarded(userId);
    return { message: getDict().auth.onboardingComplete };
  }

  async refresh(input: RefreshTokenInput) {
    let decoded;
    try {
      decoded = verifyRefreshToken(input.refreshToken);
    } catch {
      throw new AppError(getDict().auth.invalidRefreshToken, HttpStatus.UNAUTHORIZED);
    }

    // Fast reject for tokens invalidated by a logout/reset. The sessions-table
    // check below is still the authority — this only short-circuits and adds
    // defence in depth. No-ops when the queue Redis is unavailable.
    if (await isRefreshTokenDenied(input.refreshToken)) {
      throw new AppError(getDict().auth.refreshTokenMismatch, HttpStatus.UNAUTHORIZED);
    }

    const session = await this.repo.findSessionByRefreshToken(input.refreshToken);
    if (!session || session.userId !== decoded.id) {
      throw new AppError(getDict().auth.refreshTokenMismatch, HttpStatus.UNAUTHORIZED);
    }

    const user = await this.repo.findUserById(decoded.id);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.UNAUTHORIZED);
    // A suspension must end sessions already open, not just block new logins.
    if (!user.isActive) {
      throw new AppError(getDict().auth.accountSuspended, HttpStatus.UNAUTHORIZED, true, { code: AuthErrorCode.ACCOUNT_SUSPENDED });
    }

    const tokenPayload = { id: user.id, email: user.email, role: user.role };
    const accessToken  = signAccessToken(tokenPayload);

    // Sliding session (Facebook-style): a session only ends after
    // JWT_REFRESH_EXPIRES_IN of no use, not that long after login.
    //
    // The device sent the token its session already replaced — the rotation
    // response never reached it (dropped connection, app killed mid-request)
    // or a second tab/request raced it. Hand back the current one.
    if (session.refreshToken !== input.refreshToken) {
      return { accessToken, refreshToken: session.refreshToken };
    }

    // Rotate at most once a day — the many 15-minute access-token refreshes in
    // between don't each need a DB write or a new token on the device.
    const issuedAtMs = (decoded.iat ?? 0) * 1000;
    if (Date.now() - issuedAtMs < REFRESH_ROTATE_AFTER_MS) return { accessToken };

    const newRefreshToken = signRefreshToken(tokenPayload);
    if (await this.repo.rotateSession(session.id, input.refreshToken, newRefreshToken)) {
      return { accessToken, refreshToken: newRefreshToken };
    }
    // Lost a race with a concurrent refresh from the same device — use the
    // token that one installed (or fail if the session was logged out meanwhile).
    const current = await this.repo.findSessionById(session.id);
    if (!current) throw new AppError(getDict().auth.refreshTokenMismatch, HttpStatus.UNAUTHORIZED);
    return { accessToken, refreshToken: current.refreshToken };
  }

  // Only tears down the session for the calling device (its own refresh
  // token) so other logged-in devices stay signed in — see deleteAllSessions
  // for the flows (password reset, deactivate, delete) that intentionally
  // sign out everywhere. A logout without a refresh token touches no session:
  // it must never be able to sign the user out of their other devices.
  async logout(userId: string, refreshToken?: string) {
    if (refreshToken) {
      await this.repo.deleteSessionByRefreshToken(userId, refreshToken);
    }
    return { message: getDict().auth.loggedOut };
  }

  // ── Biometric re-login ────────────────────────────────────────────────
  // See BiometricCredential (schema) + utils/jwt signBiometricChallenge for
  // the full challenge/signature design: register (while already logged in)
  // stores a device's public key; challenge hands the device something to
  // sign; verify checks the signature and mints a brand-new normal session,
  // via the exact same token/session issuance as password login. Nothing
  // here ever stores or reuses a bearer token as the "biometric credential."

  async registerBiometric(userId: string, deviceId: string, input: BiometricRegisterInput) {
    // Fail fast on a malformed key at registration time rather than letting a
    // client bug silently persist a credential that can only ever fail
    // verification later with a generic "couldn't verify" error.
    if (!this.isValidEd25519PublicKey(input.publicKey)) {
      throw new AppError(getDict().auth.biometricVerificationFailed, HttpStatus.BAD_REQUEST);
    }

    await this.repo.upsertBiometricCredential({
      userId,
      deviceId,
      publicKey: input.publicKey,
      platform: input.platform,
    });
    logActivity({ userId, action: ActivityAction.BIOMETRIC_ENABLED, metadata: { deviceId, platform: input.platform } });
    return { message: getDict().auth.biometricEnabled };
  }

  async revokeBiometric(userId: string, deviceId: string) {
    await this.repo.revokeBiometricCredential(userId, deviceId);
    logActivity({ userId, action: ActivityAction.BIOMETRIC_DISABLED, metadata: { deviceId } });
    return { message: getDict().auth.biometricDisabled };
  }

  async biometricChallenge(deviceId: string) {
    const credential = await this.repo.findActiveBiometricCredentialByDeviceId(deviceId);
    if (!credential) throw new AppError(getDict().auth.biometricNotAvailable, HttpStatus.NOT_FOUND);

    try {
      const challenge = await signBiometricChallenge({ credentialId: credential.id, deviceId });
      return { challenge };
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'biometric-challenge: failed to issue challenge');
      throw new AppError(getDict().auth.biometricNotAvailable, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  async biometricVerify(input: BiometricVerifyInput) {
    let decoded;
    try {
      decoded = await verifyAndConsumeBiometricChallenge(input.challenge);
    } catch {
      throw new AppError(getDict().auth.biometricChallengeInvalid, HttpStatus.UNAUTHORIZED);
    }

    const credential = await this.repo.findBiometricCredentialById(decoded.credentialId);
    if (!credential || credential.revokedAt || credential.deviceId !== decoded.deviceId) {
      throw new AppError(getDict().auth.biometricNotAvailable, HttpStatus.UNAUTHORIZED);
    }

    if (!this.verifyBiometricSignature(credential.publicKey, input.challenge, input.signature)) {
      throw new AppError(getDict().auth.biometricVerificationFailed, HttpStatus.UNAUTHORIZED);
    }

    const user = await this.repo.findUserById(credential.userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.UNAUTHORIZED);

    // Same isActive/suspendedAt gate as normal login() — a suspended account
    // can't resume via biometrics any more than it can via password, and a
    // self-deactivated one reactivates the same way.
    let activeUser = user;
    let reactivated = false;
    if (!user.isActive) {
      if (suspensionActive(user)) throw new AppError(getDict().auth.accountSuspended, HttpStatus.FORBIDDEN, true, { code: AuthErrorCode.ACCOUNT_SUSPENDED });
      activeUser = await this.repo.reactivateAccount(user.id);
      reactivated = true;
    }

    const tokenPayload = { id: activeUser.id, email: activeUser.email, role: activeUser.role };
    const accessToken  = signAccessToken(tokenPayload);
    const refreshToken = signRefreshToken(tokenPayload);
    await this.repo.createSession(activeUser.id, refreshToken, credential.deviceId);
    await this.repo.setDeviceId(activeUser.id, credential.deviceId);
    await this.repo.touchBiometricCredential(credential.id);

    logActivity({ userId: activeUser.id, action: ActivityAction.USER_LOGIN, metadata: { channel: 'biometric', reactivated, deviceId: credential.deviceId } });
    logger.info({ event: LogEvent.AUTH_LOGIN, userId: activeUser.id, channel: 'biometric' }, 'Login succeeded (biometric)');

    return { user: toUserDto(activeUser), accessToken, refreshToken, reactivated };
  }

  // The stored publicKey is the raw 32-byte Ed25519 key, base64url encoded —
  // wrapped as a JWK here since Node's crypto has no "raw" key import for OKP
  // curves. `null` as the algorithm is correct for Ed25519 (unlike RSA/ECDSA,
  // it isn't parameterized).
  private verifyBiometricSignature(publicKeyB64Url: string, message: string, signatureB64Url: string): boolean {
    try {
      const keyObject = crypto.createPublicKey({
        key: { kty: 'OKP', crv: 'Ed25519', x: publicKeyB64Url },
        format: 'jwk',
      });
      return crypto.verify(null, Buffer.from(message), keyObject, Buffer.from(signatureB64Url, 'base64url'));
    } catch {
      return false;
    }
  }

  // A well-formed Ed25519 public key is exactly 32 raw bytes — catches a
  // truncated/garbled/wrong-curve value at register time.
  private isValidEd25519PublicKey(publicKeyB64Url: string): boolean {
    try {
      if (Buffer.from(publicKeyB64Url, 'base64url').length !== 32) return false;
      crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKeyB64Url }, format: 'jwk' });
      return true;
    } catch {
      return false;
    }
  }

  async deactivateAccount(userId: string) {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);
    await this.repo.deactivateAccount(userId);
    await this.repo.deleteAllSessions(userId);

    notificationService.createForAdmins({
      type:    'account_deactivated',
      title:   'Account Deactivated',
      body:    `${user.email} deactivated their account.`,
      refId:   user.id,
      refType: 'user',
    }).catch(() => {});

    return { message: getDict().auth.accountDeactivated };
  }

  async deleteAccount(userId: string) {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    // Sever the Apple ↔ Kolab link so that Apple ID can't sign back into the
    // deleted account (App Store requirement, spec §26). Best-effort — never
    // blocks the deletion. The AuthAccount row itself goes with the cascade.
    const appleAccount = await this.repo.findUserAuthAccount(userId, AuthProvider.APPLE);
    if (appleAccount?.refreshToken) {
      await revokeAppleToken(appleAccount.refreshToken, 'refresh_token');
    }

    const result = await this.repo.deleteAccount(userId);
    if (!result.deleted) {
      // Under a moderation evidence hold: keep the account and its content.
      // Moderators are told someone under review tried to delete.
      notificationService.createForAdmins({
        type:    'account_deletion_blocked',
        title:   'Account deletion blocked',
        body:    `${user.email} tried to delete their account while under moderation review (${result.hold.openReports} open, ${result.hold.confirmedSerious} confirmed serious report(s)).`,
        refId:   user.id,
        refType: 'user',
      }).catch(() => {});
      throw new AppError(getDict().auth.accountDeletionUnderReview, HttpStatus.CONFLICT, true, { code: 'ACCOUNT_UNDER_REVIEW' });
    }

    notificationService.createForAdmins({
      type:    'account_deleted',
      title:   'Account Deleted',
      body:    `${user.email} permanently deleted their account.`,
    }).catch(() => {});

    return { message: getDict().auth.accountDeleted };
  }

  // ── Forgot password (email or phone — same logic, different delivery) ───────

  async forgotPassword(input: ForgotPasswordInput) {
    const channel: Channel = input.email ? 'email' : 'phone';
    const genericMessage = channel === 'email' ? getDict().auth.forgotPasswordGenericEmail : getDict().auth.forgotPasswordGenericPhone;

    const user = channel === 'email'
      ? await this.repo.findUserByEmail(input.email!)
      : await this.repo.findUserByPhone(normalizePhone(input.phone!));
    if (!user) return { message: genericMessage }; // don't leak whether the identifier exists

    const smsLive = channel === 'phone' && isSmsConfigured();
    const code = channel === 'email' || smsLive ? generateOtp() : PHONE_OTP_CODE;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await this.repo.saveOtp(user.id, code, expiresAt);

    if (channel === 'email') {
      await sendPasswordResetOtpEmail(user.email, code);
    } else if (smsLive) {
      await sendPasswordResetOtpSms(normalizePhone(input.phone!), code);
    } else if (env.NODE_ENV !== 'production') {
      logger.debug({ phone: input.phone }, 'Password reset OTP issued (SMS stub — not actually sent, see PHONE_OTP_CODE)');
    }

    return { message: genericMessage };
  }

  async verifyResetOtp(input: VerifyResetOtpInput) {
    const channel: Channel = input.email ? 'email' : 'phone';
    const user = channel === 'email'
      ? await this.repo.findUserByEmail(input.email!)
      : await this.repo.findUserByPhone(normalizePhone(input.phone!));
    if (!user) throw new AppError(channel === 'email' ? getDict().auth.accountNotFoundEmail : getDict().auth.accountNotFoundPhone, HttpStatus.NOT_FOUND);

    const otp = await this.repo.findValidOtp(user.id, input.code);
    if (!otp) throw new AppError(getDict().auth.invalidOrExpiredCode, HttpStatus.BAD_REQUEST);

    await this.repo.deleteOtpsByUserId(user.id);

    const resetToken = signPasswordResetToken({ id: user.id, email: user.email });
    return { resetToken };
  }

  // ── Add & verify a phone number on an existing account ───────────────────────

  async requestPhoneOtp(userId: string, input: RequestPhoneOtpInput) {
    const phone = normalizePhone(input.phone);
    const existing = await this.repo.findUserByPhone(phone);
    if (existing && existing.id !== userId) {
      throw new AppError(getDict().auth.phoneAlreadyInUse, HttpStatus.CONFLICT);
    }
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    await this.issueOtp(userId, 'phone', phone);
    return { message: getDict().auth.verificationSentPhone };
  }

  async verifyPhoneOtp(userId: string, input: VerifyPhoneOtpInput) {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    const otp = await this.repo.findValidOtp(userId, input.code);
    if (!otp) throw new AppError(getDict().auth.invalidOrExpiredVerificationCode, HttpStatus.BAD_REQUEST);

    await this.repo.deleteOtpsByUserId(userId);
    await this.repo.updateUserPhone(userId, normalizePhone(input.phone));

    logAudit({ userId, action: AuditAction.PHONE_CHANGED, performedBy: userId });

    return { message: getDict().auth.phoneVerifiedSuccess };
  }

  // Live-checks an email against the DB while a phone-signup account is
  // filling it in (onboarding, Settings) — `userId` excludes the caller's own
  // row so re-checking an email they already hold doesn't read as taken.
  async isEmailAvailable(email: string, userId: string) {
    const existing = await this.repo.findUserByEmail(email);
    return { available: !existing || existing.id === userId };
  }

  // ── Add & verify a real email on an existing (phone-signup) account ─────────

  async requestEmailOtp(userId: string, input: RequestEmailOtpInput) {
    const existing = await this.repo.findUserByEmail(input.email);
    if (existing && existing.id !== userId) {
      throw new AppError(getDict().auth.emailAlreadyInUse, HttpStatus.CONFLICT);
    }
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    await this.issueOtp(userId, 'email', input.email);
    return { message: getDict().auth.verificationSentEmail };
  }

  async verifyEmailOtp(userId: string, input: VerifyEmailOtpInput) {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    const otp = await this.repo.findValidOtp(userId, input.code);
    if (!otp) throw new AppError(getDict().auth.invalidOrExpiredVerificationCode, HttpStatus.BAD_REQUEST);

    await this.repo.deleteOtpsByUserId(userId);
    await this.repo.updateUserEmail(userId, input.email);

    logAudit({ userId, action: AuditAction.EMAIL_CHANGED, performedBy: userId });

    return { message: getDict().auth.emailVerifiedSuccess };
  }

  // Records the provider identity for a social sign-in without ever failing the
  // sign-in itself — the pre-existing Google/Facebook flows matched purely on
  // email and never stored the provider id, so this backfills the AuthAccount
  // row lazily as those users sign in again.
  private async recordProviderAccount(userId: string, provider: AuthProvider, providerUserId: string, email?: string | null) {
    try {
      await this.repo.upsertAuthAccount({ userId, provider, providerUserId, email });
    } catch (err) {
      logger.warn({ err, userId, provider }, 'Failed to record provider auth account (non-fatal)');
    }
  }

  async googleAuth(input: GoogleAuthInput) {
    // Mobile-web's redirect flow can't hold a client secret, so it hands us an
    // authorization code instead of an access token — exchange it server-side
    // first. Desktop popup / native flows already send a ready-to-use token.
    const googleAccessToken = input.accessToken ?? await exchangeGoogleCode(input.code!, input.redirectUri!);
    const gUser = await verifyGoogleAccessToken(googleAccessToken);

    const existing = await this.repo.findUserByEmail(gUser.email);

    if (existing) {
      if (!existing.isActive) {
        if (suspensionActive(existing)) {
          throw new AppError(getDict().auth.accountSuspended, HttpStatus.FORBIDDEN, true, { code: AuthErrorCode.ACCOUNT_SUSPENDED });
        }
        await this.repo.reactivateAccount(existing.id);
      }
      const user = await this.repo.findUserById(existing.id);
      await this.recordProviderAccount(user!.id, AuthProvider.GOOGLE, gUser.sub, gUser.email);
      const payload = { id: user!.id, email: user!.email, role: user!.role };
      const accessToken  = signAccessToken(payload);
      const refreshToken = signRefreshToken(payload);
      await this.repo.createSession(user!.id, refreshToken);
      return { needsRole: false as const, user: toUserDto(user!), accessToken, refreshToken, isNewUser: false };
    }

    if (!input.role) {
      return {
        needsRole: true as const,
        email: gUser.email,
        name: gUser.name ?? gUser.email.split('@')[0],
        // An authorization code is single-use — the client can't resend it
        // with the chosen role (Google answers invalid_grant). Hand back the
        // access token we just exchanged it for so the role-completion call
        // goes through the accessToken path instead, same as the desktop
        // popup flow, which already holds this token client-side.
        ...(input.code ? { googleAccessToken } : {}),
      };
    }

    await this.assertRegistrationEnabled(input.role);

    const hashedPassword = await hashPassword(crypto.randomBytes(32).toString('hex'));

    let createdUser;
    if (input.role === 'CREATOR') {
      createdUser = await this.repo.createUserWithCreatorProfile({
        email: gUser.email, password: hashedPassword, role: Role.CREATOR, fullName: gUser.name,
      });
    } else {
      createdUser = await this.repo.createUserWithBusinessProfile({
        email: gUser.email, password: hashedPassword, role: Role.BUSINESS, businessName: gUser.name,
      });
    }

    // Google has already verified the email — mark it verified without OTP
    const verifiedUser = await this.repo.verifyEmail(createdUser.id);
    await this.repo.setHasPassword(verifiedUser.id, false);
    await this.recordProviderAccount(verifiedUser.id, AuthProvider.GOOGLE, gUser.sub, gUser.email);

    const payload = { id: verifiedUser.id, email: verifiedUser.email, role: verifiedUser.role };
    const accessToken  = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);
    await this.repo.createSession(verifiedUser.id, refreshToken);

    return { needsRole: false as const, user: toUserDto(verifiedUser), accessToken, refreshToken, isNewUser: true };
  }

  async facebookAuth(input: FacebookAuthInput) {
    const fbRes = await fetch(
      `https://graph.facebook.com/me?fields=id,name,email&access_token=${input.accessToken}`
    );
    if (!fbRes.ok) throw new AppError(getDict().auth.facebookTokenInvalid, HttpStatus.UNAUTHORIZED);

    const fbUser = await fbRes.json() as { id: string; name?: string; email?: string };
    if (!fbUser.email) throw new AppError(getDict().auth.facebookNoEmail, HttpStatus.BAD_REQUEST);

    const existing = await this.repo.findUserByEmail(fbUser.email);

    if (existing) {
      if (!existing.isActive) {
        if (suspensionActive(existing)) {
          throw new AppError(getDict().auth.accountSuspended, HttpStatus.FORBIDDEN, true, { code: AuthErrorCode.ACCOUNT_SUSPENDED });
        }
        await this.repo.reactivateAccount(existing.id);
      }
      const user = await this.repo.findUserById(existing.id);
      await this.recordProviderAccount(user!.id, AuthProvider.FACEBOOK, fbUser.id, fbUser.email);
      const payload = { id: user!.id, email: user!.email, role: user!.role };
      const accessToken  = signAccessToken(payload);
      const refreshToken = signRefreshToken(payload);
      await this.repo.createSession(user!.id, refreshToken);
      return { needsRole: false as const, user: toUserDto(user!), accessToken, refreshToken, isNewUser: false };
    }

    if (!input.role) {
      return { needsRole: true as const, email: fbUser.email, name: fbUser.name ?? fbUser.email.split('@')[0] };
    }

    await this.assertRegistrationEnabled(input.role);

    const hashedPassword = await hashPassword(crypto.randomBytes(32).toString('hex'));

    let createdUser;
    if (input.role === 'CREATOR') {
      createdUser = await this.repo.createUserWithCreatorProfile({
        email: fbUser.email, password: hashedPassword, role: Role.CREATOR, fullName: fbUser.name,
      });
    } else {
      createdUser = await this.repo.createUserWithBusinessProfile({
        email: fbUser.email, password: hashedPassword, role: Role.BUSINESS, businessName: fbUser.name,
      });
    }

    const verifiedUser = await this.repo.verifyEmail(createdUser.id);
    await this.repo.setHasPassword(verifiedUser.id, false);
    await this.recordProviderAccount(verifiedUser.id, AuthProvider.FACEBOOK, fbUser.id, fbUser.email);

    const payload = { id: verifiedUser.id, email: verifiedUser.email, role: verifiedUser.role };
    const accessToken  = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);
    await this.repo.createSession(verifiedUser.id, refreshToken);

    return { needsRole: false as const, user: toUserDto(verifiedUser), accessToken, refreshToken, isNewUser: true };
  }

  // ── Sign in with Apple ─────────────────────────────────────────────────────
  //
  // Unlike Google/Facebook above, Apple identity is keyed on the verified `sub`
  // in an AuthAccount row — never on email (which can be a throwaway private
  // relay alias, and may already belong to a different Kolab account).

  async appleAuth(input: AppleAuthInput) {
    const { sub, email: tokenEmail } = await verifyAppleIdentityToken(input.identityToken);

    // Apple only returns the name on the very first authorization — keep it if we got it.
    const nameFromClient = [input.fullName?.givenName, input.fullName?.familyName]
      .filter(Boolean).join(' ').trim() || undefined;

    // 1. Known Apple identity → straight in.
    const linked = await this.repo.findAuthAccount(AuthProvider.APPLE, sub);
    if (linked) {
      const user = linked.user;
      if (!user.isActive) {
        if (suspensionActive(user)) {
          throw new AppError(getDict().auth.accountSuspended, HttpStatus.FORBIDDEN, true, { code: AuthErrorCode.ACCOUNT_SUSPENDED });
        }
        await this.repo.reactivateAccount(user.id);
      }
      const fresh = await this.repo.findUserById(user.id);
      const payload = { id: fresh!.id, email: fresh!.email, role: fresh!.role };
      const accessToken  = signAccessToken(payload);
      const refreshToken = signRefreshToken(payload);
      await this.repo.createSession(fresh!.id, refreshToken);
      logger.info({ userId: fresh!.id }, 'Apple authentication successful (existing)');
      return { needsRole: false as const, user: toUserDto(fresh!), accessToken, refreshToken, isNewUser: false };
    }

    // 2. New Apple identity. Prefer the email Apple signed into the token; fall
    //    back to the client-supplied one only when the token carried none.
    const resolvedEmail = (tokenEmail ?? (typeof input.email === 'string' ? input.email.toLowerCase() : undefined))?.trim() || undefined;

    // 2a. Email already belongs to a Kolab account → never merge silently.
    //     Hand back a short-lived link token; the client makes the user sign in
    //     with their existing method, then calls /apple/link (spec §14–16).
    if (resolvedEmail) {
      const emailOwner = await this.repo.findUserByEmail(resolvedEmail);
      if (emailOwner) {
        logger.info({ userId: emailOwner.id }, 'Apple sign-in requires account linking');
        throw new AppError(
          getDict().auth.appleLinkRequired,
          HttpStatus.CONFLICT,
          true,
          { code: 'ACCOUNT_LINKING_REQUIRED', appleLinkToken: signAppleLinkToken({ sub, email: resolvedEmail, name: nameFromClient }) },
        );
      }
    }

    // 2b. Genuinely new user, but no role picked yet → let the client ask.
    if (!input.role) {
      return {
        needsRole: true as const,
        email: resolvedEmail ?? '',
        name: nameFromClient ?? (resolvedEmail ? resolvedEmail.split('@')[0] : ''),
      };
    }

    // 2c. Create the account. Apple only discloses the email on the *first*
    //     authorization of an Apple ID for this app — a user who authorized once
    //     before (then deleted the account, or bailed before it was created)
    //     signs in with no email every time after. Rather than dead-ending them,
    //     mint the account against a reserved non-routable placeholder address
    //     and flag it; onboarding then forces a real email through the existing
    //     request-email-otp / verify-email-otp flow (which clears the flag).
    const emailIsPlaceholder = !resolvedEmail;
    const accountEmail = resolvedEmail ?? synthesizePlaceholderEmail(sub, 'apple');
    if (emailIsPlaceholder) {
      logger.info({ sub: sub.slice(0, 6) }, 'Apple sign-in returned no email — creating account with placeholder, onboarding will collect a real one');
    }

    await this.assertRegistrationEnabled(input.role);
    const hashedPassword = await hashPassword(crypto.randomBytes(32).toString('hex'));

    // Exchange the one-time auth code for a refresh token now — it's the only
    // handle Apple's revoke endpoint accepts on account deletion. Best-effort.
    const { refreshToken: appleRefreshToken } = input.authorizationCode
      ? await exchangeAppleAuthCode(input.authorizationCode)
      : {};

    try {
      const user = await this.repo.createUserWithProfileAndAuthAccount({
        email: accountEmail,
        password: hashedPassword,
        role: input.role === 'CREATOR' ? Role.CREATOR : Role.BUSINESS,
        provider: AuthProvider.APPLE,
        providerUserId: sub,
        providerEmail: resolvedEmail ?? null,
        providerRefreshToken: appleRefreshToken ?? null,
        emailIsPlaceholder,
        fullName: input.role === 'CREATOR' ? nameFromClient : undefined,
        businessName: input.role === 'BUSINESS' ? nameFromClient : undefined,
      });
      const payload = { id: user!.id, email: user!.email, role: user!.role };
      const accessToken  = signAccessToken(payload);
      const refreshToken = signRefreshToken(payload);
      await this.repo.createSession(user!.id, refreshToken);
      logger.info({ userId: user!.id }, 'Apple account created');
      return { needsRole: false as const, user: toUserDto(user!), accessToken, refreshToken, isNewUser: true };
    } catch (err) {
      // Race: a concurrent first sign-in for the same sub won the unique
      // constraint. Re-resolve and log that user in (spec §28).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const raced = await this.repo.findAuthAccount(AuthProvider.APPLE, sub);
        if (raced) {
          const payload = { id: raced.user.id, email: raced.user.email, role: raced.user.role };
          const accessToken  = signAccessToken(payload);
          const refreshToken = signRefreshToken(payload);
          await this.repo.createSession(raced.user.id, refreshToken);
          return { needsRole: false as const, user: toUserDto(raced.user), accessToken, refreshToken, isNewUser: false };
        }
      }
      throw err;
    }
  }

  // Attach a verified Apple identity to the already-authenticated user. The
  // route's auth middleware IS the proof of ownership of the existing account —
  // email similarity alone never grants this (spec §16).
  async appleLink(userId: string, input: AppleLinkInput) {
    // The identity comes from one of two places: the short-lived link token the
    // /apple endpoint minted during the sign-in linking flow, or a fresh
    // identityToken from a "Connect Apple" tap in Settings.
    let sub: string;
    let email: string | undefined;
    if (input.appleLinkToken) {
      try {
        const decoded = verifyAppleLinkToken(input.appleLinkToken);
        sub = decoded.sub;
        email = decoded.email;
      } catch {
        throw new AppError(getDict().auth.appleLinkExpired, HttpStatus.BAD_REQUEST);
      }
    } else {
      const verified = await verifyAppleIdentityToken(input.identityToken!);
      sub = verified.sub;
      email = verified.email;
    }

    const already = await this.repo.findAuthAccount(AuthProvider.APPLE, sub);
    if (already) {
      if (already.userId === userId) {
        return { user: toUserDto((await this.repo.findUserById(userId))!) };
      }
      throw new AppError(getDict().auth.appleAlreadyLinkedOther, HttpStatus.CONFLICT);
    }

    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    // Settings "Connect Apple" also passes the auth code → exchange it now so a
    // later account deletion can revoke the Apple link. Best-effort.
    const { refreshToken: appleRefreshToken } = input.authorizationCode
      ? await exchangeAppleAuthCode(input.authorizationCode)
      : {};

    try {
      await this.repo.createAuthAccount({
        userId,
        provider: AuthProvider.APPLE,
        providerUserId: sub,
        email: email ?? null,
        refreshToken: appleRefreshToken ?? null,
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError(getDict().auth.appleAlreadyLinked, HttpStatus.CONFLICT);
      }
      throw err;
    }

    logAudit({ userId, action: AuditAction.APPLE_ACCOUNT_LINKED, performedBy: userId });
    logger.info({ userId }, 'Apple account linked');
    return { user: toUserDto(user) };
  }

  // Apple's server-to-server webhook. Every branch is idempotent (deleteMany /
  // plain logging) so Apple's retries are harmless — no event-dedupe table
  // needed. Never throws for a recognised-but-unhandled event: returning 2xx
  // stops Apple re-sending.
  async handleAppleNotification(input: AppleNotificationInput) {
    const evt = await verifyAppleNotification(input.payload);
    const account = await this.repo.findAuthAccount(AuthProvider.APPLE, evt.sub);

    switch (evt.type) {
      case 'account-delete':
      case 'consent-revoked': {
        // The user pulled the plug on Apple's side — sever the link so that
        // Apple ID can't sign back in. We do NOT delete the Kolab user: they
        // may still have a password / phone / Google.
        if (account) {
          await this.repo.deleteAuthAccountByProviderUserId(AuthProvider.APPLE, evt.sub);
          logAudit({ userId: account.userId, action: AuditAction.APPLE_ACCOUNT_UNLINKED, performedBy: account.userId });
          logger.info({ userId: account.userId, type: evt.type }, 'Apple link removed via S2S notification');
        }
        break;
      }
      case 'email-disabled':
      case 'email-enabled': {
        // Hide My Email forwarding toggled. Informational for now — wiring this
        // into transactional-email suppression is a follow-up.
        logger.info({ userId: account?.userId, type: evt.type }, 'Apple email-forwarding notification');
        break;
      }
      default: {
        logger.warn({ type: evt.type }, 'Unhandled Apple S2S notification type');
      }
    }

    return { received: true };
  }

  // ── Login with TikTok ───────────────────────────────────────────────────────
  //
  // TikTok's Login Kit never discloses an email at any approved scope (unlike
  // Google/Facebook/Apple), so there is no email to check for a same-account
  // conflict — every new TikTok identity is unconditionally a new Kolab
  // account, created with a synthesized placeholder email exactly like Apple's
  // "no email on repeat auth" case. Identity is keyed on TikTok's `open_id` in
  // an AuthAccount row, mirroring Apple's identity-first lookup below.
  //
  // TikTok mandates PKCE with a server-held code_verifier, so (unlike Google's
  // client-side flow) the whole exchange happens at our one fixed callback
  // route (creator.controller.ts's tiktokCallback, shared with the unrelated
  // "connect my TikTok profile" feature via the `purpose` field on the signed
  // state — see peekOAuthStatePurpose in utils/jwt.ts). That callback can't
  // safely hand session tokens back in a redirect URL, so the outcome is
  // parked behind a one-time Redis nonce (mintLoginHandoff) and redeemed via
  // tiktokSession below.

  async getTiktokLoginAuthorizeUrl(clientPlatform: 'web' | 'mobile' = 'web'): Promise<string> {
    if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_REDIRECT_URI) {
      throw new AppError(getDict().auth.tiktokLoginNotConfigured, HttpStatus.INTERNAL_SERVER_ERROR);
    }
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const state = await signOAuthState({ codeVerifier, clientPlatform, purpose: 'login' });

    const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
    url.searchParams.set('client_key', env.TIKTOK_CLIENT_KEY);
    // Login only needs the bare identity — no profile/stats scopes, unlike the
    // creator "connect my TikTok" flow which requests those for follower data.
    url.searchParams.set('scope', 'user.info.basic');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', env.TIKTOK_REDIRECT_URI);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('disable_auto_auth', '1');
    return url.toString();
  }

  async tiktokLoginCallback(code: string, state: string): Promise<{ handoff: string }> {
    let statePayload: Awaited<ReturnType<typeof verifyOAuthState>>;
    try {
      statePayload = await verifyOAuthState(state);
    } catch (err) {
      logger.warn({ err }, 'TikTok login state verification failed');
      throw new AppError(getDict().auth.tiktokAuthorizationExpired, HttpStatus.BAD_REQUEST);
    }
    if (statePayload.purpose !== 'login' || !statePayload.codeVerifier) {
      throw new AppError(getDict().auth.tiktokAuthorizationExpired, HttpStatus.BAD_REQUEST);
    }

    const tokenRes = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
      body: new URLSearchParams({
        client_key: env.TIKTOK_CLIENT_KEY!,
        client_secret: env.TIKTOK_CLIENT_SECRET!,
        code,
        grant_type: 'authorization_code',
        redirect_uri: env.TIKTOK_REDIRECT_URI!,
        code_verifier: statePayload.codeVerifier,
      }),
    });
    const tokenData = (await tokenRes.json()) as TiktokLoginTokenResponse;
    if (!tokenRes.ok || !tokenData.access_token) {
      logger.error({ status: tokenRes.status, tokenData }, 'TikTok login token exchange failed');
      throw new AppError(tokenData.error_description ?? getDict().auth.couldNotConnectTiktokAccount, HttpStatus.BAD_GATEWAY);
    }

    const infoRes = await fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const infoData = (await infoRes.json()) as TiktokLoginUserInfoResponse;
    const tiktokUser = infoData.data?.user;
    if (!infoRes.ok || !tiktokUser?.open_id) {
      logger.error({ status: infoRes.status, infoData }, 'TikTok login user info request failed');
      throw new AppError(getDict().auth.couldNotReadTiktokProfile, HttpStatus.BAD_GATEWAY);
    }

    // 1. Known TikTok identity → straight in (mirrors appleAuth branch 1).
    const linked = await this.repo.findAuthAccount(AuthProvider.TIKTOK, tiktokUser.open_id);
    if (linked) {
      const user = linked.user;
      if (!user.isActive) {
        if (suspensionActive(user)) {
          throw new AppError(getDict().auth.accountSuspended, HttpStatus.FORBIDDEN, true, { code: AuthErrorCode.ACCOUNT_SUSPENDED });
        }
        await this.repo.reactivateAccount(user.id);
      }
      const fresh = await this.repo.findUserById(user.id);
      const payload = { id: fresh!.id, email: fresh!.email, role: fresh!.role };
      const accessToken  = signAccessToken(payload);
      const refreshToken = signRefreshToken(payload);
      await this.repo.createSession(fresh!.id, refreshToken);
      logger.info({ userId: fresh!.id }, 'TikTok login successful (existing)');
      const handoff = await mintLoginHandoff({
        needsRole: false as const,
        isNewUser: false,
        user: toUserDto(fresh!),
        accessToken,
        refreshToken,
      });
      return { handoff };
    }

    // 2. New TikTok identity. There is no email to check for a same-account
    //    conflict (see file-header comment), so this is unconditionally a
    //    new-identity case — hand the client a pending token to resend once a
    //    role is picked, since TikTok's one-time authorization code is already
    //    spent by now.
    const tiktokPendingToken = signTiktokPendingToken({ openId: tiktokUser.open_id, displayName: tiktokUser.display_name });
    const handoff = await mintLoginHandoff({
      needsRole: true as const,
      email: '',
      name: tiktokUser.display_name ?? '',
      tiktokPendingToken,
    });
    return { handoff };
  }

  async tiktokSession(input: TiktokSessionInput) {
    if (input.handoff) {
      const outcome = await redeemLoginHandoff<
        | { needsRole: false; isNewUser: boolean; user: ReturnType<typeof toUserDto>; accessToken: string; refreshToken: string }
        | { needsRole: true; email: string; name: string; tiktokPendingToken: string }
      >(input.handoff);
      if (!outcome) throw new AppError(getDict().auth.tiktokPendingExpired, HttpStatus.BAD_REQUEST);
      return outcome;
    }

    // Second step: role was just picked — create the account. The pending
    // token stands in for TikTok's already-spent authorization code (see
    // TiktokPendingPayload in utils/jwt.ts).
    let pending;
    try {
      pending = verifyTiktokPendingToken(input.tiktokPendingToken!);
    } catch {
      throw new AppError(getDict().auth.tiktokPendingExpired, HttpStatus.BAD_REQUEST);
    }
    const role = input.role;
    if (!role) throw new AppError(getDict().auth.tiktokPendingExpired, HttpStatus.BAD_REQUEST);

    await this.assertRegistrationEnabled(role);
    const hashedPassword = await hashPassword(crypto.randomBytes(32).toString('hex'));
    const accountEmail = synthesizePlaceholderEmail(pending.openId, 'tiktok');

    try {
      const user = await this.repo.createUserWithProfileAndAuthAccount({
        email: accountEmail,
        password: hashedPassword,
        role: role === 'CREATOR' ? Role.CREATOR : Role.BUSINESS,
        provider: AuthProvider.TIKTOK,
        providerUserId: pending.openId,
        providerEmail: null,
        emailIsPlaceholder: true,
        fullName: role === 'CREATOR' ? pending.displayName : undefined,
        businessName: role === 'BUSINESS' ? pending.displayName : undefined,
      });
      const payload = { id: user!.id, email: user!.email, role: user!.role };
      const accessToken  = signAccessToken(payload);
      const refreshToken = signRefreshToken(payload);
      await this.repo.createSession(user!.id, refreshToken);
      logger.info({ userId: user!.id }, 'TikTok account created');
      return { needsRole: false as const, user: toUserDto(user!), accessToken, refreshToken, isNewUser: true };
    } catch (err) {
      // Race: a concurrent first sign-in for the same open_id won the unique
      // constraint (mirrors appleAuth's equivalent guard).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const raced = await this.repo.findAuthAccount(AuthProvider.TIKTOK, pending.openId);
        if (raced) {
          const payload = { id: raced.user.id, email: raced.user.email, role: raced.user.role };
          const accessToken  = signAccessToken(payload);
          const refreshToken = signRefreshToken(payload);
          await this.repo.createSession(raced.user.id, refreshToken);
          return { needsRole: false as const, user: toUserDto(raced.user), accessToken, refreshToken, isNewUser: false };
        }
      }
      throw err;
    }
  }

  // ── Manage login methods (Settings → Security) ─────────────────────────────

  async getAuthMethods(userId: string) {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);
    const accounts = await this.repo.listAuthAccounts(userId);
    return {
      hasPassword: user.hasPassword,
      email: user.email,
      phone: user.phone,
      providers: accounts.map((a) => ({
        provider: a.provider,
        email: a.email,
        linkedAt: a.createdAt.toISOString(),
      })),
    };
  }

  async unlinkProvider(userId: string, input: UnlinkProviderInput) {
    const provider = input.provider as AuthProvider;
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    const accounts = await this.repo.listAuthAccounts(userId);
    const target = accounts.find((a) => a.provider === provider);
    if (!target) throw new AppError(getDict().auth.loginMethodNotConnected, HttpStatus.NOT_FOUND);

    // Never leave the account with no way back in (spec §25). A usable method is
    // a real password or any OTHER linked provider.
    const remaining = (user.hasPassword ? 1 : 0) + accounts.filter((a) => a.provider !== provider).length;
    if (remaining === 0) {
      throw new AppError(
        getDict().auth.lastLoginMethod,
        HttpStatus.CONFLICT,
        true,
        { code: 'LAST_LOGIN_METHOD' },
      );
    }

    // Best-effort Apple-side revoke so the disconnected Apple ID can't silently
    // stay authorized (spec §25/§26).
    if (provider === AuthProvider.APPLE) {
      const account = await this.repo.findUserAuthAccount(userId, AuthProvider.APPLE);
      if (account?.refreshToken) await revokeAppleToken(account.refreshToken, 'refresh_token');
    }

    await this.repo.deleteAuthAccount(userId, provider);
    logger.info({ userId, provider }, 'Login method unlinked');
    return this.getAuthMethods(userId);
  }

  async resetPassword(input: ResetPasswordInput) {
    let decoded;
    try {
      decoded = verifyPasswordResetToken(input.token);
    } catch {
      throw new AppError(getDict().auth.invalidResetToken, HttpStatus.BAD_REQUEST);
    }

    const user = await this.repo.findUserById(decoded.id);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    const hashedPassword = await hashPassword(input.newPassword);
    await this.repo.updatePassword(user.id, hashedPassword);
    // A social-only account that just set a real password now has a
    // password login method.
    if (!user.hasPassword) await this.repo.setHasPassword(user.id, true);
    await this.repo.deleteAllSessions(user.id);

    logAudit({ userId: user.id, action: AuditAction.PASSWORD_RESET, performedBy: user.id });

    return { message: getDict().auth.passwordResetSuccess };
  }

  // Change password for the already-authenticated user (Settings → Login &
  // security). Unlike resetPassword, ownership is proven by the auth
  // middleware rather than a reset token, and the current session stays
  // alive — this is an in-place account update, not a recovery flow.
  async changePassword(userId: string, input: ChangePasswordInput) {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new AppError(getDict().auth.userNotFound, HttpStatus.NOT_FOUND);

    const hashedPassword = await hashPassword(input.newPassword);
    await this.repo.updatePassword(user.id, hashedPassword);
    if (!user.hasPassword) await this.repo.setHasPassword(user.id, true);

    logAudit({ userId: user.id, action: AuditAction.PASSWORD_CHANGED, performedBy: user.id });

    return { message: getDict().auth.passwordChangedSuccess };
  }
}
