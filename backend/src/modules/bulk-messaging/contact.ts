// Recipient eligibility for bulk campaigns — pure, so the validation preview
// and the actual send share exactly one rule set (and it's unit-testable).
import { isPlaceholderEmail } from '../../utils/placeholderEmail';
import { isValidNepaliPhone, toE164NepaliPhone } from '../../utils/phone';

export type Channel = 'EMAIL' | 'SMS';
export type Purpose = 'ANNOUNCEMENT' | 'MARKETING';

export const EXCLUSION_REASONS = {
  NOT_A_RECIPIENT: 'Not a creator or business account',
  ACCOUNT_SUSPENDED: 'Account suspended',
  ACCOUNT_INACTIVE: 'Account deactivated',
  MISSING_EMAIL: 'No email address',
  INVALID_EMAIL: 'Invalid email address',
  EMAIL_NOT_VERIFIED: 'Email address not verified',
  MISSING_PHONE: 'No phone number',
  INVALID_PHONE: 'Invalid phone number',
  UNSUPPORTED_DESTINATION: 'Unsupported destination (non-Nepal number)',
  PHONE_NOT_VERIFIED: 'Phone number not verified',
  UNSUBSCRIBED: 'Opted out of promotional messages',
  SUPPRESSED: 'Suppressed (bounced, complained or blocked by provider)',
  DUPLICATE_DESTINATION: 'Same address as another selected recipient',
} as const;
export type ExclusionReason = keyof typeof EXCLUSION_REASONS;

export type RecipientCandidate = {
  id: string;
  role: string;
  email: string | null;
  emailIsPlaceholder: boolean;
  isEmailVerified: boolean;
  phone: string | null;
  isPhoneVerified: boolean;
  isActive: boolean;
  suspendedAt: Date | null;
  emailNotificationsEnabled: boolean;
  marketingEmailsEnabled: boolean;
  marketingSmsEnabled: boolean;
};

export type Eligibility = { ok: true; destination: string } | { ok: false; reason: ExclusionReason; destination: string | null };

// Practical address check (not full RFC 5322): one @, no whitespace/quotes/
// brackets, a dotted domain with an alphabetic TLD, RFC length limits.
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,63}$/;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  if (email.length > 254) return false;
  const at = email.lastIndexOf('@');
  if (at < 1 || at > 64) return false;
  const local = email.slice(0, at);
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  return EMAIL_RE.test(email);
}

export type PhoneCheck = { ok: true; e164: string } | { ok: false; reason: 'MISSING_PHONE' | 'INVALID_PHONE' | 'UNSUPPORTED_DESTINATION' };

/**
 * Nepal is the only supported SMS destination (both gateways are Nepal-only).
 * Numbers are stored E.164; a "+" prefix other than +977 is a foreign number,
 * not a malformed one, so it gets its own reason.
 */
export function checkPhone(raw: string | null | undefined): PhoneCheck {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { ok: false, reason: 'MISSING_PHONE' };
  const compact = trimmed.replace(/[\s\-()]/g, '');
  if (compact.startsWith('+') && !compact.startsWith('+977')) return { ok: false, reason: 'UNSUPPORTED_DESTINATION' };
  if (compact.startsWith('00') && !compact.startsWith('00977')) return { ok: false, reason: 'UNSUPPORTED_DESTINATION' };
  const local = compact.replace(/^00977/, '+977');
  if (!isValidNepaliPhone(local)) return { ok: false, reason: 'INVALID_PHONE' };
  return { ok: true, e164: toE164NepaliPhone(local) };
}

/**
 * Decides whether one user may receive this campaign, and on which address.
 * `suppressed` holds normalized destinations on the channel's suppression list.
 * Order matters only for which reason is reported when several apply.
 */
export function evaluateRecipient(
  u: RecipientCandidate,
  channel: Channel,
  purpose: Purpose,
  suppressed: ReadonlySet<string>,
): Eligibility {
  if (u.role !== 'CREATOR' && u.role !== 'BUSINESS') return { ok: false, reason: 'NOT_A_RECIPIENT', destination: null };
  if (u.suspendedAt) return { ok: false, reason: 'ACCOUNT_SUSPENDED', destination: null };
  if (!u.isActive) return { ok: false, reason: 'ACCOUNT_INACTIVE', destination: null };

  if (channel === 'EMAIL') {
    if (!u.email || !u.email.trim() || u.emailIsPlaceholder || isPlaceholderEmail(u.email)) {
      return { ok: false, reason: 'MISSING_EMAIL', destination: null };
    }
    const email = normalizeEmail(u.email);
    if (!isValidEmail(email)) return { ok: false, reason: 'INVALID_EMAIL', destination: email };
    if (!u.isEmailVerified) return { ok: false, reason: 'EMAIL_NOT_VERIFIED', destination: email };
    if (purpose === 'MARKETING' && (!u.marketingEmailsEnabled || !u.emailNotificationsEnabled)) {
      return { ok: false, reason: 'UNSUBSCRIBED', destination: email };
    }
    if (suppressed.has(email)) return { ok: false, reason: 'SUPPRESSED', destination: email };
    return { ok: true, destination: email };
  }

  const phone = checkPhone(u.phone);
  if (!phone.ok) return { ok: false, reason: phone.reason, destination: u.phone?.trim() || null };
  if (!u.isPhoneVerified) return { ok: false, reason: 'PHONE_NOT_VERIFIED', destination: phone.e164 };
  if (purpose === 'MARKETING' && !u.marketingSmsEnabled) return { ok: false, reason: 'UNSUBSCRIBED', destination: phone.e164 };
  if (suppressed.has(phone.e164)) return { ok: false, reason: 'SUPPRESSED', destination: phone.e164 };
  return { ok: true, destination: phone.e164 };
}
