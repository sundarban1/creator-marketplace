import { AuthProvider, Role } from '@prisma/client';
import prisma from '../../prisma';
import { findEvidenceHold } from '../moderation/evidenceHold';
import { cacheOtp, otpKnownWrong, clearCachedOtp } from '../../utils/otpCache';
import { denyRefreshToken, denyRefreshTokens } from '../../utils/tokenDenylist';
import { refreshTokenExpiry } from '../../utils/jwt';

const profileSelect = {
  creatorProfile:  { select: { id: true, username: true, fullName: true, avatarUrl: true } },
  businessProfile: { select: { id: true, businessName: true, logoUrl: true } },
} as const;

export class AuthRepository {
  async findUserByEmail(email: string) {
    return prisma.user.findUnique({ where: { email }, include: profileSelect });
  }

  async findUserById(id: string) {
    return prisma.user.findUnique({ where: { id }, include: profileSelect });
  }

  async findUserByPhone(phone: string) {
    return prisma.user.findUnique({ where: { phone }, include: profileSelect });
  }

  async createUserWithCreatorProfile(data: {
    email: string;
    phone?: string;
    password: string;
    role: Role;
    fullName?: string;
  }) {
    return prisma.user.create({
      data: {
        email: data.email,
        phone: data.phone ?? null,
        password: data.password,
        role: data.role,
        creatorProfile: { create: { fullName: data.fullName ?? null } },
      },
      include: { creatorProfile: true },
    });
  }

  async createUserWithBusinessProfile(data: {
    email: string;
    phone?: string;
    password: string;
    role: Role;
    businessName?: string;
  }) {
    return prisma.user.create({
      data: {
        email: data.email,
        phone: data.phone ?? null,
        password: data.password,
        role: data.role,
        businessProfile: { create: { businessName: data.businessName ?? null } },
      },
      include: { businessProfile: true },
    });
  }

  async createSession(userId: string, refreshToken: string, deviceId?: string) {
    return prisma.session.create({ data: { userId, refreshToken, deviceId, expiresAt: refreshTokenExpiry(refreshToken) } });
  }

  // ── Provider identities (Apple / Google / Facebook) ─────────────────────────

