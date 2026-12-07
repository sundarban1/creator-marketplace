import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { isPlaceholderEmail } from '../placeholderEmail';
import { AdminRepository } from '../../modules/admin/admin.repository';

export const adminRepo = new AdminRepository();
export const DEFAULT_SUPPORT_EMAIL = 'info@kolab.com.np';

const FROM_NAME    = 'Kolab';
// Deliberately NOT env.EMAIL_USERNAME — that's the SMTP auth identity, which for
// providers like AWS SES is an opaque access-key-style string, not a mailbox.
const FROM_ADDRESS = env.EMAIL_FROM ?? 'noreply@kolab.com.np';
const FROM         = `${FROM_NAME} <${FROM_ADDRESS}>`;

// Resend requires the from-address to be on a domain verified with Resend, so
// this stays on kolab.com.np rather than following EMAIL_USERNAME (which may
// be a Gmail address for the SMTP path, and would never qualify).
const RESEND_FROM = `${FROM_NAME} <noreply@kolab.com.np>`;

/** The SMTP host `createTransporter()` would pick, for logging — so a sandboxed
 *  relay (e.g. smtp.mailtrap.io, which swallows everything) is visible in the
 *  logs rather than having to be read off the host's dashboard. */
function smtpHostInUse(): string | undefined {
  if (env.EMAIL_HOST && env.EMAIL_USERNAME && env.EMAIL_PASSWORD) return env.EMAIL_HOST;
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) return env.SMTP_HOST;
  return undefined;
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

// Plain-text alternative for HTML-only templates — some spam filters (Yahoo
// included) score HTML-only transactional mail worse than mail with both parts.
function htmlToText(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function createTransporter() {
  // Prefer Gmail config when available
  if (env.EMAIL_HOST && env.EMAIL_USERNAME && env.EMAIL_PASSWORD) {
    const port   = parseInt(env.EMAIL_PORT ?? '465', 10);
    // 465 = implicit TLS (secure). 587/25 = STARTTLS, which needs secure:false —
    // nodemailer upgrades the connection itself. Forcing secure:true on 587 (the
    // trap EMAIL_SECURE=ssl used to spring) makes sendMail hang then throw.
    // EMAIL_SECURE=ssl only forces implicit TLS on a non-standard port.
    const secure = port === 465
      || (port !== 587 && port !== 25 && env.EMAIL_SECURE?.toLowerCase() === 'ssl');
    return nodemailer.createTransport({
      host:   env.EMAIL_HOST,
      port,
      secure,
      auth: { user: env.EMAIL_USERNAME, pass: env.EMAIL_PASSWORD },
    });
  }

  // Fallback to legacy SMTP config
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
    return nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: parseInt(env.SMTP_PORT ?? '587', 10),
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
  }

  // Dev fallback: log only
  return null;
}

export async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  // A user created via Sign in with Apple without a disclosed email holds a
  // reserved non-routable placeholder address until onboarding collects a real
  // one. Never attempt delivery to it — `.invalid` can't resolve and Resend
  // would just log a hard bounce.
  if (isPlaceholderEmail(to)) {
    logger.info({ to, subject }, 'Email skipped — recipient has a placeholder address (no real email set yet)');
    return;
  }

  // Resend first, SMTP second — deliberately in that order. The SMTP path is the
  // dev/local one, and it's routinely pointed at a capture-only sandbox (Mailtrap),
  // which accepts every message and delivers none. Trying SMTP first meant a
  // sandboxed prod logged a cheerful "Email sent" while no OTP ever reached a real
  // inbox, and the Resend fallback was never reached because nothing had "failed".
  // Resend is also HTTPS-based, so it's unaffected by hosts that block outbound
  // SMTP ports. Note its free tier only delivers to the account owner's own inbox
  // until kolab.com.np is verified at resend.com/domains.
  const text = htmlToText(html);

  if (env.RESEND_API_KEY) {
    const resend = new Resend(env.RESEND_API_KEY);
    const { error } = await resend.emails.send({ from: RESEND_FROM, to, subject, html, text });
    if (!error) {
      logger.info({ to, subject }, 'Email sent (Resend)');
      return;
    }
    logger.warn({ to, subject, err: error }, 'Resend send failed, falling back to SMTP');
  }

  const transporter = createTransporter();
  if (transporter) {
    try {
      await transporter.sendMail({ from: FROM, to, subject, html, text });
      logger.info({ to, subject, host: smtpHostInUse() }, 'Email sent (SMTP)');
    } catch (err) {
      // Don't let a mail-provider outage bubble out as an unhandled 500 on the
      // caller (e.g. /api/auth/resend-otp). The OTP row is already persisted;
      // the user can retry. Log loudly instead — prod runs at info.
      logger.error({ to, subject, host: smtpHostInUse(), err }, 'Email NOT sent — SMTP send failed');
    }
    return;
  }

  // Never downgrade this to debug: prod runs at LOG_LEVEL=info, so a debug line
  // here makes a completely unconfigured mailer indistinguishable from a working
  // one — the caller gets a resolved promise and the user gets silence.
  logger.error({ to, subject }, 'Email NOT sent — no email provider configured (set RESEND_API_KEY)');
}

// ── Tracked send (bulk messaging) ──────────────────────────────────────────────

/** Which email path is live, in the order sendEmailWithResult() tries them. */
export function emailProviderInUse(): 'resend' | 'smtp' | null {
  if (env.RESEND_API_KEY) return 'resend';
  return smtpHostInUse() ? 'smtp' : null;
}

export type EmailSendResult =
  | { ok: true; provider: 'resend' | 'smtp'; messageId: string | null }
  | {
      ok: false;
      provider: 'resend' | 'smtp' | null;
      code: string;
      message: string;
      /** Worth retrying later (rate limit, outage, network). */
      retryable: boolean;
      /** Nothing else in the campaign can succeed either (bad key, no provider, quota). */
      fatal: boolean;
    };

const RESEND_RETRYABLE = new Set(['rate_limit_exceeded', 'application_error', 'internal_server_error', 'concurrent_idempotent_requests']);
const RESEND_FATAL = new Set(['missing_api_key', 'invalid_api_key', 'restricted_api_key', 'invalid_from_address', 'daily_quota_exceeded', 'monthly_quota_exceeded', 'invalid_access', 'security_error']);

let resendClient: Resend | null = null;
function getResend(): Resend {
  resendClient ??= new Resend(env.RESEND_API_KEY);
  return resendClient;
}

/**
 * Like sendEmail(), but reports what happened instead of swallowing it, and
 * passes through headers, tags and an idempotency key. Used by bulk messaging,
 * which must track each recipient. Unlike sendEmail() it does NOT fall back
 * from Resend to SMTP on a failure: a Resend error might still have been
 * accepted, and a second provider could deliver the same message twice.
 */
export async function sendEmailWithResult(params: {
  to: string;
  subject: string;
  html: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
  idempotencyKey?: string;
  /** Force a provider (default: whichever emailProviderInUse() picks). */
  via?: 'resend' | 'smtp';
  /** Override the From header — e.g. a dedicated bulk-sending subdomain. */
  from?: string;
}): Promise<EmailSendResult> {
  const { to, subject, html } = params;
  if (isPlaceholderEmail(to)) {
    return { ok: false, provider: null, code: 'MISSING_EMAIL', message: 'Placeholder address', retryable: false, fatal: false };
  }
  const text = htmlToText(html);
  const provider = params.via ?? emailProviderInUse();

  if (provider === 'resend') {
    if (!env.RESEND_API_KEY) return { ok: false, provider, code: 'NO_PROVIDER', message: 'RESEND_API_KEY is not set', retryable: false, fatal: true };
    try {
      const { data, error } = await getResend().emails.send(
        { from: params.from ?? RESEND_FROM, to, subject, html, text, headers: params.headers, tags: params.tags },
        params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined,
      );
      if (!error) return { ok: true, provider, messageId: data?.id ?? null };
      return {
        ok: false, provider, code: error.name.toUpperCase(), message: error.message,
        retryable: RESEND_RETRYABLE.has(error.name) || (error.statusCode ?? 0) >= 500,
        fatal: RESEND_FATAL.has(error.name),
      };
    } catch (err) {
      return { ok: false, provider, code: 'NETWORK_ERROR', message: err instanceof Error ? err.message : String(err), retryable: true, fatal: false };
    }
  }

  const transporter = createTransporter();
  if (provider === 'smtp' && transporter) {
    try {
      const info = await transporter.sendMail({ from: params.from ?? FROM, to, subject, html, text, headers: params.headers });
      return { ok: true, provider, messageId: info.messageId ?? null };
    } catch (err) {
      const e = err as { responseCode?: number; code?: string; message?: string };
      // AWS SES over SMTP: "454 Throttling failure: Daily message quota exceeded."
      if (/daily message quota exceeded/i.test(e.message ?? '')) {
        return { ok: false, provider, code: 'DAILY_QUOTA_EXCEEDED', message: e.message ?? 'Daily message quota exceeded', retryable: false, fatal: true };
      }
      const permanent = typeof e.responseCode === 'number' && e.responseCode >= 500 && e.responseCode < 600;
      const auth = e.code === 'EAUTH';
      return {
        ok: false, provider, code: auth ? 'SMTP_AUTH' : permanent ? 'SMTP_REJECTED' : 'SMTP_ERROR',
        message: e.message ?? 'SMTP send failed', retryable: !permanent && !auth, fatal: auth,
      };
    }
  }

  return { ok: false, provider: null, code: 'NO_PROVIDER', message: 'No email provider configured (set RESEND_API_KEY)', retryable: false, fatal: true };
}