  async listAuthAccounts(userId: string) {
    return prisma.authAccount.findMany({
      where: { userId },
      select: { provider: true, email: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async deleteAuthAccount(userId: string, provider: AuthProvider) {
    return prisma.authAccount.deleteMany({ where: { userId, provider } });
  }

  // By provider identity rather than userId — used by the Apple S2S webhook,
  // which only knows the `sub`. deleteMany keeps it idempotent under retries.
  async deleteAuthAccountByProviderUserId(provider: AuthProvider, providerUserId: string) {
    return prisma.authAccount.deleteMany({ where: { provider, providerUserId } });
  }

  // Includes `refreshToken` (unlike listAuthAccounts) — used only where a
  // provider-side revoke needs it (account deletion, unlink).
  async findUserAuthAccount(userId: string, provider: AuthProvider) {
    return prisma.authAccount.findFirst({ where: { userId, provider } });
  }

  async setAuthAccountRefreshToken(userId: string, provider: AuthProvider, refreshToken: string | null) {
    return prisma.authAccount.updateMany({ where: { userId, provider }, data: { refreshToken } });
  }

  async setHasPassword(userId: string, hasPassword: boolean) {
    return prisma.user.update({ where: { id: userId }, data: { hasPassword } });
  }

  async findAuthAccount(provider: AuthProvider, providerUserId: string) {
    return prisma.authAccount.findUnique({
      where: { provider_providerUserId: { provider, providerUserId } },
      include: { user: { include: profileSelect } },
    });
  }

  async createAuthAccount(data: {
    userId: string;
    provider: AuthProvider;
    providerUserId: string;
    email?: string | null;
    refreshToken?: string | null;
  }) {
    return prisma.authAccount.create({
      data: {
        userId: data.userId,
        provider: data.provider,
        providerUserId: data.providerUserId,
        email: data.email ?? null,
        refreshToken: data.refreshToken ?? null,
      },
    });
  }

  // Best-effort convergence for the pre-existing Google/Facebook flows, which
  // historically matched purely on email and never recorded the provider id.
  // Called after a successful social sign-in so the row exists going forward;
  // never throws into the sign-in path.
  async upsertAuthAccount(data: {
    userId: string;
    provider: AuthProvider;
    providerUserId: string;
    email?: string | null;
  }) {
    return prisma.authAccount.upsert({
      where: { provider_providerUserId: { provider: data.provider, providerUserId: data.providerUserId } },
      create: {
        userId: data.userId,
        provider: data.provider,
        providerUserId: data.providerUserId,
        email: data.email ?? null,
      },
      update: { email: data.email ?? null },
    });
  }

  // Creates the User (+ role profile) and its AuthAccount in one transaction —
  // never leaves a user without the provider row that identifies how they
  // signed up (spec §29). Shared by every provider that creates the account
  // straight from an OAuth identity (currently Apple and TikTok) rather than
  // lazily backfilling it after an email-matched login (see upsertAuthAccount,
  // used by Google/Facebook instead).
  async createUserWithProfileAndAuthAccount(data: {
    email: string;
    password: string;
    role: Role;
    provider: AuthProvider;
    providerUserId: string;
    providerEmail?: string | null;
    providerRefreshToken?: string | null;
    fullName?: string | null;
    businessName?: string | null;
    // True when `email` is a synthesized placeholder (the provider withheld
    // the real address — Apple on repeat auth, or TikTok always, since its
    // Login Kit never discloses one). The account is created email-unverified
    // and flagged so onboarding collects a real one.
    emailIsPlaceholder?: boolean;
  }) {
    return prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: data.email,
          password: data.password,
          role: data.role,
          isEmailVerified: !data.emailIsPlaceholder,
          emailIsPlaceholder: data.emailIsPlaceholder ?? false,
          // Random unusable password — this is a social-only account until the
          // user runs a password reset.
          hasPassword: false,
          ...(data.role === Role.CREATOR
            ? { creatorProfile: { create: { fullName: data.fullName ?? null } } }
            : { businessProfile: { create: { businessName: data.businessName ?? null } } }),
        },
      });
      await tx.authAccount.create({
        data: {
          userId: created.id,
          provider: data.provider,
          providerUserId: data.providerUserId,
          email: data.providerEmail ?? null,
          refreshToken: data.providerRefreshToken ?? null,
        },
      });
      return tx.user.findUnique({ where: { id: created.id }, include: profileSelect });
    });
  }

  // Matches the device's current token or the one it replaced (see the
  // Session model's sliding-session note).
  async findSessionByRefreshToken(refreshToken: string) {
    return prisma.session.findFirst({
      where: { OR: [{ refreshToken }, { previousRefreshToken: refreshToken }] },
    });
  }

  async findSessionById(id: string) {
    return prisma.session.findUnique({ where: { id } });
  }

  // Swaps in a new refresh token, keeping the old one as the accepted
  // previous token. Conditional on the old token still being current, so two
  // concurrent refreshes from the same device can't both rotate — returns
  // false for the loser, which then reads back the winner's token.
  async rotateSession(id: string, oldToken: string, newToken: string): Promise<boolean> {
    const { count } = await prisma.session.updateMany({
      where: { id, refreshToken: oldToken },
      data: { refreshToken: newToken, previousRefreshToken: oldToken, expiresAt: refreshTokenExpiry(newToken) },
    });
    return count === 1;
  }

  async deleteSessionByRefreshToken(userId: string, refreshToken: string) {
    const session = await prisma.session.findFirst({
      where: { userId, OR: [{ refreshToken }, { previousRefreshToken: refreshToken }] },
      select: { id: true, refreshToken: true, previousRefreshToken: true },
    });
    void denyRefreshToken(refreshToken);
    if (!session) return;
    void denyRefreshTokens([session.refreshToken, session.previousRefreshToken].filter((t): t is string => !!t && t !== refreshToken));
    await prisma.session.deleteMany({ where: { id: session.id } });
  }

  async deleteAllSessions(userId: string) {
    // Deny every one of this user's refresh tokens before dropping the rows, so
    // logout-everywhere / password-reset / deactivate immediately invalidate
    // tokens already in flight (best-effort; the row deletion is authoritative).
    const sessions = await prisma.session.findMany({ where: { userId }, select: { refreshToken: true, previousRefreshToken: true } });
    void denyRefreshTokens(sessions.flatMap((s) => [s.refreshToken, s.previousRefreshToken]).filter((t): t is string => !!t));
    await prisma.session.deleteMany({ where: { userId } });
  }

  // Housekeeping: drop sessions whose refresh token has expired. Rows from
  // before expiresAt existed carried the old fixed 30-day token, so they're
  // dead once they're older than that.
  async deleteExpiredSessions(): Promise<number> {
    const now = new Date();
    const legacyCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const { count } = await prisma.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: now } },
          { expiresAt: null, createdAt: { lt: legacyCutoff } },
        ],
      },
    });
    return count;
  }

  async setDeviceId(userId: string, deviceId: string) {
    return prisma.user.update({ where: { id: userId }, data: { deviceId } });
  }

  // Enable/re-enable on this device — replaces a previously revoked or
  // stale key for the same (userId, deviceId) rather than accumulating rows.
  //
  // A device's biometric sensor is inherently single-tenant: the mobile app
  // only ever holds ONE private key locally (not scoped per account), so
  // enabling Face ID for this account necessarily overwrites whatever key was
  // there before. If a different Kolab account previously enabled biometric
  // login on this same physical device (shared/handed-down phone, or two demo
  // accounts on one test device) and never disabled it, that account's row
  // would otherwise sit around with a public key nothing on the device can
  // sign for any more — and since (userId, deviceId) is unique rather than
  // deviceId alone, findActiveBiometricCredentialByDeviceId's lookup could
  // then non-deterministically resolve to that dead row instead of this one.
  // Revoking every other account's active credential for this deviceId here
  // keeps "one device → at most one active credential" actually true, so that
  // lookup is always unambiguous.
  async upsertBiometricCredential(data: { userId: string; deviceId: string; publicKey: string; platform: string }) {
    return prisma.$transaction(async (tx) => {
      await tx.biometricCredential.updateMany({
        where: { deviceId: data.deviceId, userId: { not: data.userId }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return tx.biometricCredential.upsert({
        where: { userId_deviceId: { userId: data.userId, deviceId: data.deviceId } },
        create: data,
        update: { publicKey: data.publicKey, platform: data.platform, revokedAt: null },
      });
    });
  }

  // Looked up by deviceId alone at challenge time — the login screen doesn't
  // know which user it is yet, only which device. Safe because
  // upsertBiometricCredential above guarantees at most one ACTIVE credential
  // per deviceId at a time.
  async findActiveBiometricCredentialByDeviceId(deviceId: string) {
    return prisma.biometricCredential.findFirst({ where: { deviceId, revokedAt: null } });
  }

  async findBiometricCredentialById(id: string) {
    return prisma.biometricCredential.findUnique({ where: { id } });
  }

  async touchBiometricCredential(id: string) {
    await prisma.biometricCredential.update({ where: { id }, data: { lastUsedAt: new Date() } });
  }

  async revokeBiometricCredential(userId: string, deviceId: string) {
    await prisma.biometricCredential.updateMany({
      where: { userId, deviceId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  // Drives the admin-configurable CAPTCHA-after-suspicious-behaviour trigger
  // — see AuthService.login.
  async incrementFailedLogin(userId: string): Promise<number> {
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 }, lastFailedLoginAt: new Date() },
      select: { failedLoginCount: true },
    });
    return updated.failedLoginCount;
  }

  async resetFailedLogin(userId: string): Promise<void> {
    await prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: 0 },
    });
  }

  async updatePassword(userId: string, hashedPassword: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { password: hashedPassword },
    });
  }

  async verifyEmail(userId: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { isEmailVerified: true },
      include: profileSelect,
    });
  }

  async setOnboarded(userId: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { isOnboarded: true },
    });
  }

  async deactivateAccount(userId: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { isActive: false },
    });
  }

  async reactivateAccount(userId: string) {
    return prisma.user.update({
      where: { id: userId },
      // Also clears an expired temporary moderation suspension.
      data: { isActive: true, suspendedAt: null, suspendedUntil: null, suspensionReason: null },
      include: profileSelect,
    });
  }

  // Refuses (returns the hold) while the user is the subject of moderation
  // evidence — see modules/moderation/evidenceHold.ts. Checked inside the
  // same transaction as the delete.
  async deleteAccount(userId: string) {
    return prisma.$transaction(async (tx) => {
      const hold = await findEvidenceHold(userId, tx);
      if (hold) return { deleted: false as const, hold };
      await tx.user.delete({ where: { id: userId } });
      return { deleted: true as const, hold: null };
    });
  }

  async saveOtp(userId: string, code: string, expiresAt: Date) {
    await prisma.otpVerification.deleteMany({ where: { userId } });
    const row = await prisma.otpVerification.create({ data: { userId, code, expiresAt } });
    // Best-effort mirror for the fast-fail check in findValidOtp — never blocks
    // issuing the OTP.
    void cacheOtp(userId, code, expiresAt);
    return row;
  }

  async findValidOtp(userId: string, code: string) {
    // Reject a code Redis positively knows is stale/wrong without a DB hit;
    // Postgres still authoritatively confirms every acceptance below.
    if (await otpKnownWrong(userId, code)) return null;
    return prisma.otpVerification.findFirst({
      where: { userId, code, expiresAt: { gt: new Date() } },
    });
  }

  // No `code` filter, unlike findValidOtp — used to check whether one is
  // already pending before issuing another (see AuthService.login), so a
  // repeated login click on an unverified account doesn't spam a new OTP
  // email every time while a still-valid one is already in flight.
  async hasValidOtp(userId: string): Promise<boolean> {
    const otp = await prisma.otpVerification.findFirst({
      where: { userId, expiresAt: { gt: new Date() } },
    });
    return !!otp;
  }

  async deleteOtpsByUserId(userId: string) {
    void clearCachedOtp(userId);
    return prisma.otpVerification.deleteMany({ where: { userId } });
  }

  async updateUserPhone(userId: string, phone: string) {
    return prisma.user.update({ where: { id: userId }, data: { phone, isPhoneVerified: true } });
  }

  async verifyPhoneFlag(userId: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { isPhoneVerified: true },
      include: profileSelect,
    });
  }

  async updateUserEmail(userId: string, email: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { email, isEmailVerified: true, emailIsPlaceholder: false },
    });
  }
}