// ── Shared layout ──────────────────────────────────────────────────────────────

const BASE_STYLE = `
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: #f4f4f7; margin: 0; padding: 0;
`;

// Static mirror of the admin-managed contact/social info — same values as
// web/src/lib/seo/schema.ts. Keep both in sync when a profile changes.
const FOOTER_WEBSITE = 'https://www.kolab.com.np';
const FOOTER_PHONE   = '+977-9852065104';
// Icons are PNGs served from web/public/email — Gmail and Outlook strip SVG.
const FOOTER_SOCIALS = [
  { label: 'Facebook',  url: 'https://www.facebook.com/kolabnepal/',   icon: `${FOOTER_WEBSITE}/email/facebook.png` },
  { label: 'Instagram', url: 'https://www.instagram.com/kolab_nepal',  icon: `${FOOTER_WEBSITE}/email/instagram.png` },
  { label: 'TikTok',    url: 'https://www.tiktok.com/@kolab_nepal',    icon: `${FOOTER_WEBSITE}/email/tiktok.png` },
];

export type LayoutOptions = {
  /** Replaces the default "You received this email because…" footer line —
   *  bulk campaigns use it for their purpose line + unsubscribe link. HTML,
   *  already escaped by the caller. */
  footerNote?: string;
};

export function wrapLayout(content: string, opts: LayoutOptions = {}): string {
  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="${BASE_STYLE}">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:40px 16px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">

        <!-- Header -->
        <tr>
          <td style="background:#4F46E5;border-radius:12px 12px 0 0;padding:28px 32px;text-align:center;">
            <span style="color:#fff;font-size:22px;font-weight:800;letter-spacing:-0.5px;">⚡ Kolab</span>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="background:#ffffff;padding:36px 32px;border-radius:0 0 12px 12px;">
            ${content}
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding:24px 0 8px;text-align:center;">
            <p style="margin:0 0 12px;">
              ${FOOTER_SOCIALS.map((s) => `<a href="${s.url}" style="display:inline-block;margin:0 6px;text-decoration:none;"><img src="${s.icon}" width="32" height="32" alt="${s.label}" style="display:block;border:0;"></a>`).join('')}
            </p>
            <p style="color:#6b7280;font-size:12px;line-height:1.7;margin:0 0 12px;">
              <a href="tel:${FOOTER_PHONE.replace(/[^+\d]/g, '')}" style="color:#6b7280;text-decoration:none;">📞 ${FOOTER_PHONE}</a>
              &nbsp;&nbsp;|&nbsp;&nbsp;
              <a href="mailto:${DEFAULT_SUPPORT_EMAIL}" style="color:#6b7280;text-decoration:none;">✉️ ${DEFAULT_SUPPORT_EMAIL}</a>
              &nbsp;&nbsp;|&nbsp;&nbsp;
              <a href="${FOOTER_WEBSITE}" style="color:#6b7280;text-decoration:none;">🌐 ${FOOTER_WEBSITE.replace(/^https?:\/\//, '')}</a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin:0;">
              © 2026 Kolab Pvt. Ltd., Itahari, Nepal<br>
              ${opts.footerNote ?? 'You received this email because you have an account on Kolab.'}
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
